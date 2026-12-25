import { type Context, get, type Outcome, type Page, pathOf, sameUrl, select } from 'just-standards/sdk'
import { unlessUnread } from 'just-standards/sdk/links'
import { refusal, challenged } from 'just-standards/sdk/firewall'
import { sniff } from 'just-standards/sdk/image'
import { htmlPages, some } from 'just-standards/sdk/seo'
import { visibleText } from 'just-standards/sdk/text'

/** Pages read: the home page and the first crawled pages after it. */
const PAGES = 4
/** Of the Markdown's words, the share the page itself shows: under it, the Markdown says something else than the page. */
const SAID_ON_PAGE = 0.6
/** The Markdown carries at least this share of the page's own words, or MIN_WORDS of them: less is a stub, not the page. */
const SHARE_OF_PAGE = 0.3
const MIN_WORDS = 50

const wordsOf = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(word => word.length > 2),
  )

/** Markdown as it reads: links and images as their text, HTML tags and code fences' markers dropped. */
const markdownText = (markdown: string) =>
  markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^```.*$/gm, ' ')

/**
 * Fewer words than this inside `<main>` are a short loading message or a lone heading, too few to hold a share of: the
 * whole page is the measure. A page with one sentence of its own has more.
 */
const MIN_OWN = 8
/** Marks where `<main>` starts and ends in the page's text. */
const [MAIN, END] = ['zzstandardsmainzz', 'zzstandardsendzz']

/**
 * The words a Markdown version has to carry: those inside the page's `<main>` without its navigation, since the menu,
 * header and footer around it are left out of Markdown on purpose. The whole page's where it has no `<main>`, or one with
 * next to nothing in it (an app its scripts draw). Text a page puts beside its `<main>` isn't counted: it can't be told
 * from a cookie notice or other furniture.
 */
async function ownWords(html: string, onPage: Set<string>) {
  let depth = 0
  const marked = new HTMLRewriter()
    .on('nav, [role="navigation" i]', { element: element => void element.remove() })
    .on('main, [role="main" i]', {
      element(element) {
        // `<img role="main">` has no end tag and no text
        if (element.selfClosing || !element.canHaveContent) return
        // a layout and its page may each add a <main>: the outermost holds them all
        if (depth++ === 0) {
          element.prepend(` ${MAIN} `)
          element.append(` ${END} `)
        }
        element.onEndTag(() => void depth--)
      },
    })
    .transform(html)
  const parts = (await visibleText(marked)).split(MAIN).slice(1)
  const own = wordsOf(parts.map(part => part.split(END)[0]).join(' '))
  return own.size < MIN_OWN ? onPage : own
}

type Twin = { url: string; via: 'negotiated' | 'advertised' | '.md'; response: Response }

/** Where a page says its Markdown version is: `<link rel="alternate" type="text/markdown">` or the same in a `Link` header. */
async function advertised(page: Page) {
  const tag = (await select(page.html, 'link[rel~="alternate" i][type^="text/markdown" i]'))[0]?.attrs.href
  const header = page.headers.get('link')?.match(/<([^>]+)>[^,]*rel="?[^",]*alternate[^",]*"?[^,]*type="?text\/markdown/i)?.[1]
  const href = tag ?? header
  return href ? new URL(href, page.final).href : undefined
}

/** llmstxt.org's convention: the page's URL with `.md` appended, `index.md` for a URL ending in `/`. */
const dotMd = (url: string) => {
  const twin = new URL(url)
  twin.search = ''
  twin.pathname = twin.pathname.endsWith('/') ? `${twin.pathname}index.md` : `${twin.pathname}.md`
  return twin.href
}

/**
 * The page's Markdown version and how it was found, or undefined when it has none: asked for with `Accept: text/markdown`,
 * advertised with `rel="alternate" type="text/markdown"`, or at `<url>.md`.
 */
async function twinOf(page: Page): Promise<Twin | { problem: string } | { unread: string } | undefined> {
  const asked = await get(page.final, { headers: { accept: 'text/markdown' } }).catch(() => undefined)
  if (asked?.status === 200 && /text\/markdown/i.test(asked.headers.get('content-type') ?? '')) {
    // the same URL answers HTML or Markdown by the Accept header: a cache that doesn't vary on it serves the wrong one
    const vary = (asked.headers.get('vary') ?? '').split(',').map(field => field.trim().toLowerCase())
    if (!vary.includes('accept') && !vary.includes('*'))
      return { problem: `${pathOf(page.final)} answers Markdown to Accept: text/markdown without Vary: Accept, so a cache may serve it to browsers` }
    return { url: page.final, via: 'negotiated', response: asked }
  }
  await asked?.body?.cancel()
  const shut = asked && refusal(asked)
  if (shut) return { unread: `${pathOf(page.final)}: ${shut}` }
  const href = await advertised(page)
  if (href) {
    const response = await get(href).catch(() => undefined)
    const turnedAway = response && refusal(response)
    if (turnedAway) {
      await response.body?.cancel()
      return { unread: `${pathOf(href)}: ${turnedAway}` }
    }
    if (!response || response.status !== 200) return { problem: `${pathOf(page.final)} advertises ${href}, which answers ${response?.status ?? 'nothing'}` }
    return { url: href, via: 'advertised', response }
  }
  const md = dotMd(page.final)
  const response = await get(md, { redirect: 'manual' }).catch(() => undefined)
  // a catch-all route answering its HTML page at any path has no .md version: nothing advertised it
  if (response?.status === 200 && !/html/i.test(response.headers.get('content-type') ?? '')) return { url: md, via: '.md', response }
  await response?.body?.cancel()
  const turnedAway = response && refusal(response)
  if (!turnedAway) return undefined
  const plain = (response.status === 401 || response.status === 403) && !challenged(response)
  return { unread: plain ? `${pathOf(md)} answers ${response.status} to an address that may not exist; 404 would be right` : `${pathOf(md)}: ${turnedAway}` }
}

/** What is wrong with a page's Markdown version: it is HTML, or says something else than the page, or is a stub. */
async function twinProblem(page: Page, twin: Twin) {
  const bytes = new Uint8Array(await twin.response.arrayBuffer())
  const text = new TextDecoder().decode(bytes)
  const shown = `${pathOf(page.final)}'s Markdown (${twin.via}${twin.via === 'negotiated' ? '' : `, ${pathOf(twin.url)}`})`
  if (sniff(bytes) !== 'text' || /^\s*<(!doctype|html|head|body)\b/i.test(text)) return `${shown} is HTML, not Markdown`
  const markdown = wordsOf(markdownText(text))
  const onPage = wordsOf(await visibleText(page.html))
  let said = 0
  for (const word of markdown) if (onPage.has(word)) said++
  const own = await ownWords(page.html, onPage)
  const carried = [...own].filter(word => markdown.has(word)).length
  if (carried < Math.max(1, Math.min(MIN_WORDS, own.size * SHARE_OF_PAGE)))
    return `${shown} carries ${carried} of the page's ${own.size} distinct words: a stub, not the page`
  if (said / markdown.size < SAID_ON_PAGE) return `${shown} says something else: ${Math.round((said / markdown.size) * 100)} % of its words are on the page`
}

