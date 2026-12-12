import { ASYNC_REQUEST_APIS } from './arrived.ts'
import { atLeast, type Checkout, closing, functionSpan, importsFrom, lineAt, type NextApp, source, withoutComments } from 'just-standards/sdk/next'

/** The files Next passes `params` (and a page's `searchParams`) to as a Promise since 15. */
const SPECIAL = /(^|\/)(page|layout|route|default)\.(tsx|jsx|ts|js|mjs)$/
/** Image metadata routes: their `params` became a Promise in 16 (the v16 guide, "Async parameters for icon, and open-graph Image"). */
const IMAGE_ROUTE = /(^|\/)(opengraph-image|twitter-image|icon|apple-icon)\.(tsx|jsx|ts|js|mjs)$/
/** A route handler gets `params` only: a `searchParams` there is the request's own `URLSearchParams`. */
const ROUTE = /(^|\/)route\.(tsx|jsx|ts|js|mjs)$/
/** The functions Next calls with the props: the default export, metadata and viewport, route handlers. */
const ENTRY =
  /\bexport\s+default\b|\bexport\s+(?:async\s+)?function\s+(?:generateMetadata|generateViewport|GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|\bexport\s+const\s+(?:generateMetadata|generateViewport|GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=/
/** Functions that still get plain params: a nested `generateStaticParams` gets its parent's, `generateImageMetadata` its own. */
const SYNC_PARAMS = /\b(generateStaticParams|generateImageMetadata|generateSitemaps)\b/g
const REQUEST_APIS = new Set(['cookies', 'headers', 'draftMode'])
/** The temporary casts the 15 codemod leaves: the docs say to resolve them, not keep them. */
const UNWRAPPED = /\bUnsafeUnwrapped(Cookies|Headers|DraftMode|Params|SearchParams)\b/

/** Lines of the functions in `code` that still get sync params. */
function syncLines(code: string) {
  const skip = new Set<number>()
  for (const match of code.matchAll(SYNC_PARAMS)) {
    const span = functionSpan(code, match.index)
    if (span) for (let line = span[0]; line <= span[1]; line++) skip.add(line)
  }
  return skip
}

/**
 * Local functions that hand a request API's Promise back unawaited: `const jar = () => cookies()`,
 * `function h() { return headers() }`. A property read off their call (`jar().get('x')`) is the same sync read.
 */
function wrappers(code: string, call: string) {
  const names = new Set<string>()
  const arrow = new RegExp(`\\b(?:const|let|var)\\s+(\\w+)\\s*=\\s*(?:async\\s*)?\\([^)]*\\)\\s*(?::[^=]+)?=>\\s*${call}`, 'g')
  for (const match of code.matchAll(arrow)) names.add(match[1] as string)
  for (const match of code.matchAll(/\bfunction\s+(\w+)\s*\(/g)) {
    const span = functionSpan(code, match.index)
    if (!span) continue
    const body = code
      .split('\n')
      .slice(span[0] - 1, span[1])
      .join('\n')
    if (new RegExp(`\\breturn\\s+${call}`).test(body)) names.add(match[1] as string)
  }
  return [...names]
}

/** `cookies()`, `headers()` and `draftMode()` from next/headers used without `await` (or React's `use`), directly or through a local wrapper. */
function syncRequestApis(code: string) {
  const names = [...importsFrom(code, 'next/headers')].filter(([, imported]) => REQUEST_APIS.has(imported)).map(([local]) => local)
  if (names.length === 0) return []
  const call = `\\b(?:${[...names, ...wrappers(code, `\\b(?:${names.join('|')})\\(\\)`)].join('|')})\\(\\)`
  const hits: number[] = []
  // a property read straight off the call (`cookies().get('x')`, even after `await`, reads the Promise)
  for (const match of code.matchAll(new RegExp(`${call}\\s*\\.\\s*\\w`, 'g'))) hits.push(lineAt(code, match.index))
  // the call kept in a variable, or destructured, without await
  for (const match of code.matchAll(new RegExp(`\\b(?:const|let|var)\\s+(?:\\w+|\\{[^}]*\\})\\s*(?::[^=]+)?=\\s*${call}`, 'g')))
    hits.push(lineAt(code, match.index))
  return hits
}

/** The type annotations in `code`: `type X = {…}`, `interface X {…}`, and a parameter's `}: {…}` or `(props: {…})`. */
function typeBlocks(code: string) {
  const blocks: { index: number; text: string }[] = []
  for (const match of code.matchAll(/\btype\s+\w+(?:<[^>]*>)?\s*=\s*\{|\binterface\s+\w+[^{]*\{|\}\s*:\s*\{|\(\s*\w+\s*:\s*\{/g)) {
    const open = match.index + match[0].length - 1
    const close = closing(code, open)
    if (close > 0) blocks.push({ index: match.index, text: code.slice(match.index, close + 1) })
  }
  return blocks
}

/**
 * Lines of the functions that take `name` as a parameter of their own and aren't one Next calls with the props: a
 * helper's `function parse(params: …)`, an arrow's `searchParams.then(params => …)`. A read there is of that value.
 */
function ownParamLines(code: string, name: string) {
  const skip = new Set<number>()
  const add = (from: number, span: [number, number] | undefined) => {
    const before = code.slice(code.lastIndexOf('\n', from - 1) + 1, from)
    if (span && !ENTRY.test(before + code.slice(from, from + 80).split('\n')[0])) for (let line = span[0]; line <= span[1]; line++) skip.add(line)
  }
  // function name(…, params: T, …) {
  for (const match of code.matchAll(new RegExp(`\\bfunction\\s*\\*?\\s*\\w*\\s*\\(\\s*(?:[^()]*,\\s*)?${name}\\s*[:,)=?]`, 'g')))
    add(match.index, functionSpan(code, match.index))
  // (…, params: T) => …
  for (const match of code.matchAll(new RegExp(`\\(\\s*(?:[^()]*,\\s*)?${name}\\s*(?:\\?\\s*)?(?::[^()]*(?:\\([^()]*\\)[^()]*)*)?\\)\\s*(?::[^=]+)?=>`, 'g')))
    add(match.index, functionSpan(code, match.index))
  // params => …
  for (const match of code.matchAll(new RegExp(`(?<![\\w$.])${name}\\s*=>\\s*`, 'g'))) {
    const start = match.index + match[0].length
    const end = '{(['.includes(code[start] as string) ? closing(code, start) : start
    add(match.index, [lineAt(code, match.index), lineAt(code, end)])
  }
  return skip
}

/** `params` and `searchParams` read as plain objects in a file Next gives Promises to. */
function syncParams(code: string, names: string[]) {
  const skip = syncLines(code)
  const own = new Map(names.map(name => [name, ownParamLines(code, name)]))
  const hits: number[] = []
  const add = (index: number, name?: string) => {
    const line = lineAt(code, index)
    if (!skip.has(line) && !(name && own.get(name)?.has(line))) hits.push(line)
  }
  // typed as an object, not a Promise: `{ params }: { params: { slug: string } }`
  for (const block of typeBlocks(code)) {
    const typed = block.text.match(/\b(params|searchParams)\??\s*:\s*\{/)
    if (typed?.index !== undefined && names.includes(typed[1] as string)) add(block.index + typed.index, typed[1])
  }
  for (const name of names) {
    // bound in the file to something resolved: `const params = await props.params`, `useParams()`, `new URL(…).searchParams`
    const bound = new RegExp(`\\b(?:const|let|var)\\s+${name}\\b|\\b(?:const|let|var)\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*=`).test(code)
    const prop = `(?:props|segmentData|context|ctx)\\.${name}`
    const read = bound ? prop : `(?<![\\w$.])(?:${prop}|${name})`
    // destructured without await: `const { slug } = params`
    for (const match of code.matchAll(new RegExp(`\\b(?:const|let|var)\\s*\\{[^}]*\\}\\s*=\\s*${read}\\s*(?:[;\\n]|$)`, 'g'))) add(match.index, name)
    // a property read off it: `params.slug`
    for (const match of code.matchAll(new RegExp(`${read}\\.(?!then\\b)\\w`, 'g'))) add(match.index, name)
  }
  return hits
}

/** Where the app reads params, searchParams, cookies(), headers() or draftMode() synchronously: `path:line (why)`. */
export async function asyncRequestHits(app: NextApp, co: Checkout, version: string | undefined) {
  // a 15.0.0 prerelease before them (15.0.0-canary.53, 15.0.0-rc.0) reads them synchronously
  if (!atLeast(version, ASYNC_REQUEST_APIS)) return []
  const v16 = atLeast(version, '16.0.0')
  const hits: string[] = []
  for (const path of source(app.files, /\.(tsx|jsx|ts|js|mjs)$/)) {
    const text = await co.read(path)
    if (!text) continue
    const code = withoutComments(text)
    const lines = new Set(syncRequestApis(code))
    const special = app.appFiles.includes(path) && (SPECIAL.test(path) || (v16 && IMAGE_ROUTE.test(path)))
    if (special) for (const line of syncParams(code, ROUTE.test(path) ? ['params'] : ['params', 'searchParams'])) lines.add(line)
    code.split('\n').forEach((line, index) => UNWRAPPED.test(line) && lines.add(index + 1))
    for (const line of [...lines].sort((a, b) => a - b)) hits.push(`${path}:${line} (a request API read synchronously)`)
  }
  return hits
}
