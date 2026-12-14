import { type Context, crawl, type Page, reasonOf, sampled } from '../../core/checks/index.ts'
import type { Outcome } from '../../core/workspace/index.ts'

export { isHome, pool, some } from './site.ts'

/** The crawl's page count: the same as a `crawl` item's default, so every seo item reads one shared crawl. */
export const PAGES = 20

/** The crawled pages that answered with HTML, or the outcome to return when the site can't be read. */
export async function htmlPages({ asset }: Context): Promise<Page[] | Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url, PAGES)
  const home = pages[0]
  if (!home || home.status === 0)
    return { state: 'error', ...reasonOf(home?.unanswered), evidence: `${asset.url} did not respond${home?.error ? ` (${home.error})` : ''}` }
  // 401, 403 and 429 are a firewall turning the checker away: no page was read, so nothing can pass.
  if (home.status >= 500 || [401, 403, 429].includes(home.status))
    return { state: 'error', reason: home.status >= 500 ? 'unavailable' : 'refused', evidence: `${home.url} answered ${home.status}` }
  // pages found by a link that the site keeps out of search (a login, a filtered list) aren't held to page standards
  return sampled(pages)
}
