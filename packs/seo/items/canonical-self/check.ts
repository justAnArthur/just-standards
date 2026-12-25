import { type Context, crawl, get, hostOf, local, type Outcome, type Page, pathOf, sameUrl, select } from 'just-standards/sdk'
import { unlessUnread } from 'just-standards/sdk/links'
import { refusal } from 'just-standards/sdk/firewall'
import { htmlPages, PAGES, pool, some } from 'just-standards/sdk/seo'
import { visibleText } from 'just-standards/sdk/text'

/** Pages fetched again with a tracking parameter, to see whether the canonical drops it or echoes the request. */
const PROBED = 3
const PROBE = 'utm_source=standards-check'

async function canonicalsOf(html: string) {
  return (await select(html, 'link[rel="canonical"]')).map(link => link.attrs.href?.trim() ?? '')
}

/** A page's URL without its query: the clean URL a canonical may name for `?gclid=…`, `?variant=…`, `?ref=…`. */
const withoutQuery = (url: string) => {
  const clean = new URL(url)
  clean.search = ''
  return clean.href
}

/**
 * What is wrong with a page's canonical, or a note when it is only weaker than it could be. Wrong: two that differ (search
 * engines then ignore both), or one naming another page. Weaker: none (search engines pick one themselves: none is required),
 * or a relative one (supported, not recommended).
 */
async function judge(page: Page): Promise<{ problem?: string; note?: string; elsewhere?: string }> {
  const hrefs = [...new Set(await canonicalsOf(page.html))]
  if (hrefs.length === 0) return { note: 'no canonical' }
  if (hrefs.length > 1) return { problem: `${hrefs.length} canonicals that differ (${hrefs.slice(0, 2).join(', ')}): search engines ignore both` }
  const written = hrefs[0] as string
  const href = new URL(written, page.final).href
  if (!sameUrl(href, page.final) && !sameUrl(href, withoutQuery(page.final))) return { elsewhere: href }
  if (!/^https?:\/\//.test(written)) return { note: `a relative canonical ("${written}")` }
  return {}
}

/** The share of the smaller page's words the two pages share: a duplicate shares nearly all. */
const SAME_PAGE = 0.9
const wordsOf = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(word => word.length > 2),
  )

/**
 * Whether a page whose canonical names another URL is a copy of that page (a variant, an old URL kept alive), which the
 * canonical rightly folds into it, or another page, whose ranking the canonical hands away. Undefined when the other URL
 * can't be read.
 */
async function sameAs(page: Page, href: string, unread: string[]) {
  try {
    const response = await get(href)
    const turnedAway = refusal(response)
    if (turnedAway) {
      await response.body?.cancel()
      unread.push(`${pathOf(href)}: ${turnedAway}`)
      return 'unread' as const
    }
    if (response.status !== 200 || !/html/.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel()
      return undefined
    }
    const [mine, theirs] = [wordsOf(await visibleText(page.html)), wordsOf(await visibleText(await response.text()))]
    let shared = 0
    for (const word of mine) if (theirs.has(word)) shared++
    // of this page's own words: a thin page (a thank-you, a contact form) whose few words are the layout's isn't a copy
    return shared / Math.max(1, mine.size) >= SAME_PAGE
  } catch {
    return undefined
  }
}

/**
 * A canonical built from the request URL names every spelling of a page as its own: the duplicates it exists to fold
 * together. The page asked for with a tracking parameter must still name the clean URL.
 */
async function echoes(page: Page, unread: string[]) {
  const url = new URL(page.final)
  url.search = url.search ? `${url.search}&${PROBE}` : `?${PROBE}`
  try {
    const response = await get(url.href)
    const turnedAway = refusal(response)
    if (turnedAway) {
      await response.body?.cancel()
      unread.push(`${pathOf(url.href)}: ${turnedAway}`)
      return undefined
    }
    if (response.status !== 200 || !/html/.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel()
      return undefined
    }
    const [href] = await canonicalsOf(await response.text())
    if (href && new URL(href, url).search.includes(PROBE)) return `${pathOf(url.href)} names itself canonical: the canonical echoes the request URL`
  } catch {
    // a page that doesn't answer the variant has nothing to echo
  }
}

