// What the i18n items share: the site's languages (from the SDK), and the home page and crawl they read.
import { type Context, crawl, get, type Outcome, type Page, pathOf, streamed } from 'just-standards/sdk'
import { challenged, unreadReason } from 'just-standards/sdk/firewall'
import { type Locale, localesOf, type Site } from 'just-standards/sdk/locales'

export { alternatesOf, isLanguage, langOf, languageNamed, localeHomeOf, localesOf, primary, switchTarget } from 'just-standards/sdk/locales'
export type { Locale, Site }

/** The home page and its declared languages, or the outcome to return when it can't be read. */
export async function siteOf({ asset }: Context): Promise<Site | Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  let response: Response
  try {
    response = await get(asset.url)
  } catch (error) {
    return { state: 'error', evidence: `${asset.url} did not respond (${(error as Error).message})` }
  }
  if (response.status !== 200)
    return { state: 'error', ...unreadReason(response), evidence: challenged(response) ?? `${asset.url} answered ${response.status}` }
  const url = response.url || asset.url
  const html = streamed(await response.text())
  return { url, html, locales: await localesOf(url, html, asset.url) }
}

/** The crawl's page count: the same as the seo and content items', so the site is crawled once. */
const PAGES = 20

/** The crawled pages that answered 200 with HTML, or an error when the host's firewall answered some of them instead. */
export async function crawled(base: string): Promise<Page[] | Outcome> {
  const pages = await crawl(base, PAGES)
  const blocked = pages.find(page => challenged(page))
  if (blocked) return { state: 'error', reason: 'refused', evidence: `${pathOf(blocked.url)}: ${challenged(blocked)}` }
  return pages.filter(page => page.status === 200 && page.html)
}

export const isOutcome = (value: unknown): value is Outcome => typeof value === 'object' && value !== null && 'state' in value

/**
 * For a site with one language the i18n items don't apply: the `multilingual` feature makes their cells `na` before the
 * check runs. A check run directly (a test, `--item`) says the same rather than passing.
 */
export function notMultilingual(site: Site): Outcome | undefined {
  if (site.locales.length > 1) return undefined
  const only = site.locales[0]
  return {
    state: 'na',
    evidence: only ? `one language (${only.code}, from ${only.via.join(', ')})` : 'one language (no <html lang>, no alternates or switcher)',
  }
}
