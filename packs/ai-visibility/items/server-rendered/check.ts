import type { Page } from 'playwright-core'
import { type Context, crawl, get, type Outcome, pathOf, sameForUa, sameUrl, type Visit } from 'just-standards/sdk'
import { short, some } from 'just-standards/sdk/site'

/** Words of visible text the main content needs as served: a short landing page has a few hundred, an empty app shell a handful. */
export const MIN_WORDS = 120
/** Pages of the crawl read: the home page and a sample of the sitemap and of the links. */
const PAGES = 8
/** Under this share of the words a browser shows in the HTML as served, JavaScript draws the content. */
const SHOWN_SHARE = 0.5
/** Pages whose main text shares more than this are one shell, not pages. */
const SAME_TEXT = 0.9

// Not `[hidden]`: Next.js streams suspended content into `<div hidden>` and moves it with a script; a crawler still reads it.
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

/** What a crawler that runs no JavaScript loses on a page, read from the HTML as served: no h1, too few words, or filler. */
export async function pageProblems(html: string) {
  const page = await served(html)
  const problems: string[] = []
  if (!page.h1) problems.push('no h1 with text in the HTML as served')
  if (page.words < MIN_WORDS) problems.push(`${page.words} words of visible text in ${page.where}, under ${MIN_WORDS}: the content comes only with JavaScript`)
  const filler = page.text.match(FILLER)?.[0]
  if (filler) problems.push(`the served text is filler ("${short(filler)}"), not the content`)
  return { page, problems }
}

/**
 * What JavaScript adds to the page: the words of the page a browser shows (its DOM once rendered) that the HTML as
 * served lacks. Both are read the same way, `<script>` contents left out, so a React Server Components payload or a
 * JSON blob never counts as text: only what the browser puts on the page does.
 */
export async function renderedProblem(servedHtml: string, renderedHtml: string) {
  const shown = wordSet(await textOf(renderedHtml, 'body', HIDDEN))
  if (shown.size < MIN_WORDS / 2) return undefined
  const served = wordSet(await textOf(servedHtml, 'body', HIDDEN))
  let inHtml = 0
  for (const word of shown) if (served.has(word)) inHtml++
  const share = inHtml / shown.size
  if (share >= SHOWN_SHARE) return undefined
  return `a browser shows ${shown.size} distinct words, ${Math.round(share * 100)} % of them in the HTML as served: JavaScript draws the content`
}

/** The page as the browser rendered it, after hydration and client-side rendering. */
export const probe = (page: Page) => page.content()

/** The share of the larger set's words two sets share. */
function overlap(a: Set<string>, b: Set<string>) {
  const larger = Math.max(a.size, b.size)
  if (larger === 0) return 1
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  return shared / larger
}

/**
 * Every crawled page's HTML as served, before any JavaScript runs, carries an h1 and its own main content (not filler,
 * not one shell repeated on every page), the visited pages' text in a browser is mostly in that HTML already (not drawn
 * by JavaScript), and crawlers get the page a browser gets.
 */
export default async function serverRendered(visits: Visit[], { asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const crawled = await crawl(asset.url, PAGES)
  const home = crawled[0]
  if (!home || home.status !== 200) return { state: 'error', evidence: `${asset.url} answered ${home?.status || `nothing (${home?.error})`}` }
  const pages = crawled.filter(page => page.status === 200 && page.html)
  const failures: string[] = []
  const texts: Set<string>[] = []
  for (const page of pages) {
    const { page: read, problems } = await pageProblems(page.html)
    for (const problem of problems) failures.push(`${pathOf(page.url)}: ${problem}`)
    texts.push(wordSet(read.text))
  }
  // one shell on every page: the same "main content" whatever the URL
  const [first, ...rest] = texts
  if (first?.size && rest.length >= 2 && rest.every(other => overlap(first, other) > SAME_TEXT))
    failures.push(`${texts.length} pages serve the same main text: the HTML is a shell, each page's own content comes with JavaScript`)
  // what the browser shows against what was served
  for (const visit of visits) {
    if (visit.status !== 200 || typeof visit.probe !== 'string') continue
    const known = pages.find(page => sameUrl(page.final, visit.final) || sameUrl(page.url, visit.url))
    const servedHtml =
      known?.html ??
      (await get(visit.final).then(
        response => response.text(),
        () => undefined,
      ))
    const problem = servedHtml === undefined ? undefined : await renderedProblem(servedHtml, visit.probe)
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
    evidence: `every page's HTML as served has an h1 and its own content, a browser shows what the HTML already says, and crawlers get what a browser gets (${pages.length} pages, ${visits.length} in a browser)`,
  }
}
