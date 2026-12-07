import { type Context, crawl, type Outcome, pathOf, sameForUa } from 'just-standards/sdk'
import { short, some } from 'just-standards/sdk/site'

/** Words of visible text the main content needs as served: a short landing page has a few hundred, an empty app shell a handful. */
export const MIN_WORDS = 120
/** Pages of the crawl read: the home page and a sample of the sitemap and of the links. */
const PAGES = 8
/** Script-carried text this many times the served text, mostly not in it: the content is drawn by JavaScript. */
const SCRIPT_FACTOR = 2
/** Under this share of the script-carried words in the served text, the served text isn't the content. */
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

/**
 * The human text a page carries in its inline scripts (JSON props, a store's initial state, a React Server Components
 * payload): string values of four words or more. JSON-LD is left out: it describes the page, it doesn't draw it.
 */
export async function scriptText(html: string) {
  const parts: string[] = []
  let open = false
  let current = ''
  await new HTMLRewriter()
    .on('script:not([src])', {
      element(element) {
        open = !/ld\+json/i.test(element.getAttribute('type') ?? '')
        current = ''
      },
      text(chunk) {
        if (!open) return
        current += chunk.text
        if (!chunk.lastInTextNode) return
        open = false
        for (const match of current.matchAll(/"((?:[^"\\]|\\.){20,})"/g)) {
          let value = match[1] as string
          try {
            value = JSON.parse(`"${value}"`) as string
          } catch {
            // not a JSON string: taken as written
          }
          if (/<[a-z]/i.test(value) || /^[\w./:-]+$/.test(value)) continue
          if (value.split(/\s+/).filter(word => /\p{L}{2,}/u.test(word)).length >= 4) parts.push(value)
        }
      },
    })
    .transform(new Response(html))
    .text()
  return parts.join(' ')
}

/** What a crawler that runs no JavaScript loses on a page: no h1, too few words, filler, or text only its scripts draw. */
export async function pageProblems(html: string) {
  const page = await served(html)
  const problems: string[] = []
  if (!page.h1) problems.push('no h1 with text in the HTML as served')
  if (page.words < MIN_WORDS) problems.push(`${page.words} words of visible text in ${page.where}, under ${MIN_WORDS}: the content comes only with JavaScript`)
  const filler = page.text.match(FILLER)?.[0]
  if (filler) problems.push(`the served text is filler ("${short(filler)}"), not the content`)
  const carried = wordSet(await scriptText(html))
  const visible = wordSet(await textOf(html, 'body', HIDDEN))
  if (carried.size >= MIN_WORDS / 2 && carried.size > SCRIPT_FACTOR * visible.size) {
    let shown = 0
    for (const word of carried) if (visible.has(word)) shown++
    const share = shown / carried.size
    if (share < SHOWN_SHARE)
      problems.push(`its scripts carry ${carried.size} distinct words of text, ${Math.round(share * 100)} % of them in the HTML: JavaScript draws the content`)
  }
  return { page, problems }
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
 * Every crawled page's HTML as served, before any JavaScript runs, carries an h1 and its own main content (not filler,
 * not one shell repeated on every page, not text its scripts draw later), and crawlers get the page a browser gets.
 */
export default async function serverRendered({ asset }: Context): Promise<Outcome> {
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
  if (failures.length) return { state: 'fail', evidence: `${some(failures)} (${pages.length} pages)` }
  try {
    const difference = await sameForUa(['googlebot', 'gptbot'], home.final)
    if (difference) return { state: 'fail', evidence: difference }
  } catch (error) {
    return { state: 'error', evidence: (error as Error).message }
  }
  return { state: 'pass', evidence: `every page's HTML as served has an h1 and its own content, and crawlers get what a browser gets (${pages.length} pages)` }
}
