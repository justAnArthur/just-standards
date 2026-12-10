import type { Context } from 'just-standards/sdk'
import { closing, functionSpan, lineAt, stringEnd } from 'just-standards/sdk/next'
import { codeOf, perPayloadApp, withoutComments } from 'just-standards/sdk/payload'

const DAY = 86_400
/** Code that reads the CMS: Payload's local API, or the toolkit's query helpers (a type import is not a read). */
const READS_CMS =
  /\bgetPayload\s*\(|\bpayload\.(find|findByID|findGlobal|count)\s*\(|^\s*import\s+(?!type\b)[^;]*from\s+['"]@justanarthur\/payload-www(\/[\w/-]+)?['"]/m
const DIRECT_READ = /\bpayload\.(find|findByID|findGlobal|count)\s*\(/
/** Next's built-in cacheLife profiles that expire within a day ('default' is 15 minutes). */
const SHORT_PROFILES = new Set(['seconds', 'minutes', 'hours', 'default'])
const CACHED = /(['"])use cache(: *\w+)?\1/
/** A route file: its segment config (`export const revalidate`) applies to everything it renders. */
const ROUTE = /(^|\/)app\/(.*\/)?(page|layout|route|default|template|sitemap|robots|manifest|opengraph-image|twitter-image|icon|apple-icon)\.(t|j)sx?$/
const SEGMENT_TIMER = /\bexport\s+const\s+revalidate\s*(?::\s*number\s*)?=\s*([\d_ *]+?)\s*(;|\n|$)/g
/** Toolkits whose query helpers tag every read and whose plugin (@pro-laico/payload-revalidate) clears the tags on change. */
const TAGGING_TOOLKITS = ['@pro-laico/payload-revalidate', '@justanarthur/payload-www']
const PER_DOCUMENT = '${per document}'

/** `3600`, `1_800` or `60 * 60 * 24`, in seconds; undefined for anything else (a variable, a call). */
function seconds(expression: string) {
  const factors = expression.split('*').map(part => Number(part.trim().replace(/_/g, '')))
  return factors.every(Number.isFinite) ? factors.reduce((product, factor) => product * factor, 1) : undefined
}

/** String constants a file declares: `const PAGES_TAG = 'pages'`, so `cacheTag(PAGES_TAG)` resolves. */
const constantsOf = (text: string) =>
  new Map([...text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*(?::\s*\w+\s*)?=\s*(['"`])([^'"`$]+)\2/g)].map(m => [m[1]!, m[3]!] as const))

/** The top-level arguments of the call whose `(` is at `open`. */
function callArguments(text: string, open: number) {
  const end = closing(text, open)
  const args: string[] = []
  let start = open + 1
  for (let i = open + 1; i < (end === -1 ? text.length : end); i++) {
    const char = text[i]!
    if (char === "'" || char === '"' || char === '`') {
      const close = stringEnd(text, i)
      if (close > 0) i = close
    } else if ('([{'.includes(char)) {
      const close = closing(text, i)
      if (close > 0) i = close
    } else if (char === ',') {
      args.push(text.slice(start, i))
      start = i + 1
    }
  }
  args.push(text.slice(start, end === -1 ? text.length : end))
  return args.map(arg => arg.trim()).filter(Boolean)
}

/**
 * The tags among a call's arguments (`cacheTag('a', B)`): literals and constants. A tag built per document (a template
 * with `${…}`, or a spread of them) is kept as PER_DOCUMENT; anything else is unresolved.
 */
function tagsOf(args: string[], constants: Map<string, string>) {
  const tags: string[] = []
  const unresolved: string[] = []
  for (const arg of args) {
    if (/^['"`]/.test(arg) && stringEnd(arg, 0) === arg.length - 1) tags.push(arg.startsWith('`') && arg.includes('${') ? PER_DOCUMENT : arg.slice(1, -1))
    else if (constants.has(arg)) tags.push(constants.get(arg)!)
    else if (arg.startsWith('...') && /`[^`]*\$\{/.test(arg)) tags.push(PER_DOCUMENT)
    else unresolved.push(arg)
  }
  return { tags, unresolved }
}

/** The innermost function declared as `const name = (param` / `function name(param` whose body holds `at`. */
function helperAround(text: string, at: number, param: string) {
  let found: string | undefined
  const escaped = param.replace(/[^\w$]/g, '')
  if (!escaped) return undefined
  for (const match of text.slice(0, at).matchAll(new RegExp(`(?:const|function)\\s+([A-Za-z_$][\\w$]*)\\s*=?\\s*(?:async\\s*)?\\(\\s*${escaped}\\b`, 'g'))) {
    const span = functionSpan(text, match.index)
    const line = lineAt(text, at)
    if (span && span[0] <= line && line <= span[1]) found = match[1]
  }
  return found
}

/** Local imports a file makes (`./x`, `../x`, `@/x`, `~/x`), resolved against the app's code files. */
function importsOf(path: string, text: string, files: Set<string>, root: string) {
  const out: string[] = []
  const base = path.split('/').slice(0, -1)
  for (const match of text.matchAll(/\bfrom\s+['"]((?:\.{1,2}|@|~)\/[^'"]+)['"]|\bimport\s*\(\s*['"]((?:\.{1,2}|@|~)\/[^'"]+)['"]/g)) {
    const spec = (match[1] ?? match[2])!
    const parts = spec.startsWith('.') ? [...base, ...spec.split('/')] : [...(root ? root.split('/') : []), '*', ...spec.split('/').slice(1)]
    const stack: string[] = []
    for (const part of parts) {
      if (part === '..') stack.pop()
      else if (part !== '.') stack.push(part)
    }
    const stem = stack.join('/')
    const stems = stem.includes('*') ? [stem.replace('/*', ''), stem.replace('*', 'src')].map(s => s.replace(/^\*\//, '')) : [stem]
    for (const candidate of stems.flatMap(s => ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'].map(ext => `${s}${ext}`)))
      if (files.has(candidate)) {
        out.push(candidate)
        break
      }
  }
  return out
}

/**
 * CMS content is cached until an editor changes it, and the change clears that cache: Payload hooks call
 * revalidateTag/updateTag with the tags the reads carry (or the toolkit's revalidate plugin does), and nothing that
 * renders CMS content refreshes on a timer shorter than a day. A timer serves stale pages until it runs out and
 * regenerates pages that didn't change.
 */
export default (ctx: Context) =>
  perPayloadApp(ctx, async (app, co) => {
    const code = await Promise.all(codeOf(app).map(async path => ({ path, text: withoutComments((await co.read(path)) ?? '') })))
    const constants = new Map(code.flatMap(({ text }) => [...constantsOf(text)]))
    const appReadsCms = code.some(({ text }) => READS_CMS.test(text))

    // what code clears: the tags revalidateTag/updateTag are called with, and whether any call clears a computed tag
    const cleared = new Set<string>()
    let clearsPerDocument = false
    const clearing = new Set<string>()
    const clear = (tags: string[]) => {
      for (const tag of tags) {
        if (tag === PER_DOCUMENT) clearsPerDocument = true
        else cleared.add(tag)
      }
    }
    for (const { path, text } of code) {
      const fileConstants = new Map([...constants, ...constantsOf(text)])
      for (const match of text.matchAll(/\b(revalidateTag|updateTag)\s*\(/g)) {
        clearing.add(path)
        const [first] = callArguments(text, match.index + match[0].length - 1)
        if (!first) continue
        const { tags, unresolved } = tagsOf([first], fileConstants)
        clear(tags)
        if (!unresolved.length) continue
        // a helper's parameter, `const refresh = (tag) => … revalidateTag(tag)`: it clears what its callers pass. Any
        // other expression (`doc.collection`, `tags[x]`) clears nothing this check can name.
        const helper = helperAround(text, match.index, first)
        if (!helper) continue
        for (const caller of code)
          for (const call of caller.text.matchAll(new RegExp(`\\b${helper}\\s*\\(`, 'g'))) {
            const [arg] = callArguments(caller.text, call.index + call[0].length - 1)
            if (arg) clear(tagsOf([arg], new Map([...constants, ...constantsOf(caller.text)])).tags)
          }
      }
    }
    // the toolkit clears its own tags only while its plugin runs: withWWWConfig (or revalidatePlugin) in the config,
    // not switched off with `revalidate: false`
    const config = app.config ? withoutComments(app.config.text) : ''
    const toolkit = TAGGING_TOOLKITS.find(name => app.deps[name])
    const plugin = Boolean(toolkit) && /\b(withWWWConfig|revalidatePlugin)\s*\(/.test(config) && !/\brevalidate\s*:\s*false\b/.test(config)

    // what each file reaches through its local imports: a route renders what its imports read
    const files = new Set(code.map(({ path }) => path))
    const texts = new Map(code.map(({ path, text }) => [path, text]))
    const reaches = new Map<string, boolean>()
    const reachesCms = (path: string, seen = new Set<string>()): boolean => {
      const known = reaches.get(path)
      if (known !== undefined) return known
      if (seen.has(path)) return false
      seen.add(path)
      const text = texts.get(path) ?? ''
      const result = READS_CMS.test(text) || importsOf(path, text, files, app.root).some(next => reachesCms(next, seen))
      reaches.set(path, result)
      return result
    }

    const timed: string[] = []
    const untagged: string[] = []
    const uncleared: string[] = []
    for (const { path, text } of code) {
      const at = (index: number) => `${path}:${lineAt(text, index)}`
      const readsCms = READS_CMS.test(text)
      // a route's segment timer covers every read it renders, through its imports too
      if (ROUTE.test(path) && reachesCms(path))
        for (const match of text.matchAll(SEGMENT_TIMER)) {
          const value = seconds(match[1]!)
          if (value !== undefined && value > 0 && value < DAY) timed.push(`${at(match.index)} revalidate = ${value}`)
        }
      if (!readsCms) continue
      for (const match of text.matchAll(/\bcacheLife\s*\(\s*(['"])(\w+)\1/g))
        if (SHORT_PROFILES.has(match[2]!)) timed.push(`${at(match.index)} cacheLife('${match[2]}')`)
      // `revalidate:` inside cacheLife({…}) or unstable_cache's options, not any option of that name
      for (const match of text.matchAll(/\b(cacheLife|unstable_cache)\s*\(/g)) {
        const open = match.index + match[0].length - 1
        const args = callArguments(text, open)
        // cacheLife({ revalidate }) or unstable_cache(fn, keys, { revalidate }): the options object, not anything after it
        const options = match[1] === 'cacheLife' ? args[0] : args[2]
        const value = options?.startsWith('{') ? options.match(/^\{[^{}]*?\brevalidate\s*:\s*([\d_ *]+?)\s*[,}\n]/)?.[1] : undefined
        const parsed = value === undefined ? undefined : seconds(value)
        if (parsed !== undefined && parsed > 0 && parsed < DAY) timed.push(`${at(match.index)} revalidate: ${parsed}`)
      }
      // a cached read with no cacheLife takes the default profile: 15 minutes
      if (CACHED.test(text) && DIRECT_READ.test(text) && !/\bcacheLife\s*\(/.test(text)) timed.push(`${path} 'use cache' with no cacheLife (15 minutes)`)

      const fileConstants = new Map([...constants, ...constantsOf(text)])
      const tags: string[] = []
      for (const match of text.matchAll(/\bcacheTag\s*\(/g)) {
        const { tags: found, unresolved } = tagsOf(callArguments(text, match.index + match[0].length - 1), fileConstants)
        tags.push(...found)
        uncleared.push(...unresolved.map(arg => `${arg} (${path}: a tag this check can't resolve to a string)`))
      }
      for (const match of text.matchAll(/\bunstable_cache\s*\(/g)) {
        const options = callArguments(text, match.index + match[0].length - 1)[2]
        const list = options?.match(/\btags\s*:\s*\[/)
        if (options && list) tags.push(...tagsOf(callArguments(options, list.index! + list[0].length - 1), fileConstants).tags)
      }
      // a function that only calls other cached queries takes their tags; a direct local-API read needs its own
      if ((CACHED.test(text) || /\bunstable_cache\s*\(/.test(text)) && DIRECT_READ.test(text) && tags.length === 0 && !/\bcreateCacheHelpers\b/.test(text))
        untagged.push(path)
      for (const tag of tags) {
        if (tag === PER_DOCUMENT ? clearsPerDocument || plugin : cleared.has(tag)) continue
        uncleared.push(`'${tag}' (${path})`)
      }
    }

    const problems = [
      ...(timed.length ? [`CMS content refreshes on a timer shorter than a day, not when an editor publishes: ${timed.join(', ')}`] : []),
      ...(untagged.length ? [`cached CMS reads with no cache tag, so publishing can't clear them: ${untagged.join(', ')}`] : []),
      ...(uncleared.length ? [`cache tags no revalidateTag or updateTag clears: ${uncleared.join(', ')}`] : []),
      ...(toolkit && !plugin
        ? [
            `${toolkit} is a dependency, but the config doesn't run its revalidate plugin (withWWWConfig, revalidatePlugin) or switches it off, so its tagged reads are never cleared`,
          ]
        : []),
    ]
    if (problems.length) return { fail: problems.join('; ') }
    if (!appReadsCms) return { pass: 'no code reads the CMS' }
    const by = [...(clearing.size ? [`revalidateTag/updateTag in ${[...clearing].join(', ')}`] : []), ...(plugin ? [`${toolkit}'s revalidate plugin`] : [])]
    if (by.length === 0) return { pass: 'CMS content is read per request, with no cache to go stale' }
    return { pass: `CMS content is cached until a change clears it: ${by.join('; ')}` }
  })
