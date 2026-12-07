import type { Context } from 'just-standards/sdk'
import { elements, lineAt, listed, perApp, source, withoutComments } from 'just-standards/sdk/next'

/** `document.createElement('script')`: a loader written by hand, which next/script replaces whatever vendor it loads. */
const LOADER = /\bcreateElement\(\s*['"`]script['"`]\s*\)/g

/** Script types that are data, not code: JSON-LD, import maps, speculation rules. */
const DATA = /\btype\s*=\s*\{?\s*['"](application\/(ld\+)?json|importmap|speculationrules)['"]/
/** Inline snippets of third-party tags that next/script (or @next/third-parties) should load. */
const THIRD_PARTY = /googletagmanager|gtag\(|google-analytics|\bfbq\(|connect\.facebook\.net|hotjar|clarity\.ms|plausible|cookiebot|hs-scripts|intercom/i
const RENDERS_ELSEWHERE = /from\s+['"](next\/og|@vercel\/og|@react-email\/[\w-]+|react-email|next\/document)['"]/
const GENERATED = /(^|\/)(opengraph-image|twitter-image|icon|apple-icon)\.(tsx|jsx|js)$|(^|\/)emails?\/|(^|\/)pages\/_document\./

export default (ctx: Context) =>
  perApp(ctx, async (app, co) => {
    const hits: string[] = []
    for (const path of source(app.files, /\.(tsx|jsx|js|ts)$/).filter(path => !GENERATED.test(path))) {
      const text = (await co.read(path)) ?? ''
      if (RENDERS_ELSEWHERE.test(text)) continue
      const code = withoutComments(text)
      // a loader of its own: a script element made and injected by hand, in a component, a hook or an inline snippet
      for (const match of code.matchAll(LOADER)) hits.push(`${path}:${lineAt(code, match.index)} (a script injected by hand)`)
      if (!/\.(tsx|jsx|js)$/.test(path) || !text.includes('<script')) continue
      for (const element of elements(code, 'script')) {
        if (DATA.test(element.open)) continue
        const end = code.indexOf('</script>', element.index)
        const body = element.open.endsWith('/>') || end < 0 ? element.open : code.slice(element.index, end)
        if (/\ssrc\s*=/.test(element.open)) hits.push(`${path}:${element.line} (<script src>)`)
        else if (THIRD_PARTY.test(body)) hits.push(`${path}:${element.line} (inline third-party tag)`)
      }
    }
    if (hits.length > 0) return { fail: `third-party scripts in a raw <script> instead of next/script: ${listed(hits)}` }
    return { pass: 'no raw <script> loads a third-party script' }
  })
