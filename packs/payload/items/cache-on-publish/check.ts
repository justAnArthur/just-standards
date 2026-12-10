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

/** The top-level arguments of the call (or elements of the list) whose `(` (`[`, `{`) is at `open`. */
const callArguments = (text: string, open: number) => argumentSpans(text, open).map(([start, end]) => text.slice(start, end))

/** Where each top-level argument of the bracket at `open` starts and ends, surrounding space left out. */
function argumentSpans(text: string, open: number) {
  const end = closing(text, open)
  const args: [number, number][] = []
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
      args.push([start, i])
      start = i + 1
    }
  }
  args.push([start, end === -1 ? text.length : end])
  return args
    .map(([from, to]): [number, number] => [
      from + (text.slice(from, to).match(/^\s*/)?.[0].length ?? 0),
      to - (text.slice(from, to).match(/\s*$/)?.[0].length ?? 0),
    ])
    .filter(([from, to]) => to > from)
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

/** A function a file declares (`function name(`, `const name = (`, `const name = async <T>(`): its parameters and lines. */
interface Declared {
  name: string
  params: { name: string; rest: boolean }[]
  span: [number, number]
}

const DECLARATION =
  /\bfunction\s*\*?\s+([A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>\s*)?\(|\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*(?:async\s*)?(?:<[^<>()]*>\s*)?\(/g

function declarations(text: string): Declared[] {
  const out: Declared[] = []
  for (const match of text.matchAll(DECLARATION)) {
    const open = match.index + match[0].length - 1
    // `const x = (a + b)` is not a function: an arrow's parameters are followed by `=>`
    if (match[2] && !/^\s*(:[^=;{]*)?=>/.test(text.slice(closing(text, open) + 1))) continue
    const span = functionSpan(text, match.index)
    if (!span) continue
    // a destructured parameter (`{ doc }`) keeps its position with no name
    const params = callArguments(text, open).map(param => {
      const named = param.match(/^(\.\.\.)?\s*([A-Za-z_$][\w$]*)/)
      return { name: named?.[2] ?? '', rest: Boolean(named?.[1]) }
    })
    out.push({ name: (match[1] ?? match[2])!, params, span })
  }
  return out
}

const escaped = (name: string) => name.replace(/\$/g, '\\$')
/** A use of `name` as a value: not a property (`client.name`), not part of a longer name, not an object key. */
const usesOf = (text: string, name: string, call = false) =>
  text.matchAll(new RegExp(`(?<![.\\w$])(?<!function\\s*\\*?\\s*)${escaped(name)}${call ? '\\s*\\(' : '\\b(?!\\s*:(?!:))'}`, 'g'))
/** Where Payload runs a hook: inside `hooks: {…}` or an `afterChange: […]`-style entry. */
const HOOK_SLOT = /\bhooks\s*[:=]\s*[{[]|\b(?:after|before)[A-Z]\w*\s*:\s*[[{]/g
/** A hook a plugin adds to a config it is given: `hooks.afterChange.push(…)` or `hooks.afterChange = …`. */
const HOOK_PATH = /\bhooks\s*\??\.\s*(?:after|before)[A-Z]\w*\s*(?:\??\.\s*(?:push|unshift)\s*(?=\()|(?:\?\?|\|\|)?=(?!=)\s*)/g
/** Whether a function expression starts at `start`: `function …`, `async (…) =>`, `(…): T =>` or `x =>`. */
function isFunction(text: string, start: number) {
  const rest = text.slice(start)
  if (/^(?:async\s+)?function\b/.test(rest) || /^(?:async\s+)?[A-Za-z_$][\w$]*\s*=>/.test(rest)) return true
  const open = start + (rest.match(/^async\s*(?=\()/)?.[0].length ?? 0)
  return text[open] === '(' && /^\s*(:[^=;{]*)?=>/.test(text.slice(closing(text, open) + 1))
}

function inHookSlot(text: string, index: number) {
  for (const match of text.matchAll(HOOK_SLOT)) {
    const open = match.index + match[0].length - 1
    const end = closing(text, open)
    if (open < index && (end < 0 || index < end)) return true
  }
  for (const match of text.matchAll(HOOK_PATH)) {
    // what is pushed or assigned as a hook: an argument of push/unshift, an element of the assigned list (spread
    // included), or the one name assigned. An inline function is hook code as a whole, like an entry of `hooks: {…}`;
    // any other element counts only as itself, not any name inside it: `hooks.afterChange.filter(h => h !== bust)`
    const value = match.index + match[0].length
    const elements: [number, number][] =
      text[value] === '(' || text[value] === '['
        ? argumentSpans(text, value).map(([start, end]) => [start + (text.slice(start).match(/^\.\.\.\s*/)?.[0].length ?? 0), end])
        : /^[A-Za-z_$][\w$]*\s*(;|\n|$)/.test(text.slice(value))
          ? [[value, value + 1]]
          : []
    for (const [start, end] of elements) if (index === start || (isFunction(text, start) && start <= index && index < end)) return true
  }
  return false
}

/**
 * Which parameter `name` at `at` stands for in the innermost function around it that binds it: the parameter itself,
 * a rest parameter it spreads (`...tags`), or a rest parameter a for-of loop iterates (`for (const tag of tags)`).
 */
function parameterOf(text: string, declared: Declared[], at: number, name: string, spread: boolean) {
  const line = lineAt(text, at)
  const around = declared.filter(({ span }) => span[0] <= line && line <= span[1]).sort((a, b) => b.span[0] - a.span[0])
  // the innermost for-of loop whose body holds the call: a `{…}` block, or the one statement on the line after `)`
  const loop = spread
    ? undefined
    : [...text.matchAll(new RegExp(`\\bfor\\s*\\(\\s*(?:const|let|var)\\s+${escaped(name)}\\s+of\\s+([A-Za-z_$][\\w$]*)\\s*\\)`, 'g'))]
        .filter(match => {
          const header = closing(text, text.indexOf('(', match.index))
          if (header < 0 || header > at) return false
          const body = header + 1 + text.slice(header + 1).match(/^\s*/)![0].length
          if (text[body] !== '{') return at >= body && lineAt(text, at) === lineAt(text, body)
          const end = closing(text, body)
          return at > body && (end < 0 || at < end)
        })
        .pop()
  const target = loop ? loop[1]! : name
  const rest = spread || Boolean(loop)
  for (const fn of around) {
    // the loop must be inside the function whose parameter it iterates
    if (loop && lineAt(text, loop.index) < fn.span[0]) continue
    const index = fn.params.findIndex(param => param.name === target)
    if (index >= 0) return fn.params[index]!.rest === rest ? { fn: fn.name, index, rest } : undefined
  }
  return undefined
}

/** The code file a local specifier (`./x`, `../x`, `@/x`, `~/x`) in `path` names, if any. */
function resolveLocal(path: string, spec: string, files: Set<string>, root: string) {
  const base = path.split('/').slice(0, -1)
  const parts = spec.startsWith('.') ? [...base, ...spec.split('/')] : [...(root ? root.split('/') : []), '*', ...spec.split('/').slice(1)]
  const stack: string[] = []
  for (const part of parts) {
    if (part === '..') stack.pop()
    else if (part !== '.') stack.push(part)
  }
  const stem = stack.join('/')
  const stems = stem.includes('*') ? [stem.replace('/*', ''), stem.replace('*', 'src')].map(s => s.replace(/^\*\//, '')) : [stem]
  return stems.flatMap(s => ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'].map(ext => `${s}${ext}`)).find(candidate => files.has(candidate))
}

/** What a file re-exports from local files: `export { a, b as c } from './x'` by name, or `export * from './x'`. */
function reexportsOf(path: string, text: string, files: Set<string>, root: string) {
  const out: { file: string; names: { imported: string; exported: string }[] | '*' }[] = []
  for (const match of text.matchAll(/\bexport\s*(\*|\{([^}]*)\})\s*from\s*['"]((?:\.{1,2}|@|~)\/[^'"]+)['"]/g)) {
    const file = resolveLocal(path, match[3]!, files, root)
    if (!file) continue
    const names =
      match[1] === '*'
        ? ('*' as const)
        : [...match[2]!.matchAll(/(?:^|,)\s*(?!type\s)([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?/g)].map(m => ({
            imported: m[1]!,
            exported: (m[2] ?? m[1])!,
          }))
    out.push({ file, names })
  }
  return out
}

/** Local import specifiers a file makes (`./x`, `../x`, `@/x`, `~/x`) with the names they bind, resolved to code files. */
function importsOf(path: string, text: string, files: Set<string>, root: string) {
  const out: { file: string; names: { imported: string; local: string }[] }[] = []
  const local = `['"]((?:\\.{1,2}|@|~)/[^'"]+)['"]`
  const pattern = new RegExp(`\\bimport\\s+([^'";]*?)\\s*from\\s*${local}|\\bfrom\\s+${local}|\\bimport\\s*\\(\\s*${local}`, 'g')
  for (const match of text.matchAll(pattern)) {
    const spec = (match[2] ?? match[3] ?? match[4])!
    const clause = match[1] && !/^type\s/.test(match[1]) ? match[1].replace(/\*\s*as\s+[\w$]+/, '') : ''
    const names = [...clause.matchAll(/(?:^|[{,])\s*(?!type\s)([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?/g)].map((m, i) => ({
      imported: i === 0 && !clause.trimStart().startsWith('{') ? 'default' : m[1]!,
      local: (m[2] ?? m[1])!,
    }))
    const file = resolveLocal(path, spec, files, root)
    if (file) out.push({ file, names })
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
    const constantsFor = (text: string) => new Map([...constants, ...constantsOf(text)])
    const appReadsCms = code.some(({ text }) => READS_CMS.test(text))
    const files = new Set(code.map(({ path }) => path))
    const texts = new Map(code.map(({ path, text }) => [path, text]))
    const declared = new Map<string, Declared[]>()
    const declaredIn = (path: string) => {
      if (!declared.has(path)) declared.set(path, declarations(texts.get(path) ?? ''))
      return declared.get(path)!
    }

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
    const innermost = (path: string, index: number) => {
      const line = lineAt(texts.get(path) ?? '', index)
      return declaredIn(path)
        .filter(({ span }) => span[0] <= line && line <= span[1])
        .sort((a, b) => b.span[0] - a.span[0])[0]
    }
    const imports = new Map<string, ReturnType<typeof importsOf>>()
    const importsIn = (path: string) => {
      if (!imports.has(path)) imports.set(path, importsOf(path, texts.get(path) ?? '', files, app.root))
      return imports.get(path)!
    }
    const reexports = new Map<string, ReturnType<typeof reexportsOf>>()
    const reexportsIn = (path: string) => {
      if (!reexports.has(path)) reexports.set(path, reexportsOf(path, texts.get(path) ?? '', files, app.root))
      return reexports.get(path)!
    }
    // the local names `name`, declared in `path`, goes by in each file: its own, and what files importing it call it,
    // as `export default name` too, and through barrels that re-export it (`export { a as b } from`, `export * from`)
    const namesOf = (path: string, name: string) => {
      const out = [{ path, local: name }]
      const isDefault = new RegExp(`\\bexport\\s+default\\s+(?:async\\s+)?(?:function\\s*\\*?\\s*)?${escaped(name)}\\b`).test(texts.get(path) ?? '')
      const carriers = [{ file: path, exported: name }, ...(isDefault ? [{ file: path, exported: 'default' }] : [])]
      const seen = new Set(carriers.map(({ file, exported }) => `${file}#${exported}`))
      for (let i = 0; i < carriers.length; i++) {
        const { file, exported } = carriers[i]!
        for (const user of code) {
          for (const imported of importsIn(user.path))
            if (imported.file === file)
              for (const binding of imported.names) if (binding.imported === exported) out.push({ path: user.path, local: binding.local })
          for (const reexported of reexportsIn(user.path)) {
            if (reexported.file !== file) continue
            const as =
              reexported.names === '*'
                ? exported === 'default'
                  ? []
                  : [exported]
                : reexported.names.filter(binding => binding.imported === exported).map(binding => binding.exported)
            for (const next of as)
              if (!seen.has(`${user.path}#${next}`)) {
                seen.add(`${user.path}#${next}`)
                carriers.push({ file: user.path, exported: next })
              }
          }
        }
      }
      return out
    }
    // whether code at `index` runs on a change: it sits in a Payload hook entry, or is the value of a const (`const bust =
    // bustTags(…)`) or the body of a function that is set as a hook, directly or through the functions that call it
    const reachesHook = (path: string, index: number, seen = new Set<string>()): boolean => {
      const text = texts.get(path) ?? ''
      if (inHookSlot(text, index)) return true
      const assigned = text.slice(0, index).match(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*(?:await\s+)?$/)?.[1]
      // a list or object a const holds (`const afterChange = [bustTags('pages')]`), named in a hook entry later; in an
      // object, the key whose value holds the call (`helpers.bust`)
      const holders = [...text.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*([[{])/g)].flatMap(match => {
        const open = match.index + match[0].length - 1
        const end = closing(text, open)
        if (!(open < index && (end < 0 || index < end))) return []
        const entry = match[2] === '{' ? argumentSpans(text, open).find(([from, to]) => from <= index && index < to) : undefined
        const key = entry ? text.slice(...entry).match(/^['"]?([A-Za-z_$][\w$]*)['"]?\s*:/)?.[1] : undefined
        return [{ name: match[1]!, key }]
      })
      return [{ name: assigned }, { name: innermost(path, index)?.name }, ...holders].some(
        ({ name, key }: { name: string | undefined; key?: string }) => name !== undefined && usedInHook(path, name, key, seen),
      )
    }
    // a bare use of `name` stands for all of it; `name.key` only for that key's value, and only when `key` is the one
    // holding the call (`helpers.log` doesn't run `helpers.bust`)
    const usedInHook = (path: string, name: string, key: string | undefined, seen: Set<string>) => {
      if (seen.has(`${path}#${name}#${key}`)) return false
      seen.add(`${path}#${name}#${key}`)
      return namesOf(path, name).some(({ path: user, local }) => {
        const text = texts.get(user) ?? ''
        return [...usesOf(text, local)].some(use => {
          const after = text.slice(use.index + local.length)
          const member = after.match(/^\s*\??\.\s*([A-Za-z_$][\w$]*)/)?.[1]
          if (member !== undefined ? member !== key : /^\s*(\?\.\s*)?\[/.test(after)) return false
          return reachesHook(user, use.index, seen)
        })
      })
    }

    // a helper's parameter, `const refresh = (tag) => … revalidateTag(tag)`, a rest parameter it loops over
    // (`for (const tag of tags)`) or spreads into another helper (`revalidateTags(...tags)`): it clears what its callers
    // pass, through any chain of helpers. Any other expression (`doc.collection`, `tags[x]`) clears nothing this check
    // can name.
    const clearedThrough = (path: string, at: number, expression: string, seen: Set<string>) => {
      const spread = expression.startsWith('...')
      const name = expression.replace(/^\.\.\./, '').trim()
      if (!/^[A-Za-z_$][\w$]*$/.test(name)) return
      const param = parameterOf(texts.get(path) ?? '', declaredIn(path), at, name, spread)
      if (!param || seen.has(`${param.fn}#${param.index}`)) return
      seen.add(`${param.fn}#${param.index}`)
      // its callers: files that declare it or import it from its file, calling it by name (not `client.refresh(…)`)
      for (const { path: caller, local } of namesOf(path, param.fn)) {
        const text = texts.get(caller) ?? ''
        for (const call of usesOf(text, local, true)) {
          const args = callArguments(text, call.index + call[0].length - 1)
          for (const arg of param.rest ? args.slice(param.index) : args.slice(param.index, param.index + 1)) {
            const { tags, unresolved } = tagsOf([arg], constantsFor(text))
            // a tag passed counts once the call runs on a change: an unused `const bust = bustTags('pages')` clears nothing
            if (tags.length && reachesHook(caller, call.index)) clear(tags)
            for (const other of unresolved) clearedThrough(caller, call.index, other, seen)
          }
        }
      }
    }
    for (const { path, text } of code)
      for (const match of text.matchAll(/\b(revalidateTag|updateTag)\s*\(/g)) {
        clearing.add(path)
        const [first] = callArguments(text, match.index + match[0].length - 1)
        if (!first) continue
        const { tags, unresolved } = tagsOf([first], constantsFor(text))
        clear(tags)
        for (const expression of unresolved) clearedThrough(path, match.index, expression, new Set())
      }
    // the toolkit clears its own tags only while its plugin runs: withWWWConfig (or revalidatePlugin) in the config,
    // not switched off with `revalidate: false`
    const config = app.config ? withoutComments(app.config.text) : ''
    const toolkit = TAGGING_TOOLKITS.find(name => app.deps[name])
    const plugin = Boolean(toolkit) && /\b(withWWWConfig|revalidatePlugin)\s*\(/.test(config) && !/\brevalidate\s*:\s*false\b/.test(config)
    const isCleared = (tag: string) => (tag === PER_DOCUMENT ? clearsPerDocument || plugin : cleared.has(tag))

    // what each file reaches through its local imports: a route renders what its imports read
    const reaches = new Map<string, boolean>()
    const reachesCms = (path: string, seen = new Set<string>()): boolean => {
      const known = reaches.get(path)
      if (known !== undefined) return known
      if (seen.has(path)) return false
      seen.add(path)
      const text = texts.get(path) ?? ''
      const result = READS_CMS.test(text) || importsOf(path, text, files, app.root).some(next => reachesCms(next.file, seen))
      reaches.set(path, result)
      return result
    }

    // the toolkit's createCacheHelpers tag what a read returns per document: a call of the helpers they return
    // (`helpers.cacheDoc(…)`, or a name destructured from them), or of a function whose body makes one, in the file
    // itself or imported from it (`await tagDoc(found, CARS_SLUG)`). Anything else the file exports tags nothing.
    const tagging = new Map<string, { calls: number[]; functions: string[] }>()
    const taggingIn = (path: string) => {
      const known = tagging.get(path)
      if (known) return known
      const text = texts.get(path) ?? ''
      const objects = [...text.matchAll(/\b([A-Za-z_$][\w$]*)\s*(?:\?\?=|\|\|=|=)\s*createCacheHelpers\s*\(/g)].map(m => m[1]!)
      const destructured = [...text.matchAll(/\{([^{}]*)\}\s*=\s*createCacheHelpers\s*\(/g)].flatMap(m =>
        m[1]!.split(',').flatMap(
          part =>
            part
              .split(':')
              .pop()
              ?.trim()
              .match(/^[A-Za-z_$][\w$]*/) ?? [],
        ),
      )
      const calls = [
        ...objects.flatMap(object => [...text.matchAll(new RegExp(`(?<![.\\w$])${escaped(object)}\\s*\\??\\.\\s*[A-Za-z_$][\\w$]*\\s*\\(`, 'g'))]),
        ...destructured.flatMap(name => [...usesOf(text, name, true)]),
      ].map(call => call.index)
      const functions = [...new Set(calls.flatMap(call => innermost(path, call)?.name ?? []))]
      const found = { calls, functions }
      tagging.set(path, found)
      return found
    }
    // the cache tags set between two lines: cacheTag's arguments, and a tagging helper's per-document tags
    const tagsBetween = (path: string, text: string, from: number, to: number) => {
      const within = (index: number) => from <= lineAt(text, index) && lineAt(text, index) <= to
      const tags: string[] = []
      const unresolved: string[] = []
      for (const match of text.matchAll(/\bcacheTag\s*\(/g)) {
        if (!within(match.index)) continue
        const found = tagsOf(callArguments(text, match.index + match[0].length - 1), constantsFor(text))
        tags.push(...found.tags)
        unresolved.push(...found.unresolved)
      }
      const own = taggingIn(path)
      const helpers = [
        ...own.functions,
        ...importsOf(path, text, files, app.root).flatMap(({ file, names }) =>
          names.filter(({ imported }) => taggingIn(file).functions.includes(imported)).map(({ local }) => local),
        ),
      ]
      if (own.calls.some(within) || helpers.some(name => [...usesOf(text, name, true)].some(call => within(call.index)))) tags.push(PER_DOCUMENT)
      return { tags, unresolved }
    }

    const timed: string[] = []
    const beside: string[] = []
    const untagged: string[] = []
    const uncleared: string[] = []
    for (const { path, text } of code) {
      const at = (index: number) => `${path}:${lineAt(text, index)}`
      // a timer in a function whose cache tags a change clears refreshes on publish too: the timer is for what no save
      // signals (a date a discount starts or ends), named in the evidence
      const besideItsTags = (index: number) => {
        const line = lineAt(text, index)
        const fn = declaredIn(path)
          .filter(({ span }) => span[0] <= line && line <= span[1])
          .sort((a, b) => b.span[0] - a.span[0])[0]
        if (!fn) return false
        const { tags, unresolved } = tagsBetween(path, text, fn.span[0], fn.span[1])
        return tags.length > 0 && unresolved.length === 0 && tags.every(isCleared)
      }
      const short = (index: number, timer: string) => (besideItsTags(index) ? beside : timed).push(`${at(index)} ${timer}`)
      const readsCms = READS_CMS.test(text)
      // a route's segment timer covers every read it renders, through its imports too
      if (ROUTE.test(path) && reachesCms(path))
        for (const match of text.matchAll(SEGMENT_TIMER)) {
          const value = seconds(match[1]!)
          if (value !== undefined && value > 0 && value < DAY) timed.push(`${at(match.index)} revalidate = ${value}`)
        }
      if (!readsCms) continue
      for (const match of text.matchAll(/\bcacheLife\s*\(\s*(['"])(\w+)\1/g)) if (SHORT_PROFILES.has(match[2]!)) short(match.index, `cacheLife('${match[2]}')`)
      // `revalidate:` inside cacheLife({…}) or unstable_cache's options, not any option of that name
      for (const match of text.matchAll(/\b(cacheLife|unstable_cache)\s*\(/g)) {
        const open = match.index + match[0].length - 1
        const args = callArguments(text, open)
        // cacheLife({ revalidate }) or unstable_cache(fn, keys, { revalidate }): the options object, not anything after it
        const options = match[1] === 'cacheLife' ? args[0] : args[2]
        const value = options?.startsWith('{') ? options.match(/^\{[^{}]*?\brevalidate\s*:\s*([\d_ *]+?)\s*[,}\n]/)?.[1] : undefined
        const parsed = value === undefined ? undefined : seconds(value)
        if (parsed === undefined || parsed <= 0 || parsed >= DAY) continue
        if (match[1] === 'cacheLife') short(match.index, `revalidate: ${parsed}`)
        else timed.push(`${at(match.index)} revalidate: ${parsed}`)
      }
      // a cached read with no cacheLife takes the default profile: 15 minutes
      if (CACHED.test(text) && DIRECT_READ.test(text) && !/\bcacheLife\s*\(/.test(text)) timed.push(`${path} 'use cache' with no cacheLife (15 minutes)`)

      const { tags, unresolved } = tagsBetween(path, text, 1, lineAt(text, text.length))
      uncleared.push(...unresolved.map(arg => `${arg} (${path}: a tag this check can't resolve to a string)`))
      for (const match of text.matchAll(/\bunstable_cache\s*\(/g)) {
        const options = callArguments(text, match.index + match[0].length - 1)[2]
        const list = options?.match(/\btags\s*:\s*\[/)
        if (options && list) tags.push(...tagsOf(callArguments(options, list.index! + list[0].length - 1), constantsFor(text)).tags)
      }
      // a function that only calls other cached queries takes their tags; a direct local-API read needs its own
      if ((CACHED.test(text) || /\bunstable_cache\s*\(/.test(text)) && DIRECT_READ.test(text) && tags.length === 0) untagged.push(path)
      for (const tag of new Set(tags)) if (!isCleared(tag)) uncleared.push(tag === PER_DOCUMENT ? `tags per document (${path})` : `'${tag}' (${path})`)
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
    const timers =
      beside.length === 1 ? `, plus a timer at ${beside[0]}, beside its tags` : beside.length ? `, plus timers at ${beside.join(', ')}, beside their tags` : ''
    return { pass: `CMS content is cached until a change clears it: ${by.join('; ')}${timers}` }
  })
