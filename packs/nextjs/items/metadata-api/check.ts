import type { Context } from 'just-standards/sdk'
import { closing, functionSpan, grep, listed, perApp, source, withoutComments } from 'just-standards/sdk/next'

/** Head tags written by hand: `<head>`, `next/head`, `<meta name|property|…>` (`itemProp` microdata is fine), and the `<link>`s the Metadata API owns. */
const HAND_WRITTEN =
  /<head(\s|>)|from\s+['"]next\/head['"]|<meta\s[^>]*\b(name|property|httpEquiv|http-equiv|charSet|charset)\s*=|<link\s[^>]*\brel\s*=\s*\{?\s*['"](canonical|icon|shortcut icon|apple-touch-icon|alternate|manifest)['"]/
const TITLE = /<title(\s|>)/
/** Files that render no page head: generated images, emails, the pages router's own `next/head` pages. */
const ELSEWHERE = /(^|\/)(opengraph-image|twitter-image|icon|apple-icon)\.(tsx|jsx|js)$|(^|\/)emails?\/|(^|\/)pages\//
const ROOT = /<html[\s>]/
const STATIC = /export\s+const\s+metadata\s*(?::\s*\w+)?\s*=\s*/
const DYNAMIC = /export\s+(?:async\s+)?function\s+generateMetadata\b|export\s+const\s+generateMetadata\b/

/** A non-empty value for `key` in an object literal: `title: 'Acme'`, `description: site.description`, `title: { default, template }`. */
const filled = (block: string, key: string) => {
  const match = block.match(new RegExp(`(?:^|[\\s,{])${key}\\s*:\\s*([^,}\\n]+)|(?:^|[\\s,{])${key}\\s*[,}\\n]`))
  if (!match) return false
  const value = (match[1] ?? key).trim()
  return !/^(['"`])\s*\1$|^(undefined|null|\{\s*\}?)$/.test(value)
}

/**
 * What the root layout's metadata says: a literal object needs a non-empty title and description; one built by a call
 * or read from a variable (a shared helper) is taken as given; generateMetadata must build them or delegate.
 */
function metadataOf(code: string): { ok: boolean; why: string } | undefined {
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

export default (ctx: Context) =>
  perApp(ctx, async (app, co) => {
    const files = source(app.appFiles, /\.(tsx|jsx|ts|js)$/)
    if (files.length === 0) return { pass: 'no app/ router: pages/ uses next/head, which is its metadata API' }
    const components = source(app.files, /\.(tsx|jsx|js)$/).filter(path => !ELSEWHERE.test(path))
    const withoutSvg: string[] = []
    for (const path of components) if (!((await co.read(path)) ?? '').includes('<svg')) withoutSvg.push(path)
    const hits = [...(await grep(co, components, HAND_WRITTEN)), ...(await grep(co, withoutSvg, TITLE))]
    if (hits.length > 0) return { fail: `head tags written by hand instead of metadata / generateMetadata: ${listed(hits)}` }

    // every root layout (the ones rendering <html>, one per route group) states the site's title and description
    const layouts = files.filter(path => /(^|\/)layout\.(tsx|jsx|js)$/.test(path))
    const roots: { path: string; code: string }[] = []
    for (const path of layouts) {
      const code = withoutComments((await co.read(path)) ?? '')
      if (ROOT.test(code)) roots.push({ path, code })
    }
    if (roots.length === 0) return { fail: 'no root layout in app/ renders <html>' }
    const problems: string[] = []
    const found: string[] = []
    for (const root of roots) {
      const metadata = metadataOf(root.code)
      if (!metadata) problems.push(`${root.path} exports neither metadata nor generateMetadata`)
      else if (!metadata.ok) problems.push(`${root.path}: ${metadata.why}`)
      else found.push(`${root.path} (${metadata.why})`)
    }
    if (problems.length > 0) return { fail: listed(problems) }
    return { pass: `no head tags by hand; ${listed(found)}` }
  })
