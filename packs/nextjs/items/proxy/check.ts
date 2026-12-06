import type { Context } from 'just-standards/sdk'
import { closing, codeLines, configFiles, listed, withoutComments } from 'just-standards/sdk/next'
import { perAppOrNa } from '../../apps.ts'

const FILE = /^(src\/)?(middleware|proxy)\.(ts|js|mjs|tsx|jsx)$/
const EDGE = /\bruntime\s*:\s*['"](experimental-)?edge['"]/
const MIDDLEWARE_EXPORT = /export\s+(async\s+)?function\s+middleware\b|export\s+const\s+middleware\b|\bas\s+middleware\b/
/** What Next runs from proxy.ts: a function exported as `proxy`, or the default export. */
const PROXY_EXPORT = /export\s+(async\s+)?function\s+proxy\b|export\s+const\s+proxy\b|\bas\s+proxy\b|export\s*\{[^}]*\bproxy\b[^}]*\}|export\s+default\b/
const RUNTIME = /\bruntime\s*:/

/** The file's `export const config = {…}`, comments out: the only place Next reads the runtime from. */
function configBlock(text: string) {
  const code = withoutComments(text)
  const match = code.match(/export\s+const\s+config\s*(?::[^=]+)?=\s*\{/)
  if (match?.index === undefined) return ''
  const open = match.index + match[0].length - 1
  return code.slice(open, closing(code, open) + 1)
}

export default (ctx: Context) =>
  perAppOrNa(ctx, async (app, co) => {
    const prefix = app.root ? `${app.root}/` : ''
    const files = app.files.filter(path => path.startsWith(prefix) && FILE.test(path.slice(prefix.length)))
    if (files.length === 0) return { na: 'no middleware or proxy file' }
    const hits: string[] = []
    let edge = ''
    for (const path of files) {
      const text = (await co.read(path)) ?? ''
      if (/(^|\/)middleware\.\w+$/.test(path)) {
        // the middleware stays only when its config keeps the edge runtime on purpose: proxy is Node.js only
        if (EDGE.test(configBlock(text))) edge = `; ${path} keeps the edge runtime on purpose`
        else hits.push(`${path} (rename to proxy)`)
        continue
      }
      for (const line of codeLines(text, MIDDLEWARE_EXPORT)) hits.push(`${path}:${line} (export proxy, not middleware)`)
      for (const line of codeLines(text, RUNTIME)) hits.push(`${path}:${line} (proxy has no runtime option: setting one throws)`)
      if (!PROXY_EXPORT.test(withoutComments(text))) hits.push(`${path} (exports no proxy function, nor a default one)`)
    }
    if (files.some(path => /(^|\/)middleware\.\w+$/.test(path)) && files.some(path => /(^|\/)proxy\.\w+$/.test(path)))
      hits.push('both a middleware and a proxy file: keep one')
    for (const file of await configFiles(app, co)) {
      for (const line of codeLines(file.text, /\bskipMiddlewareUrlNormalize\b/))
        hits.push(`${file.path}:${line} (skipMiddlewareUrlNormalize → skipProxyUrlNormalize)`)
    }
    if (hits.length > 0) return { fail: `the middleware convention is deprecated for proxy: ${listed(hits)}` }
    return { pass: `${files.join(', ')} follows the proxy convention${edge}` }
  })
