import { type Context, get, hostOf, type Outcome, pathOf, resolve, sitemapLocs, sitemapText, sitemapUrls } from 'just-standards/sdk'
import { some } from 'just-standards/sdk/site'
import { allowed, parseRobots, ruleFor, rulesFor, SEARCH_CRAWLERS } from '../../robots.ts'

/** An HTML page where a text file belongs: a catch-all route answering every path. */
const HTML = /<(!doctype|html|head|body)\b/i

async function fetchText(url: string) {
  try {
    const response = await get(url)
    return { status: response.status, type: response.headers.get('content-type') ?? '', body: await response.text() }
  } catch (error) {
    return { status: 0, type: '', body: '', error: (error as Error).message }
  }
}

/**
 * Why a sitemap named in robots.txt isn't one, or undefined when it answers 200 with a urlset or an index listing URLs,
 * or with a text sitemap of one URL per line; gzipped (`sitemap.xml.gz`) or not.
 */
async function sitemapProblem(url: string) {
  if (!/^https?:\/\//i.test(url)) return `Sitemap: ${url} is not an absolute URL`
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return `the sitemap ${url} answered nothing (${(error as Error).message})`
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    return `the sitemap ${url} answered ${response.status}`
  }
  const body = await sitemapText(response)
  const xml = /<(urlset|sitemapindex)\b/.test(body)
  if (!xml && /^\s*</.test(body)) return `the sitemap ${url} is ${HTML.test(body) ? 'an HTML page' : 'not a sitemap'}: no <urlset> or <sitemapindex>`
  if (sitemapLocs(body).length === 0) return xml ? `the sitemap ${url} lists no URLs` : `the sitemap ${url} is not a sitemap: no <urlset>, nor one URL per line`
}

const who = (token: string) => (token === '*' ? 'every crawler (User-agent: *)' : token)

export default async function robots({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const url = resolve('/robots.txt', asset.url)
  const file = await fetchText(url)
  if (file.status === 0) return { state: 'error', evidence: `${url} did not respond (${file.error})` }
  if (file.status >= 500) return { state: 'error', evidence: `${url} answered ${file.status}` }
  if (file.status !== 200) return { state: 'fail', evidence: `${url} answered ${file.status}` }
  if (HTML.test(file.body.slice(0, 512))) return { state: 'fail', evidence: `${url} is an HTML page (${file.type || 'untyped'}), not a robots.txt` }

  const parsed = parseRobots(file.body)
  const problems: string[] = []

  // the home page, for every search crawler, under the group that applies to it
  const home = new URL(asset.url).pathname || '/'
  for (const token of SEARCH_CRAWLERS) {
    const rules = rulesFor(parsed, token)
    if (!allowed(rules, home)) problems.push(`${who(token)} may not crawl ${home} (Disallow: ${ruleFor(rules, home)?.path})`)
  }

  if (parsed.sitemaps.length === 0) problems.push('no Sitemap: line')
  for (const sitemap of parsed.sitemaps) {
    const problem = await sitemapProblem(sitemap)
    if (problem) problems.push(problem)
  }

  // pages the sitemap asks crawlers to index, which robots.txt forbids them to fetch
  const listed = ((await sitemapUrls(asset.url)) ?? []).filter(page => {
    try {
      return hostOf(page) === hostOf(asset.url as string)
    } catch {
      return false
    }
  })
  for (const token of SEARCH_CRAWLERS) {
    const rules = rulesFor(parsed, token)
    const blocked = listed.filter(page => {
      const { pathname, search } = new URL(page)
      return !allowed(rules, `${pathname}${search}`)
    })
    if (blocked.length) problems.push(`${blocked.length} sitemap URLs are disallowed for ${who(token)}: ${some(blocked.map(pathOf), 3, ', ')}`)
  }

  if (problems.length) return { state: 'fail', evidence: `${url}: ${some(problems)}` }
  const named = parsed.sitemaps.length === 1 ? 'its sitemap' : `${parsed.sitemaps.length} sitemaps`
  return { state: 'pass', evidence: `${url} lets search crawlers in and names ${named}, which answer and list ${listed.length} URLs, none disallowed` }
}