/**
 * The crawled pages to judge: the pages held to page standards, and the pages found by a link that those leave out for
 * naming another page as canonical, the very pages this item is about. A page asking for noindex stays out: its canonical
 * folds nothing into the index.
 */
async function canonicalPages(ctx: Context): Promise<Page[] | Outcome> {
  const kept = await htmlPages(ctx)
  if (!Array.isArray(kept)) return kept
  const all = await crawl(ctx.asset.url as string, PAGES)
  // by address: two reads of the crawl give their own page objects, unless they are in one run
  const taken = new Set(kept.map(page => page.url))
  const left: Page[] = []
  for (const page of all) {
    // a link that lands on another host (an SSO login) leaves the site; on a preview, production's URLs are the preview's
    if (taken.has(page.url) || !page.html || page.status !== 200 || hostOf(local(page.final)) !== hostOf(local(ctx.asset.url as string))) continue
    const robots = (await select(page.html, 'meta[name="robots" i]')).map(tag => tag.attrs.content ?? '').join(',')
    if (!/noindex|(^|,)\s*none\s*(,|$)/i.test(`${robots},${page.headers.get('x-robots-tag') ?? ''}`)) left.push(page)
  }
  return [...kept, ...left]
}

/**
 * Every crawled page that names a canonical names itself (or its URL without the query), once, and a page asked for with a
 * tracking parameter still names the clean URL. A page without a canonical is noted, not failed.
 */
export default async function canonicalSelf(ctx: Context): Promise<Outcome> {
  const pages = await canonicalPages(ctx)
  if (!Array.isArray(pages)) return pages
  const problems: string[] = []
  const notes = new Map<string, string[]>()
  const clean: Page[] = []
  const elsewhere: { page: Page; href: string }[] = []
  for (const page of pages) {
    const { problem, note, elsewhere: href } = await judge(page)
    if (href) elsewhere.push({ page, href })
    if (problem) problems.push(`${pathOf(page.url)}: ${problem}`)
    else if (note) notes.set(note.replace(/ \(.*$/, ''), [...(notes.get(note.replace(/ \(.*$/, '')) ?? []), pathOf(page.url)])
    if (!problem && !href && note !== 'no canonical') clean.push(page)
  }
  const unread: string[] = []
  const copies = await pool(elsewhere, 2, ({ page, href }) => sameAs(page, href, unread))
  elsewhere.forEach(({ page, href }, i) => {
    const copy = copies[i]
    if (copy === 'unread') return
    if (copy === true) notes.set('a copy naming its original', [...(notes.get('a copy naming its original') ?? []), pathOf(page.url)])
    else
      problems.push(`${pathOf(page.url)}: the canonical is ${href}, ${copy === false ? 'another page than this one' : "which doesn't answer 200 with a page"}`)
  })
  const probed = clean.slice(0, PROBED)
  for (const echo of await pool(probed, PROBED, page => echoes(page, unread))) if (echo) problems.push(echo)
  const sample = `${pages.length} pages, ${probed.length} asked for again with ?${PROBE}`
  const also = notes.size ? `; to improve: ${[...notes].map(([note, on]) => `${note} on ${some(on, 3, ', ')}`).join('; ')}` : ''
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${sample})${also}` }
  if (unread.length) return unlessUnread({ state: 'pass', evidence: sample }, unread, 'missing')
  if (!clean.length) return { state: 'pass', evidence: `no page names a canonical, so search engines pick one themselves (${sample})${also}` }
  return { state: 'pass', evidence: `every page that names a canonical names its own clean URL (${sample})${also}` }
}
