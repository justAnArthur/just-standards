import type { Page } from 'playwright-core'
import { type Context, crawl, get, type Outcome, pathOf, resolve, sameForUa, sameUrl, type Visit } from 'just-standards/sdk'
import type { DomDocument } from 'just-standards/sdk/dom'
import { challenged } from 'just-standards/sdk/firewall'
import { short, some } from 'just-standards/sdk/site'

declare const document: DomDocument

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

/**
 * The HTML with a `<body>` element: a browser infers one around a page that leaves the tag out (HTML allows it), and
 * HTMLRewriter doesn't, so such a page would read as empty.
 */
const bodied = (html: string) => (/<body[\s>]/i.test(html) ? html : `<body>${html.replace(/<head[\s>][\s\S]*?<\/head>/i, '')}</body>`)

/** The visible text inside the elements matching `selector`, with `drop` removed first. */
async function textOf(html: string, selector: string, drop: string) {
  const visible = await new HTMLRewriter()
    .on(drop, { element: element => void element.remove() })
    .transform(new Response(bodied(html)))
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
export async function renderedProblem(servedHtml: string, rendered: Rendered) {
  const heading = (await textOf(rendered.html, 'h1', HIDDEN)).trim()
  if (heading && !(await textOf(servedHtml, 'h1', HIDDEN)).trim())
    return `a browser shows the h1 "${short(heading)}", which the HTML as served lacks: JavaScript draws the heading`
  // what the browser shows: its innerText, so a hidden consent panel or menu in the DOM doesn't count
  const shown = wordSet(rendered.text)
  if (shown.size < MIN_WORDS / 2) return undefined
  const served = wordSet(await textOf(servedHtml, 'body', HIDDEN))
  let inHtml = 0
  for (const word of shown) if (served.has(word)) inHtml++
  const share = inHtml / shown.size
  if (share >= SHOWN_SHARE) return undefined
  return `a browser shows ${shown.size} distinct words, ${Math.round(share * 100)} % of them in the HTML as served: JavaScript draws the content`
}

/** For tests: a rendered page as the probe reads it, its shown text taken from its HTML. */
export const renderedOf = async (html: string): Promise<Rendered> => ({ html, text: await textOf(html, 'body', HIDDEN) })

export interface Rendered {
  /** the visited page as the browser rendered it, after hydration and client-side rendering */
  html: string
  /** the text the browser shows (`document.body.innerText`): what CSS hides is left out */
  text: string
  /** on the home page's visit: the crawled pages that serve under MIN_WORDS words, as the browser renders them */
  short?: { url: string; html: string; text: string }[]
}

const shownText = () => document.body.innerText

/**
 * The page as the browser rendered it. On the home page's visit, also the crawled pages that serve too few words: a
 * short page (a tracking form, a thank-you page) is short for a browser too, and only rendering it tells it from a shell.
 */
export async function probe(page: Page, visit: Visit, { asset }: Context): Promise<Rendered> {
  const html = await page.content()
  const text = await page.evaluate(shownText)
  if (!asset.url || !sameUrl(visit.url, resolve('/', asset.url))) return { html, text }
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
      shortPages.push({ url: crawled.final, html: await tab.content(), text: await tab.evaluate(shownText) })
    } catch {
      // not rendered: the page is judged by its served HTML alone
    } finally {
      await tab.close().catch(() => {})
    }
  }
  return { html, text, short: shortPages }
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
 * not one shell repeated on every page), and the visited pages' text in a browser is mostly in that HTML already (not
 * drawn by JavaScript). What Googlebot and GPTBot get on the home page is compared and reported.
 */
export default async function serverRendered(visits: Visit[], { asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const crawled = await crawl(asset.url, PAGES)
  const home = crawled[0]
  if (!home || home.status !== 200) return { state: 'error', evidence: `${asset.url} answered ${home?.status || `nothing (${home?.error})`}` }
  const pages = crawled.filter(page => page.status === 200 && page.sent)
  const probes = visits.flatMap(visit => (visit.status === 200 && visit.probe ? [{ visit, rendered: visit.probe as Rendered }] : []))
  const renderedFor = (page: { url: string; final: string }) =>
    probes.find(({ visit }) => sameUrl(page.final, visit.final) || sameUrl(page.url, visit.url))?.rendered ??
    probes.flatMap(({ rendered }) => rendered.short ?? []).find(other => sameUrl(other.url, page.final))
  const failures: string[] = []
  const unrendered: string[] = []
  const texts: Set<string>[] = []
  for (const page of pages) {
    const { page: read, problems } = await pageProblems(page.sent)
    // a page short in the HTML and short in a browser too is a short page, not one JavaScript draws
    const rendered = read.words < MIN_WORDS ? renderedFor(page) : undefined
    for (const problem of problems) {
      if (problem !== shortProblem(read)) failures.push(`${pathOf(page.url)}: ${problem}`)
      // short as served: a fail only when what the browser shows is mostly missing from the HTML (a short page with a
      // header, a menu and a footer shows more words, all of them served); a page the visit had no time to render isn't judged
      else if (rendered === undefined) unrendered.push(pathOf(page.url))
      else if (words(rendered.text) >= MIN_WORDS) {
        const drawn = await renderedProblem(page.sent, rendered)
        if (drawn) failures.push(`${pathOf(page.url)}: ${problem}; ${drawn}`)
      }
    }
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
      (await get(visit.final, { cache: 'no-store' }).then(
        response => response.text(),
        () => undefined,
      ))
    const problem = servedHtml === undefined ? undefined : await renderedProblem(servedHtml, rendered)
    if (problem) failures.unshift(`${pathOf(visit.final)}: ${problem}`)
  }
  if (failures.length) return { state: 'fail', evidence: `${some(failures)} (${pages.length} pages)` }
  // what crawlers get, asked for with their user agents from the checker's address: a firewall may refuse an impersonator,
  // and a page may vary by request, so a difference is reported, not failed (ai-crawlers and seo/indexable judge access)
  const note = [await crawlersNote(home.final)].filter(Boolean).join('; ')
  // a short page the visit had no time to render may be a shell: a person opens it
  if (unrendered.length)
    return {
      state: 'manual',
      evidence: `every page read has its own content in the HTML as served (${pages.length} pages, ${visits.length} in a browser); not rendered in the time a visit has, short as served: ${some(unrendered, 3, ', ')}: open them in a browser to see whether JavaScript draws them${note ? `; to improve: ${note}` : ''}`,
    }
  return {
    state: 'pass',
    evidence: `every page's HTML as served has its own content, and a browser shows what the HTML already says (${pages.length} pages, ${visits.length} in a browser)${note ? `; to improve: ${note}` : ''}`,
  }
}

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'

/** A difference in what Googlebot and GPTBot get on the home page, or why it can't be told. */
async function crawlersNote(url: string) {
  try {
    const response = await get(url, { headers: { 'user-agent': GOOGLEBOT }, cache: 'no-store' })
    await response.body?.cancel()
    if (response.status !== 200 || challenged(response))
      return `the home page answers ${response.status} to Googlebot's user agent from the checker's address, so what crawlers get wasn't compared`
    return await sameForUa(['googlebot', 'gptbot'], url)
  } catch (error) {
    return `what crawlers get wasn't compared (${(error as Error).message})`
  }
}
