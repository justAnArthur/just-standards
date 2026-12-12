import { type Context, get, type Outcome, type Page, pathOf, sameUrl, select } from 'just-standards/sdk'
import { htmlPages, pool, some } from 'just-standards/sdk/seo'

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
async function judge(page: Page): Promise<{ problem?: string; note?: string }> {
  const hrefs = [...new Set(await canonicalsOf(page.html))]
  if (hrefs.length === 0) return { note: 'no canonical' }
  if (hrefs.length > 1) return { problem: `${hrefs.length} canonicals that differ (${hrefs.slice(0, 2).join(', ')}): search engines ignore both` }
  const written = hrefs[0] as string
  const href = new URL(written, page.final).href
  if (!sameUrl(href, page.final) && !sameUrl(href, withoutQuery(page.final))) return { problem: `the canonical is ${href}, not the page itself` }
  if (!/^https?:\/\//.test(written)) return { note: `a relative canonical ("${written}")` }
  return {}
}

/**
 * A canonical built from the request URL names every spelling of a page as its own: the duplicates it exists to fold
 * together. The page asked for with a tracking parameter must still name the clean URL.
 */
async function echoes(page: Page) {
  const url = new URL(page.final)
  url.search = url.search ? `${url.search}&${PROBE}` : `?${PROBE}`
  try {
    const response = await get(url.href)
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
 * Every crawled page that names a canonical names itself (or its URL without the query), once, and a page asked for with a
 * tracking parameter still names the clean URL. A page without a canonical is noted, not failed.
 */
export default async function canonicalSelf(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const problems: string[] = []
  const notes = new Map<string, string[]>()
  const clean: Page[] = []
  for (const page of pages) {
    const { problem, note } = await judge(page)
    if (problem) problems.push(`${pathOf(page.url)}: ${problem}`)
    else if (note) notes.set(note.replace(/ \(.*$/, ''), [...(notes.get(note.replace(/ \(.*$/, '')) ?? []), pathOf(page.url)])
    if (!problem && note !== 'no canonical') clean.push(page)
  }
  const probed = clean.slice(0, PROBED)
  for (const echo of await pool(probed, PROBED, echoes)) if (echo) problems.push(echo)
  const sample = `${pages.length} pages, ${probed.length} asked for again with ?${PROBE}`
  const also = notes.size ? `; to improve: ${[...notes].map(([note, on]) => `${note} on ${some(on, 3, ', ')}`).join('; ')}` : ''
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${sample})${also}` }
  if (!clean.length) return { state: 'pass', evidence: `no page names a canonical, so search engines pick one themselves (${sample})${also}` }
  return { state: 'pass', evidence: `every page that names a canonical names its own clean URL (${sample})${also}` }
}
