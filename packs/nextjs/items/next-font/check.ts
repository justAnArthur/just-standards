import type { Context } from 'just-standards/sdk'
import { lineAt, listed, perApp, source, withoutComments } from 'just-standards/sdk/next'

/** A remote URL: `https://…` or protocol-relative `//…`. */
const REMOTE = String.raw`(?:https?:)?\/\/[^'"\s)]+`
/** `<link … href="https://…">` loading a stylesheet, a font file or a preconnect to a font host. */
const LINK = /<link\s[^>]*>/g
const FONT_LINK = /\brel\s*=\s*\{?\s*['"](stylesheet|preload|preconnect|dns-prefetch)['"]/
const FONTISH = /font|typekit|typography|\.(woff2?|ttf|otf|eot)\b/i
/** `@import url(https://…)` or `@import "https://…"`: a remote stylesheet in CSS, from any host. */
const IMPORT = new RegExp(String.raw`@import\s+(?:url\(\s*)?['"]?(${REMOTE})`, 'g')
/** `@font-face { … src: url(https://…) }`: a font file from another host, loaded without next/font. */
const FONT_FACE = /@font-face\s*\{[^}]*\}/g
const REMOTE_SRC = new RegExp(String.raw`url\(\s*['"]?(${REMOTE})`)

/** Where a component or stylesheet loads a font, or font CSS, from another host: `path:line (what)`. */
function remoteFonts(path: string, text: string) {
  const code = /\.(css|scss|sass|less)$/.test(path) ? text.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' ')) : withoutComments(text)
  const hits: string[] = []
  for (const match of code.matchAll(LINK)) {
    const href = match[0].match(new RegExp(String.raw`\bhref\s*=\s*\{?\s*['"\`](${REMOTE})`))?.[1]
    const rel = match[0].match(FONT_LINK)?.[1]
    // any remote stylesheet may carry @font-face rules; preloads and preconnects only count when they point at fonts
    if (href && rel && (rel === 'stylesheet' || FONTISH.test(href))) hits.push(`${path}:${lineAt(code, match.index)} (<link> to ${href})`)
  }
  for (const match of code.matchAll(IMPORT)) hits.push(`${path}:${lineAt(code, match.index)} (@import of ${match[1]})`)
  for (const match of code.matchAll(FONT_FACE)) {
    const src = match[0].match(REMOTE_SRC)?.[1]
    if (src) hits.push(`${path}:${lineAt(code, match.index)} (@font-face from ${src})`)
  }
  return hits
}

export default (ctx: Context) =>
  perApp(ctx, async (app, co) => {
    const hits: string[] = []
    for (const path of source(app.files, /\.(tsx|jsx|ts|js|mjs|css|scss|sass|less)$/)) hits.push(...remoteFonts(path, (await co.read(path)) ?? ''))
    if (hits.length > 0) return { fail: `fonts loaded from another host instead of next/font: ${listed(hits)}` }
    return { pass: 'no font, nor font CSS, loaded from another host' }
  })
