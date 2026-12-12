import type { Page } from 'playwright-core'
import { type Context, crawl, get, type Outcome, pathOf, resolve, sameForUa, sameUrl, type Visit } from 'just-standards/sdk'
import { short, some } from 'just-standards/sdk/site'

/** Words of visible text the main content needs as served: a short landing page has a few hundred, an empty app shell a handful. */
export const MIN_WORDS = 120
/** Pages of the crawl read: the home page and a sample of the sitemap and of the links. */
const PAGES = 8
/** Under this share of the words a browser shows in the HTML as served, JavaScript draws the content. */
const SHOWN_SHARE = 0.5
/** Pages whose main text shares more than this are one shell, not pages. */
const SAME_TEXT = 0.9
/** Short crawled pages rendered on the home page's visit, within this time: the visit is cut off at 90 s. */
const RENDERED_SHORT = 4
const RENDER_BUDGET_MS = 40_000
const RENDER_TIMEOUT_MS = 20_000

// Not `[hidden]`: read as sent, a streamed page holds its content in `<div hidden id="S:n">` until a script moves it,
// and a crawler that runs no script still reads that text.
const HIDDEN = 'script, style, noscript, template, svg, iframe, head'
const CHROME = 'header, nav, footer, aside, [role="banner"], [role="navigation"], [role="contentinfo"], dialog'
const FILLER = /\blorem ipsum\b|\bdolor sit amet\b|\bconsectetur adipiscing\b/i

const words = (text: string) => text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length
const collapse = (text: string) =>
  text
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/g, '')
    .replace(/\s+/g, ' ')
    .trim()
const wordSet = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(word => word.length > 2),
  )

/** The visible text inside the elements matching `selector`, with `drop` removed first. */
async function textOf(html: string, selector: string, drop: string) {
  const visible = await new HTMLRewriter()
    .on(drop, { element: element => void element.remove() })
    .transform(new Response(html))
    .text()
  let text = ''
  let depth = 0
  await new HTMLRewriter()
    .on(selector, {
      element(element) {
        depth++
        element.onEndTag(() => void depth--)
      },
      text(chunk) {
        if (depth > 0) text += chunk.text
      },
    })
    .on('img[alt]', {
      element(element) {
        if (depth > 0) text += ` ${element.getAttribute('alt')} `
      },
    })
    .on('*', {
      // block boundaries separate words
      element: () => void (text += ' '),
    })
    .transform(new Response(visible))
    .text()
  return collapse(text)
}

/** What a crawler that runs no JavaScript reads on the page: its h1s and the words of its main content. */
export async function served(html: string) {
  const h1 = (await textOf(html, 'h1', HIDDEN)).trim()
  const hasMain = /<main[\s>]/i.test(html)
  const main = hasMain ? await textOf(html, 'main, [role="main"]', HIDDEN) : ''
  // a page without <main>, or whose <main> is empty while the content sits next to it: the body without its header, nav and footer
  const body = await textOf(html, 'body', `${HIDDEN}, ${CHROME}`)
  const content = words(main) >= MIN_WORDS ? main : body.length > main.length ? body : main
  return { h1, where: content === main && hasMain ? 'main' : 'the body outside header, nav and footer', words: words(content), text: content }
}

const shortProblem = (page: { words: number; where: string }) =>
  `${page.words} words of visible text in ${page.where}, under ${MIN_WORDS}: the content comes only with JavaScript`

/**
 * What a crawler that runs no JavaScript loses on a page, read from the HTML as served: too few words, or filler. A page
 * without an h1 is no finding here (that is seo/one-h1's): only an h1 a browser shows and the HTML lacks is (renderedProblem).
 */
export async function pageProblems(html: string) {
  const page = await served(html)
  const problems: string[] = []
  if (page.words < MIN_WORDS) problems.push(shortProblem(page))
  const filler = page.text.match(FILLER)?.[0]
  if (filler) problems.push(`the served text is filler ("${short(filler)}"), not the content`)
  return { page, problems }
}

/**
 * What JavaScript adds to the page: an h1 the browser shows that the HTML as served lacks, or the words of the page a browser shows (its DOM once rendered) that the HTML as
 * served lacks. Both are read the same way, `<script>` contents left out, so a React Server Components payload or a
 * JSON blob never counts as text: only what the browser puts on the page does.
 */
export async function renderedProblem(servedHtml: string, renderedHtml: string) {
  const heading = (await textOf(renderedHtml, 'h1', HIDDEN)).trim()
  if (heading && !(await textOf(servedHtml, 'h1', HIDDEN)).trim())
    return `a browser shows the h1 "${short(heading)}", which the HTML as served lacks: JavaScript draws the heading`
  const shown = wordSet(await textOf(renderedHtml, 'body', HIDDEN))
  if (shown.size < MIN_WORDS / 2) return undefined
  const served = wordSet(await textOf(servedHtml, 'body', HIDDEN))
  let inHtml = 0
  for (const word of shown) if (served.has(word)) inHtml++
  const share = inHtml / shown.size
  if (share >= SHOWN_SHARE) return undefined
  return `a browser shows ${shown.size} distinct words, ${Math.round(share * 100)} % of them in the HTML as served: JavaScript draws the content`
}

