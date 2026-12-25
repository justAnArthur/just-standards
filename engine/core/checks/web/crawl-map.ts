import { refused } from '../expect.ts'
import { ADDRESS_MAX, type Crawl, type Outcome, TITLE_MAX } from '../../workspace/index.ts'
import { CRAWL_PAGES, crawled, keyOf, type Page, pageLinks } from './crawl.ts'
import { select } from './html.ts'

/** An address as a result carries it: without fragment, name and password, and cut to one length everywhere. */
export function addressOf(url: string) {
  const parsed = new URL(url)
  parsed.hash = ''
  parsed.username = ''
  parsed.password = ''
  return parsed.href.slice(0, ADDRESS_MAX)
}

/** A site's words as a result carries them: on one line, without control characters or half characters (Postgres refuses both), at most `max` long. */
export const wordsOf = (text: string, max: number) =>
  text
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    // cut in the middle of a character
    .replace(/[\uD800-\uDBFF]$/, '')
    // with `u` it matches a half alone
    .replace(/\p{Cs}/gu, '\uFFFD')

/** One key for a page by any spelling of its address, as `keyOf`, but with its query: `/?page_id=2` is another page than `/`. */
const exactKeyOf = (url: string) => `${keyOf(url)}${new URL(url).search}`

/** A page of the map: the first of the crawl's that is this one, and all of them. */
interface Place {
  url: string
  page: Page
  all: Page[]
}

/**
 * The crawl's pages, each once: one that ended where an earlier one did, with the same answer, is that page (a home page that leads to `/en`,
 * which the sitemap lists too), and so is one whose address is the same once cut. `/a/` that is missing and `/a` that isn't are two.
 */
function placesOf(pages: Page[]) {
  const places: Place[] = []
  const byUrl = new Map<string, Place>()
  const byEnd = new Map<string, Place>()
  for (const page of pages) {
    const url = addressOf(page.url)
    const end = `${page.status} ${exactKeyOf(page.final)}`
    const place = byUrl.get(url) ?? byEnd.get(end) ?? { url, page, all: [] }
    if (!place.all.length) places.push(place)
    place.all.push(page)
    byUrl.set(url, place)
    if (!byEnd.has(end)) byEnd.set(end, place)
  }
  return places
}

/** What finds a place by an address on a page: as written, then by another spelling, then without the query, as the crawl asked for it. */
function finderOf(places: Place[]) {
  const at = new Map<string, Place>()
  const all = places.flatMap(place => place.all.map(page => ({ place, page })))
  const keys = [(page: Page) => new URL(page.url).href, (page: Page) => exactKeyOf(page.url), (page: Page) => exactKeyOf(page.final)]
  for (const keyFor of keys) for (const { place, page } of all) if (!at.has(keyFor(page))) at.set(keyFor(page), place)
  return (url: string) => at.get(url) ?? at.get(exactKeyOf(url)) ?? at.get(keyOf(url))
}

/**
 * Of each page, the one that links to it: the fewest clicks from the home page, and of several the one that names it first. That doesn't
 * depend on what the crawl happened to read first. Pages that only link to one another hang on the first of them, which hangs on none.
 */
async function linkedFrom(places: Place[], base: string) {
  const find = finderOf(places)
  const links = new Map<Place, Place[]>()
  for (const place of places) {
    const named = await Promise.all(place.all.map(page => pageLinks(page, base, { query: true })))
    const to = new Set(named.flat().flatMap(url => find(url) ?? []))
    to.delete(place)
    links.set(place, [...to])
  }

  const from = new Map<Place, Place>()
  const reached = new Set<Place>()
  const walk = (root: Place) => {
    reached.add(root)
    // grows while it is walked: nearer pages come first
    const queue = [root]
    for (const place of queue)
      for (const to of links.get(place)!) {
        if (reached.has(to)) continue
        reached.add(to)
        from.set(to, place)
        queue.push(to)
      }
  }
  const linked = new Set([...links.values()].flat())
  for (const root of [...places.slice(0, 1), ...places.filter(place => !linked.has(place)), ...places]) if (!reached.has(root)) walk(root)
  return from
}

/** The page's own title, as seo/titles reads it: not an icon's. None of a firewall's page. */
async function titleOf(page: Page) {
  if (!page.html || refused(page.status, page.headers)) return undefined
  const [title] = await select(page.html, 'head > title, html > title')
  return title && wordsOf(title.text, TITLE_MAX)
}

/** The map, and for the address of each page the crawl read, the `url` the map has it under. */
export interface CrawlMap {
  crawl: Crawl
  urlOf: [address: string, url: string][]
}

/** The pages this run's shared crawl of `base` read, as the v1 result has them; undefined when none was asked for, or none ended. Asks the site nothing. */
export async function crawlMap(base: string): Promise<CrawlMap | undefined> {
  const pages = crawled(base)
  if (!pages) return undefined
  const places = placesOf(pages)
  const from = await linkedFrom(places, base)
  const crawl = {
    limit: CRAWL_PAGES,
    pages: await Promise.all(
      places.map(async place => {
        const { url, page } = place
        const final = addressOf(page.final)
        const parent = from.get(place)
        const title = await titleOf(page)
        return {
          url,
          ...(final === url ? {} : { final }),
          status: page.status,
          via: page.via ?? 'link',
          ...(parent ? { from: parent.url } : {}),
          ...(title ? { title } : {}),
        }
      }),
    ),
  }
  return { crawl, urlOf: places.flatMap(({ url, all }) => all.map((page): [string, string] => [addressOf(page.url), url])) }
}

/** An outcome's `pages` and `links` with each page under the `url` the map has for it, once. */
export function placedOn<R extends Pick<Outcome, 'pages' | 'pages_total' | 'links'>>(result: R, urls: ReadonlyMap<string, string>): R {
  const { pages, pages_total: total, links } = result
  const urlOf = (address: string) => urls.get(address) ?? address
  if (!pages && !links) return result
  const { pages_total: _, ...rest } = result
  const placed = { ...rest } as R
  if (pages) {
    placed.pages = [...new Set(pages.map(urlOf))]
    // what was twice in the list was twice in the number too
    const all = (total ?? pages.length) - (pages.length - placed.pages.length)
    if (all > placed.pages.length) placed.pages_total = all
  }
  if (links)
    placed.links = links.map(link => {
      const on = link.pages.map(page => ({ ...page, url: urlOf(page.url) }))
      const once = on.filter((page, n) => on.findIndex(other => other.url === page.url) === n)
      return { ...link, pages: once, pages_total: link.pages_total - (on.length - once.length) }
    })
  return placed
}
