import { dirname, join, normalize } from 'node:path'
import { type Checkout, closing, functionSpan, hasDirective, importsFrom, lineAt, type NextApp, source, withoutComments } from 'just-standards/sdk/next'

/** `'use cache'` and `'use cache: remote'`; `'use cache: private'` may read cookies and headers. */
const DIRECTIVE = /^use cache(: ?remote)?$/
const INLINE = /(['"])use cache(?:: ?(remote|private))?\1/g
const REQUEST_APIS = new Set(['cookies', 'headers'])
const CODE = /\.(tsx|jsx|ts|js|mjs)$/
/** A named function: `function name(`, `const name = (…) =>`, `const name = async function`. */
const FUNCTION = /\bfunction\s+(\w+)\s*\(|\b(?:const|let|var)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\(|\w+\s*=>)/g

interface File {
  path: string
  text: string
  code: string
}

/** The local names of cookies()/headers() from next/headers. */
const requestApis = (text: string) => [...importsFrom(text, 'next/headers')].filter(([, imported]) => REQUEST_APIS.has(imported)).map(([local]) => local)

const callsOf = (names: Iterable<string>) => {
  const list = [...names]
  return list.length ? new RegExp(`(?<![\\w$.])(?<!\\bfunction\\s+)(?:${list.join('|')})\\s*\\(`, 'g') : undefined
}

/** Each named function in `code`, with its body. */
function functions(code: string) {
  const found: { name: string; body: string }[] = []
  for (const match of code.matchAll(FUNCTION)) {
    const name = (match[1] ?? match[2]) as string
    const span = functionSpan(code, match.index)
    if (!span) continue
    const body = code
      .split('\n')
      .slice(span[0] - 1, span[1])
      .join('\n')
    found.push({ name, body: body.slice(body.indexOf(name) + name.length) })
  }
  return found
}

/**
 * The functions of a file that read request data: they call cookies() or headers(), or a function that does, in the
 * file or imported (`readersFrom`). Calling one inside a cached scope is the same request read, one call away.
 */
function readersOf(file: File, imported: Set<string>) {
  const readers = new Set([...requestApis(file.text), ...imported])
  const all = functions(file.code)
  for (let grew = true; grew;) {
    grew = false
    const calls = callsOf(readers)
    if (!calls) break
    for (const fn of all) {
      if (readers.has(fn.name) || !new RegExp(calls.source).test(fn.body)) continue
      readers.add(fn.name)
      grew = true
    }
  }
  return readers
}

/** The file a relative or `@/` import names, among the app's files. */
function resolveImport(app: NextApp, from: string, spec: string, known: Set<string>) {
  const prefix = app.root ? `${app.root}/` : ''
  const base = spec.startsWith('.')
    ? normalize(join(dirname(from), spec))
    : spec.startsWith('@/')
      ? [`${prefix}src/${spec.slice(2)}`, `${prefix}${spec.slice(2)}`].find(path => [...known].some(file => file.startsWith(path)))
      : undefined
  if (!base) return undefined
  const stem = base.replace(/\.(m|c)?js$/, '')
  return [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs'].flatMap(ext => [stem + ext, `${base}/index${ext}`])].find(path => known.has(path))
}

/** Local names in `file` bound to functions other files export that read request data. */
function importedReaders(app: NextApp, file: File, exported: Map<string, Set<string>>, known: Set<string>) {
  const names = new Set<string>()
  for (const match of file.text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const target = resolveImport(app, file.path, match[2] as string, known)
    const readers = target ? exported.get(target) : undefined
    if (!readers) continue
    for (const part of (match[1] as string).split(',')) {
      const [imported, local] = part
        .trim()
        .split(/\s+as\s+/)
        .map(name => name.trim())
      if (imported && readers.has(imported)) names.add(local ?? imported)
    }
  }
  return names
}

/** The header of the function whose body opens at `open`: back over its parameters to the end of the statement before. */
function headerOf(code: string, open: number) {
  let depth = 0
  for (let i = open - 1; i >= 0 && i > open - 400; i--) {
    const char = code[i]
    if (char === ')' || char === ']') depth++
    else if (char === '(' || char === '[') depth--
    else if (depth === 0 && (char === ';' || char === '{' || char === '}' || (char === '\n' && code[i - 1] === '\n'))) return code.slice(i + 1, open)
  }
  return code.slice(Math.max(0, open - 400), open)
}

/** The function a directive at `at` opens: the `{` before it, and whether its header says `async`. */
function enclosing(code: string, at: number) {
  const open = code.lastIndexOf('{', at)
  if (open < 0 || code.slice(open + 1, at).trim() !== '') return undefined
  return { open, close: closing(code, open), async: /\basync\b/.test(headerOf(code, open)) }
}

/** Exported functions that aren't async, in a file under a file-level `'use cache'`. */
function syncExports(code: string) {
  const lines: number[] = []
  for (const match of code.matchAll(/^\s*export\s+(default\s+)?(async\s+)?function\b|^\s*export\s+const\s+\w+\s*=\s*(async\b)?/gm)) {
    if (match[2] || match[3]) continue
    // an exported value that isn't a function (a constant, a type) is no cached function
    if (/^\s*export\s+const/.test(match[0]) && !/^\s*(\([^)]*\)|\w+)\s*=>/.test(code.slice(match.index + match[0].length))) continue
    lines.push(lineAt(code, match.index))
  }
  return lines
}

/** Whether `name` is exported from `code`. */
const isExported = (code: string, name: string) =>
  new RegExp(`\\bexport\\s+(?:default\\s+)?(?:async\\s+)?(?:function\\s+|const\\s+|let\\s+)${name}\\b|\\bexport\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`).test(code)

/** 'use cache' scopes that aren't async or read request data, directly or through a helper: `path:line (why)`, and how many scopes there are. */
export async function useCacheHits(app: NextApp, co: Checkout) {
  const files: File[] = []
  for (const path of source(app.files, CODE)) {
    const text = (await co.read(path)) ?? ''
    files.push({ path, text, code: withoutComments(text) })
  }
  const known = new Set(files.map(file => file.path))
  // which exported functions read request data, across files: a few rounds reach helpers of helpers
  const exported = new Map<string, Set<string>>()
  const readers = new Map<string, Set<string>>()
  for (let round = 0; round < 3; round++) {
    for (const file of files) {
      const found = readersOf(file, importedReaders(app, file, exported, known))
      readers.set(file.path, found)
      exported.set(file.path, new Set([...found].filter(name => isExported(file.code, name))))
    }
  }

  const hits: string[] = []
  let scopes = 0
  for (const file of files.filter(file => file.text.includes('use cache'))) {
    const { path, code } = file
    const calls = callsOf(readers.get(path) ?? [])
    const at = calls ? [...code.matchAll(calls)].map(match => ({ index: match.index, what: match[0].replace(/\s*\($/, '') })) : []
    const kind = (what: string) => (requestApis(file.text).includes(what) ? `${what}()` : `${what}(), which reads cookies() or headers(),`)
    if (hasDirective(file.text, DIRECTIVE)) {
      scopes++
      for (const call of at) hits.push(`${path}:${lineAt(code, call.index)} (${kind(call.what)} in a 'use cache' file)`)
      for (const line of syncExports(code)) hits.push(`${path}:${line} (an export of a 'use cache' file must be async)`)
      continue
    }
    for (const match of code.matchAll(INLINE)) {
      const scope = enclosing(code, match.index)
      if (!scope) continue
      scopes++
      if (!scope.async) hits.push(`${path}:${lineAt(code, match.index)} (a 'use cache' function must be async)`)
      if (match[2] === 'private') continue
      for (const call of at.filter(call => call.index > scope.open && call.index < scope.close)) {
        hits.push(`${path}:${lineAt(code, call.index)} (${kind(call.what)} inside 'use cache')`)
      }
    }
  }
  return { hits, scopes }
}
