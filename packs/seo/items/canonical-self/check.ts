import { type Context, get, type Outcome, type Page, pathOf, sameUrl, select } from 'just-standards/sdk'
import { htmlPages, pool, some } from 'just-standards/sdk/seo'

/** Pages fetched again with a tracking parameter, to see whether the canonical drops it or echoes the request. */
const PROBED = 3
const PROBE = 'utm_source=standards-check'

async function canonicalsOf(html: string) {
  return (await select(html, 'link[rel="canonical"]')).map(link => link.attrs.href?.trim() ?? '')
}

/** What is wrong with a page's canonical: none, two, relative, or another page. */
async function problemOf(page: Page) {
  const hrefs = await canonicalsOf(page.html)
  if (hrefs.length === 0) return 'no canonical'
  // two canonicals and search engines ignore both
  if (hrefs.length > 1) return `${hrefs.length} canonicals`
  const href = hrefs[0] as string
  if (!/^https?:\/\//.test(href)) return `the canonical "${href}" is not an absolute URL`
  if (!sameUrl(href, page.final)) return `the canonical is ${href}, not the page itself`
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

export default async function canonicalSelf(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const problems: string[] = []
  const clean: Page[] = []
  for (const page of pages) {
    const problem = await problemOf(page)
    if (problem) problems.push(`${pathOf(page.url)}: ${problem}`)
    else clean.push(page)
  }
  const probed = clean.slice(0, PROBED)
  for (const echo of await pool(probed, PROBED, echoes)) if (echo) problems.push(echo)
  const sample = `${pages.length} pages, ${probed.length} asked for again with ?${PROBE}`
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${sample})` }
  return { state: 'pass', evidence: `every page names its own clean URL as canonical (${sample})` }
}
