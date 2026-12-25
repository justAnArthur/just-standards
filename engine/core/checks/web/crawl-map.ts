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

/** A site's words as a result carries them: on one line, without control characters (Postgres refuses a NUL), at most `max` long. */
export const wordsOf = (text: string, max: number) =>
  text
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    // never half of a character
    .replace(/[\uD800-\uDBFF]$/, '')

/**
 * Of each page, the one that links to it: the fewest clicks from the home page, and of several the one that names it first. That doesn't
 * depend on what the crawl happened to read first. Pages that only link to one another hang on the first of them, which hangs on none.
 */
async function linkedFrom(pages: Page[], base: string) {
  const at = new Map<string, Page>()
  // an address that was asked for wins over one that another page ended at
  for (const page of pages) at.set(keyOf(page.final), page)
  for (const page of pages) at.set(keyOf(page.url), page)
  const links = new Map<Page, Page[]>()
  for (const page of pages)
    links.set(
      page,
      [...new Set((await pageLinks(page, base)).flatMap(url => at.get(keyOf(url)) ?? []))].filter(to => to !== page),
    )

  const from = new Map<Page, Page>()
  const reached = new Set<Page>()
  const walk = (root: Page) => {
    reached.add(root)
    // grows while it is walked: nearer pages come first
    const queue = [root]
    for (const page of queue)
      for (const to of links.get(page)!) {
        if (reached.has(to)) continue
        reached.add(to)
        from.set(to, page)
        queue.push(to)
      }
  }
  const linked = new Set([...links.values()].flat())
  for (const root of [...pages.slice(0, 1), ...pages.filter(page => !linked.has(page)), ...pages]) if (!reached.has(root)) walk(root)
  return from
}

/** The pages this run's shared crawl of `base` read, as the v1 result has them; undefined when none was asked for, or none ended. Asks the site nothing. */
export async function crawlMap(base: string): Promise<Crawl | undefined> {
  const pages = crawled(base)
  if (!pages) return undefined
  const from = await linkedFrom(pages, base)
  return {
    limit: CRAWL_PAGES,
    pages: await Promise.all(
      pages.map(async page => {
        const [url, final] = [addressOf(page.url), addressOf(page.final)]
        const parent = from.get(page)
        // a firewall's page has a title of its own
        const [heading] = page.html && !refused(page.status, page.headers) ? await select(page.html, 'title') : []
        const title = heading && wordsOf(heading.text, TITLE_MAX)
        return {
          url,
          ...(final === url ? {} : { final }),
          status: page.status,
          via: page.via ?? 'link',
          ...(parent ? { from: addressOf(parent.url) } : {}),
          ...(title ? { title } : {}),
        }
      }),
    ),
  }
}
