import type { Context } from 'just-standards/sdk'
import { closing, lineAt } from 'just-standards/sdk/next'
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
const ROUTE = /(^|\/)app\/(.*\/)?(page|layout|route|default|template)\.(t|j)sx?$/
/** Toolkits whose query helpers tag every read and whose plugin (@pro-laico/payload-revalidate) clears the tags on change. */
const TAGGING_TOOLKITS = ['@pro-laico/payload-revalidate', '@justanarthur/payload-www']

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
  const inner = text.slice(open + 1, end === -1 ? text.length : end)
  const args: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < inner.length; i++) {
    const char = inner[i]!
    if (char === "'" || char === '"' || char === '`') {
      const close = inner.indexOf(char, i + 1)
      if (close !== -1) i = close
    } else if ('([{'.includes(char)) depth++
    else if (')]}'.includes(char)) depth--
    else if (char === ',' && depth === 0) {
      args.push(inner.slice(start, i))
      start = i + 1
    }
  }
  args.push(inner.slice(start))
  return args.map(arg => arg.trim()).filter(Boolean)
}

/**
 * The tags among a call's arguments (`cacheTag('a', B)`): literals and constants. A tag built per document (a template,
 * or a spread of templates) is kept as `${…}`; anything else is unresolved.
 */
function tagsOf(args: string[], constants: Map<string, string>) {
  const tags: string[] = []
  const unresolved: string[] = []
  for (const arg of args) {
    const literal = arg.match(/^(['"`])([^'"`]*)\1$/)?.[2]
    if (literal !== undefined) tags.push(literal)
    else if (constants.has(arg)) tags.push(constants.get(arg)!)
    else if (arg.startsWith('...') && /`[^`]*\$\{/.test(arg)) tags.push('${per document}')
    else unresolved.push(arg)
  }
  return { tags, unresolved }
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
        if (tag.includes('${')) clearsPerDocument = true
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
        // a helper's parameter, `const refresh = (tag) => … revalidateTag(tag)`: it clears what its callers pass
        const helper = text
          .slice(0, match.index)
          .match(new RegExp(`(?:const|function)\\s+([A-Za-z_$][\\w$]*)\\s*=?\\s*(?:async\\s*)?\\(\\s*${first.replace(/[^\w$]/g, '')}\\b[^]*$`))?.[1]
        if (!helper) {
          clearsPerDocument = true
          continue
        }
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

    const timed: string[] = []
    const untagged: string[] = []
    const uncleared: string[] = []
    for (const { path, text } of code) {
      const at = (index: number) => `${path}:${lineAt(text, index)}`
      const readsCms = READS_CMS.test(text)
      // a route's segment timer covers every read it renders, through its imports too
      if (appReadsCms && ROUTE.test(path))
        for (const match of text.matchAll(/\bexport\s+const\s+revalidate\s*=\s*([\d_ *]+?)\s*(;|\n|$)/g)) {
          const value = seconds(match[1]!)
          if (value !== undefined && value > 0 && value < DAY) timed.push(`${at(match.index)} revalidate = ${value}`)
        }
      if (!readsCms) continue
      for (const match of text.matchAll(/\bcacheLife\s*\(\s*(['"])(\w+)\1/g))
        if (SHORT_PROFILES.has(match[2]!)) timed.push(`${at(match.index)} cacheLife('${match[2]}')`)
      // `revalidate:` inside cacheLife({…}) or unstable_cache's options, not any option of that name
      for (const match of text.matchAll(/\b(cacheLife\s*\(\s*\{|unstable_cache\s*\()[^]*?\brevalidate\s*:\s*([\d_ *]+?)\s*[,}\n]/g)) {
        const value = seconds(match[2]!)
        if (value !== undefined && value > 0 && value < DAY) timed.push(`${at(match.index)} revalidate: ${value}`)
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
      for (const match of text.matchAll(/\bunstable_cache\s*\([^]*?\btags\s*:\s*\[([^\]]*)\]/g))
        tags.push(...tagsOf(callArguments(`(${match[1]})`, 0), fileConstants).tags)
      // a function that only calls other cached queries takes their tags; a direct local-API read needs its own
      if ((CACHED.test(text) || /\bunstable_cache\s*\(/.test(text)) && DIRECT_READ.test(text) && tags.length === 0 && !/\bcreateCacheHelpers\b/.test(text))
        untagged.push(path)
      for (const tag of tags) {
        if (tag.includes('${') ? clearsPerDocument || plugin : cleared.has(tag)) continue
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
