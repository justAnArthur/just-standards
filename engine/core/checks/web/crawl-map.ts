import { refused } from '../expect.ts'
import { ADDRESS_MAX, type Crawl, TITLE_MAX } from '../../workspace/index.ts'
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

/** A page of the map, with every page of the crawl that is the same one. */
interface Place {
  url: string
  page: Page
}

/**
 * The crawl's pages, each once: one that ended where an earlier one did is that page (a home page that leads to `/en`, which the sitemap lists
 * too), and so is one whose address is the same once cut. `at` finds a page by any address it has, the first one's before all others'.
 */
function placesOf(pages: Page[]) {
  const places: Place[] = []
  const at = new Map<string, Place>()
  const byUrl = new Map<string, Place>()
  for (const page of pages) {
    const url = addressOf(page.url)
    const same = byUrl.get(url) ?? at.get(exactKeyOf(page.final))
    const place = same ?? { url, page }
    if (!same) {
      places.push(place)
      byUrl.set(url, place)
    }
    for (const key of [exactKeyOf(page.url), exactKeyOf(page.final)]) if (!at.has(key)) at.set(key, place)
  }
  return { places, at }
}

/**
 * Of each page, the one that links to it: the fewest clicks from the home page, and of several the one that names it first. That doesn't
 * depend on what the crawl happened to read first. Pages that only link to one another hang on the first of them, which hangs on none.
 */
async function linkedFrom({ places, at }: ReturnType<typeof placesOf>, base: string) {
  // the crawl asks for a link without its query, unless the sitemap lists it with one: a link means the page with its query first
  const leadsTo = (url: string) => at.get(exactKeyOf(url)) ?? at.get(keyOf(url))
  const links = new Map<Place, Place[]>()
  for (const place of places) {
    const to = new Set((await pageLinks(place.page, base, { query: true })).flatMap(url => leadsTo(url) ?? []))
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

/** The pages this run's shared crawl of `base` read, as the v1 result has them; undefined when none was asked for, or none ended. Asks the site nothing. */
export async function crawlMap(base: string): Promise<Crawl | undefined> {
  const pages = crawled(base)
  if (!pages) return undefined
  const found = placesOf(pages)
  const from = await linkedFrom(found, base)
  return {
    limit: CRAWL_PAGES,
    pages: await Promise.all(
      found.places.map(async place => {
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
}