/**
 * The home page (and the first crawled pages) have a Markdown version an agent can read in place of the HTML: by content
 * negotiation (with `Vary: Accept`), a `rel="alternate" type="text/markdown"` link, or `<url>.md`; it is Markdown, and it
 * says what the page says.
 */
export default async function markdown(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const sample = pages.slice(0, PAGES)
  const problems: string[] = []
  const found: string[] = []
  const unread: string[] = []
  let home: boolean | undefined
  for (const page of sample) {
    const twin = await twinOf(page)
    const isHome = sameUrl(page.final, sample[0]?.final ?? '')
    if (!twin) {
      if (isHome) home = false
      continue
    }
    if ('unread' in twin) {
      unread.push(twin.unread)
      continue
    }
    if ('problem' in twin) {
      problems.push(twin.problem)
      continue
    }
    const problem = await twinProblem(page, twin)
    if (problem) problems.push(problem)
    else found.push(`${pathOf(page.final)} (${twin.via})`)
    if (isHome) home = !problem
  }
  if (home === false && !problems.length)
    problems.unshift(
      `${pathOf(sample[0]?.final ?? '/')} has no Markdown version: not by Accept: text/markdown, a rel="alternate" link, nor ${pathOf(dotMd(sample[0]?.final ?? '/'))}`,
    )
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${sample.length} pages read)` }
  if (unread.length) return unlessUnread({ state: 'pass', evidence: `${sample.length} pages read` }, unread, 'missing')
  return { state: 'pass', evidence: `Markdown versions that say what their page says: ${some(found, 4, ', ')} (${sample.length} pages read)` }
}