export interface Rendered {
  /** the visited page as the browser rendered it, after hydration and client-side rendering */
  html: string
  /** on the home page's visit: the crawled pages that serve under MIN_WORDS words, as the browser renders them */
  short?: { url: string; html: string }[]
}

/**
 * The page as the browser rendered it. On the home page's visit, also the crawled pages that serve too few words: a
 * short page (a tracking form, a thank-you page) is short for a browser too, and only rendering it tells it from a shell.
 */
export async function probe(page: Page, visit: Visit, { asset }: Context): Promise<Rendered> {
  const html = await page.content()
  if (!asset.url || !sameUrl(visit.url, resolve('/', asset.url))) return { html }
  const started = Date.now()
  const shortPages: NonNullable<Rendered['short']> = []
  for (const crawled of await crawl(asset.url, PAGES)) {
    if (shortPages.length >= RENDERED_SHORT || Date.now() - started > RENDER_BUDGET_MS) break
    if (crawled.status !== 200 || !crawled.sent || sameUrl(crawled.final, visit.final)) continue
    if ((await served(crawled.sent)).words >= MIN_WORDS) continue
    const tab = await page.context().newPage()
    try {
      await tab.goto(crawled.final, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS })
      await tab.waitForLoadState('networkidle', { timeout: RENDER_TIMEOUT_MS / 4 }).catch(() => {})
      shortPages.push({ url: crawled.final, html: await tab.content() })
    } catch {
      // not rendered: the page is judged by its served HTML alone
    } finally {
      await tab.close().catch(() => {})
    }
  }
  return { html, short: shortPages }
}

/** The share of the larger set's words two sets share. */
function overlap(a: Set<string>, b: Set<string>) {
  const larger = Math.max(a.size, b.size)
  if (larger === 0) return 1
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  return shared / larger
}

/**
 * Every crawled page's HTML as served, before any JavaScript runs, carries its own main content (not filler,
 * not one shell repeated on every page), the visited pages' text in a browser is mostly in that HTML already (not drawn
 * by JavaScript), and crawlers get the page a browser gets.
 */
export default async function serverRendered(visits: Visit[], { asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const crawled = await crawl(asset.url, PAGES)
  const home = crawled[0]
  if (!home || home.status !== 200) return { state: 'error', evidence: `${asset.url} answered ${home?.status || `nothing (${home?.error})`}` }
  const pages = crawled.filter(page => page.status === 200 && page.sent)
  const probes = visits.flatMap(visit => (visit.status === 200 && visit.probe ? [{ visit, rendered: visit.probe as Rendered }] : []))
  const renderedOf = (page: { url: string; final: string }) =>
    probes.find(({ visit }) => sameUrl(page.final, visit.final) || sameUrl(page.url, visit.url))?.rendered.html ??
    probes.flatMap(({ rendered }) => rendered.short ?? []).find(other => sameUrl(other.url, page.final))?.html
  const failures: string[] = []
  const texts: Set<string>[] = []
  for (const page of pages) {
    const { page: read, problems } = await pageProblems(page.sent)
    // a page short in the HTML and short in a browser too is a short page, not one JavaScript draws
    const rendered = read.words < MIN_WORDS ? renderedOf(page) : undefined
    const shortForAll = rendered !== undefined && (await served(rendered)).words < MIN_WORDS
    for (const problem of problems) if (!(shortForAll && problem === shortProblem(read))) failures.push(`${pathOf(page.url)}: ${problem}`)
    texts.push(wordSet(read.text))
  }
  // one shell on every page: the same "main content" whatever the URL
  const [first, ...rest] = texts
  if (first?.size && rest.length >= 2 && rest.every(other => overlap(first, other) > SAME_TEXT))
    failures.push(`${texts.length} pages serve the same main text: the HTML is a shell, each page's own content comes with JavaScript`)
  // what the browser shows against what was served
  for (const { visit, rendered } of probes) {
    const known = pages.find(page => sameUrl(page.final, visit.final) || sameUrl(page.url, visit.url))
    const servedHtml =
      known?.sent ??
      (await get(visit.final).then(
        response => response.text(),
        () => undefined,
      ))
    const problem = servedHtml === undefined ? undefined : await renderedProblem(servedHtml, rendered.html)
    if (problem) failures.unshift(`${pathOf(visit.final)}: ${problem}`)
  }
  if (failures.length) return { state: 'fail', evidence: `${some(failures)} (${pages.length} pages)` }
  try {
    const difference = await sameForUa(['googlebot', 'gptbot'], home.final)
    if (difference) return { state: 'fail', evidence: difference }
  } catch (error) {
    return { state: 'error', evidence: (error as Error).message }
  }
  return {
    state: 'pass',
    evidence: `every page's HTML as served has its own content, a browser shows what the HTML already says, and crawlers get what a browser gets (${pages.length} pages, ${visits.length} in a browser)`,
  }
}
