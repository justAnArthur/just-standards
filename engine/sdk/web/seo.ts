import { type Context, crawl, type Page, pathOf, refused, sampled, unreadCrawlHome } from '../../core/checks/index.ts'
import type { Outcome } from '../../core/workspace/index.ts'

export { isHome, pool, some } from './site.ts'

/** The crawl's page count: the same as a `crawl` item's default, so every seo item reads one shared crawl. */
export const PAGES = 20

/** The crawled pages that answered with HTML, or the outcome to return when the site can't be read. */
export async function htmlPages({ asset }: Context): Promise<Page[] | Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url, PAGES)
  const unread = unreadCrawlHome(asset.url, pages[0])
  if (unread) return unread
  const home = pages[0] as Page
  // pages found by a link that the site keeps out of search (a login, a filtered list) aren't held to page standards
  const read = await sampled(pages)
  if (read.length) return read
  // no page to judge is never a pass
  const turnedAway = pages.filter(page => refused(page.status, page.headers)).map(page => `${pathOf(page.url)} (${page.status})`)
  return {
    state: 'error',
    reason: turnedAway.length ? 'refused' : 'unavailable',
    evidence: turnedAway.length
      ? `no page was read: ${turnedAway.slice(0, 5).join(', ')} refused the checker`
      : `no HTML page to read: ${home.url} answered ${home.status}`,
  }
}
