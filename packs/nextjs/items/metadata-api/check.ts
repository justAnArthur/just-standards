import type { Context } from 'just-standards/sdk'
import { closing, functionSpan, grep, listed, perApp, source, withoutComments } from 'just-standards/sdk/next'

/** Head tags written by hand: `<head>`, `next/head`, `<meta name|property|…>` (`itemProp` microdata is fine), and the `<link>`s the Metadata API owns. */
const HAND_WRITTEN =
  /<head(\s|>)|from\s+['"]next\/head['"]|<meta\s[^>]*\b(name|property|httpEquiv|http-equiv|charSet|charset)\s*=|<link\s[^>]*\brel\s*=\s*\{?\s*['"](canonical|icon|shortcut icon|apple-touch-icon|alternate|manifest)['"]/
const TITLE = /<title(\s|>)/
/** Files that render no page head: generated images, emails, the pages router's own `next/head` pages. */
const ELSEWHERE = /(^|\/)(opengraph-image|twitter-image|icon|apple-icon)\.(tsx|jsx|js)$|(^|\/)emails?\/|(^|\/)pages\//
const ROOT = /<html[\s>]/
const GLOBAL_ERROR = /(^|\/)app\/global-error\.(tsx|jsx|js)$/
const STATIC = /export\s+const\s+metadata\s*(?::\s*\w+)?\s*=\s*/
const DYNAMIC = /export\s+(?:async\s+)?function\s+generateMetadata\b|export\s+const\s+generateMetadata\b/

/** A non-empty value for `key` in an object literal: `title: 'Acme'`, `description: site.description`, `title: { default, template }` (on one line or several). */
const filled = (block: string, key: string) => {
  const match = block.match(new RegExp(`(?:^|[\\s,{])${key}\\s*:\\s*([^,}\\n]+)|(?:^|[\\s,{])${key}\\s*[,}\\n]`))
  if (!match) return false
  const value = (match[1] ?? key).trim()
  if (value.startsWith('{') && match[1] !== undefined) {
    const open = (match.index ?? 0) + match[0].indexOf('{', match[0].indexOf(':'))
    // some key of the object (default, absolute, template) has a non-blank value
    return /:\s*(?:(['"`])\s*[^\s'"`]|(?!undefined\b|null\b)[\w$])/.test(block.slice(open + 1, closing(block, open)))
  }
  return !/^(['"`])\s*\1$|^(undefined|null|\{\s*\}?)$/.test(value)
}

/** The names a destructuring binds: `{ default: RootLayout, metadata }` binds RootLayout and metadata. */
const bound = (pattern: string) =>
  pattern
    .split(',')
    .map(part => part.split(':').pop()?.split('=')[0]?.trim() ?? '')
    .filter(Boolean)
/** `[export] const { … } = [await] factory(`: the destructured names and the function called. */
const DESTRUCTURED = /(export\s+)?const\s*\{([^}]*)\}\s*(?::[^=]+)?=\s*(?:await\s+)?([\w$.]+)\s*\(/g
const METADATA_NAMES = ['metadata', 'generateMetadata']

/**
 * Metadata the layout takes from a shared helper as a whole: re-exported (`export { metadata } from '…'`), or destructured
 * from a factory's result and exported (`export const { default: RootLayout, metadata, generateMetadata } =
 * createRootLayoutExports(…)`, or `const { metadata } = …` with `export { metadata }`). Taken as given, as a helper's
 * metadata object is.
 */
function delegatedMetadata(code: string): string | undefined {
  const reexport = code.match(/export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/)
  if (reexport && bound((reexport[1] as string).replace(/\bas\b/g, ':')).some(name => METADATA_NAMES.includes(name)))
    return `metadata re-exported from ${reexport[2]}`
  const exportedLater = [...code.matchAll(/export\s*\{([^}]*)\}(?!\s*from)/g)].flatMap(([, names]) => bound((names as string).replace(/\bas\b/g, ':')))
  for (const [, exported, pattern, factory] of code.matchAll(DESTRUCTURED)) {
    const names = bound(pattern as string).filter(name => METADATA_NAMES.includes(name))
    const shared = names.filter(name => exported || exportedLater.includes(name))
    if (shared.length) return `${shared.join(' and ')} from ${factory}()`
  }
  return undefined
}

/**
 * What the root layout's metadata says: a literal object needs a non-empty title and description; one built by a call
 * or read from a variable (a shared helper) is taken as given; generateMetadata must build them or delegate.
 */
function metadataOf(code: string): { ok: boolean; why: string } | undefined {
  const delegated = delegatedMetadata(code)
  if (delegated) return { ok: true, why: delegated }
  const fixed = code.match(STATIC)
  if (fixed?.index !== undefined) {
    const at = fixed.index + fixed[0].length
    if (code[at] !== '{') return { ok: true, why: 'metadata from a helper' }
    const block = code.slice(at, closing(code, at) + 1)
    const missing = ['title', 'description'].filter(key => !filled(block, key))
    return missing.length ? { ok: false, why: `its metadata has no ${missing.join(' or ')}` } : { ok: true, why: 'metadata with a title and description' }
  }
  const dynamic = code.match(DYNAMIC)
  if (dynamic?.index !== undefined) {
    const span = functionSpan(code, dynamic.index)
    const body = span
      ? code
          .split('\n')
          .slice(span[0] - 1, span[1])
          .join('\n')
      : ''
    const delegates = /\breturn\s+(await\s+)?[\w.]+\(|=>\s*[\w.]+\(|\.\.\.\w/.test(body)
    const missing = ['title', 'description'].filter(key => !new RegExp(`\\b${key}\\b`).test(body))
    if (delegates || missing.length === 0) return { ok: true, why: 'generateMetadata' }
    return { ok: false, why: `its generateMetadata returns no ${missing.join(' or ')}` }
  }
  return undefined
}

/** Local names a file imports (not `import type`), each with the module it comes from. */
function importedNames(code: string) {
  const names = new Map<string, string>()
  for (const [, clause, module] of code.matchAll(/import\s+(?!type[\s{])([\w$\s,{}*]+?)\s+from\s*['"]([^'"]+)['"]/g)) {
    const braced = (clause as string).match(/\{([^}]*)\}/)?.[1] ?? ''
    for (const part of braced.split(',')) {
      if (/^\s*type\s/.test(part)) continue
      const local = part
        .split(/\s+as\s+/)
        .pop()
        ?.trim()
      if (local) names.set(local, module as string)
    }
    for (const name of (clause as string)
      .replace(/\{[^}]*\}/, '')
      .replace(/\*\s*as\s*/, '')
      .split(','))
      if (name.trim()) names.set(name.trim(), module as string)
  }
  return names
}

/**
 * Where a layout that writes no `<html>` gets it from: an imported layout re-exported or exported as is, the result of an
 * imported factory (`const { default: RootLayout } = createRootLayoutExports(…)`), or an imported `*Layout` component
 * it renders (Payload's `<RootLayout>`). Undefined when it renders no `<html>` at all.
 */
function htmlFrom(code: string): string | undefined {
  const reexport = code.match(/export\s*\{[^}]*\bdefault\b[^}]*\}\s*from\s*['"]([^'"]+)['"]/)
  if (reexport) return reexport[1]
  const imported = importedNames(code)
  const named = (name: string, module: string) => `${name} from ${module}`
  const exported = code.match(/export\s+default\s+([\w$]+)\s*;?\s*(?:\n|$)/)?.[1] ?? code.match(/export\s*\{[^}]*?\b([\w$]+)\s+as\s+default\b/)?.[1]
  if (exported) {
    const module = imported.get(exported)
    if (module) return named(exported, module)
    const escaped = exported.replace(/\$/g, '\\$')
    const built =
      code.match(new RegExp(`const\\s*\\{[^}]*\\bdefault\\s*:\\s*${escaped}\\b[^}]*\\}\\s*=\\s*(?:await\\s+)?([\\w$]+)\\s*\\(`)) ??
      code.match(new RegExp(`const\\s+${escaped}\\s*(?::[^=]+)?=\\s*(?:await\\s+)?([\\w$]+)\\s*\\(`))
    const factory = built?.[1]
    if (factory && imported.has(factory)) return named(factory, imported.get(factory) as string)
  }
  // `export const { default: RootLayout, metadata } = createRootLayoutExports(…)`: the default export is the factory's
  for (const [, exportedHere, pattern, factory] of code.matchAll(DESTRUCTURED)) {
    const module = imported.get(factory as string)
    if (exportedHere && module && /\bdefault\s*:/.test(pattern as string)) return named(factory as string, module)
  }
  for (const [, tag] of code.matchAll(/<([A-Z][\w$]*Layout)(?=[\s/>])/g)) {
    const module = imported.get(tag as string)
    if (module) return named(tag as string, module)
  }
  return undefined
}

const PAGE = /(^|\/)page\.(tsx|jsx|ts|js)$/
const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

export default (ctx: Context) =>
  perApp(ctx, async (app, co) => {
    const files = source(app.appFiles, /\.(tsx|jsx|ts|js)$/)
    if (files.length === 0) return { pass: 'no app/ router: pages/ uses next/head, which is its metadata API' }
    /** Whether every page under a layout that leaves metadata to its pages (Payload's admin) exports metadata or generateMetadata. */
    const pagesHaveMetadata = async (layout: string) => {
      const pages = files.filter(path => PAGE.test(path) && path.startsWith(dirOf(layout)))
      if (pages.length === 0) return false
      for (const page of pages) {
        const code = withoutComments((await co.read(page)) ?? '')
        if (!STATIC.test(code) && !DYNAMIC.test(code) && !/export\s*\{[^}]*\b(metadata|generateMetadata)\b[^}]*\}/.test(code)) return false
      }
      return true
    }
    const components = source(app.files, /\.(tsx|jsx|js)$/).filter(path => !ELSEWHERE.test(path))
    const withoutSvg: string[] = []
    // global-error replaces the root layout and is a client component: Next supports no metadata there and documents
    // React's <title> instead (file-conventions/error), so its <title> is the way, not a hand-written head
    for (const path of components) if (!((await co.read(path)) ?? '').includes('<svg') && !GLOBAL_ERROR.test(path)) withoutSvg.push(path)
    const hits = [...(await grep(co, components, HAND_WRITTEN)), ...(await grep(co, withoutSvg, TITLE))]
    if (hits.length > 0) return { fail: `head tags written by hand instead of metadata / generateMetadata: ${listed(hits)}` }

    // every root layout states the site's title and description: the ones rendering <html>, and the topmost layout of
    // each route tree, which may get its <html> from an imported layout or factory (payload-www, Payload's admin)
    const layouts = files.filter(path => /(^|\/)layout\.(tsx|jsx|js)$/.test(path))
    const roots: { path: string; code: string; from?: string }[] = []
    for (const path of layouts) {
      const code = withoutComments((await co.read(path)) ?? '')
      const topmost = !layouts.some(other => other !== path && dirOf(path).startsWith(dirOf(other)))
      if (ROOT.test(code)) roots.push({ path, code })
      else if (topmost) roots.push({ path, code, from: htmlFrom(code) })
    }
    if (roots.length === 0) return { fail: 'no root layout in app/ renders <html>' }
    const problems: string[] = []
    const found: string[] = []
    for (const root of roots) {
      const delegated = root.from ? `<html> from ${root.from}; ` : ''
      if (!ROOT.test(root.code) && !root.from) {
        problems.push(`${root.path} renders no <html>, itself or through an imported layout`)
        continue
      }
      const metadata = metadataOf(root.code)
      if (metadata && !metadata.ok) problems.push(`${root.path}: ${metadata.why}`)
      else if (metadata) found.push(`${root.path} (${delegated}${metadata.why})`)
      else if (root.from && (await pagesHaveMetadata(root.path))) found.push(`${root.path} (${delegated}metadata in every page under it)`)
      else problems.push(`${root.path} exports neither metadata nor generateMetadata`)
    }
    if (problems.length > 0) return { fail: listed(problems) }
    return { pass: `no head tags by hand; ${listed(found)}` }
  })
