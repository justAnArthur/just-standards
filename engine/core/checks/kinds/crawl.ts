import { answerOf, reasonOf, refused, sameUrl, unreadReason } from '../expect.ts'
import { crawl, disallowedForAll, outOfIndex, type Page, pathOf, robotsOf, sampled, select, sitemapUrls, Unverifiable } from '../web/index.ts'
import type { Check, Outcome } from '../../workspace/index.ts'
import type { Context } from '../context.ts'
import { expectOne } from './http.ts'

type CrawlCheck = Extract<Check, { kind: 'crawl' }>

const SHOWN = 5

/** What a `unique` expectation compares: the selected element's attribute or text, on each page. */
async function valuesOf(expect: Extract<CrawlCheck['expect'][number], { select: string }>, html: string) {
  const elements = await select(html, expect.select)
  return elements.map(element => (expect.attr ? (element.attrs[expect.attr] ?? '') : element.text).trim()).filter(Boolean)
}

/**
 * Why a page the crawl found by a link should be in the sitemap and isn't. A redirect, a page kept out of the index
 * (noindex, a canonical elsewhere) or one robots.txt disallows needn't be.
 */
async function unlisted(page: Page, disallowed: string[]) {
  if (page.via !== 'link' || page.listed !== false || page.status !== 200 || !page.html || !sameUrl(page.final, page.url)) return undefined
  if (await outOfIndex(page)) return undefined
  const path = new URL(page.final).pathname
  if (disallowed.some(prefix => path.startsWith(prefix.replace(/\*.*$/, '')))) return undefined
  return 'linked from the site but not in the sitemap'
}

export async function crawlCheck(check: CrawlCheck, { asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url, check.pages)
  const home = pages[0]
  if (!home || home.status === 0)
    return { state: 'error', ...reasonOf(home?.unanswered), evidence: `${asset.url} did not respond${home?.error ? ` (${home.error})` : ''}` }
  // a home page that is not there leaves the site's other pages to read
  const homeUnread = answerOf(home.status, home.headers) === 'missing' ? {} : unreadReason(home)
  if (homeUnread.reason)
    return {
      state: 'error',
      ...homeUnread,
      evidence: `${home.url} answered ${home.status}${homeUnread.reason === 'refused' ? ': the host refused the checker, so no page was read' : ''}`,
    }

  const failures: string[] = []
  // a page that refused the checker wasn't read: it leaves the sample, named in the evidence, and fails nothing
  const refusing = pages.filter(page => refused(page.status, page.headers))
  const html = await sampled(pages)
  const listing = check.expect.some(expect => 'in_sitemap' in expect)
  const disallowed = listing ? disallowedForAll(await robotsOf(asset.url)) : []
  // the crawl's copy says which pages are listed; read here too, so a sitemap that wasn't asked for isn't a site without one
  if (listing) await sitemapUrls(asset.url)
  for (const page of pages) {
    // A broken link is `internal-links`' to report; here it would fail every crawl item.
    if (page.via === 'link' && (page.status === 0 || page.status >= 400)) continue
    if (refusing.includes(page)) continue
    if (page.status === 0 || page.status >= 400) {
      failures.push(`${pathOf(page.url)} answered ${page.status || `nothing (${page.error})`}`)
      continue
    }
    if (listing) {
      const failure = await unlisted(page, disallowed)
      if (failure) failures.push(`${pathOf(page.url)}: ${failure}`)
    }
    if (!html.includes(page)) continue
    for (const expect of check.expect) {
      if ('in_sitemap' in expect) continue
      let failure: string | undefined
      try {
        failure = await expectOne(expect, page, page.html, page.final, asset.url)
      } catch (error) {
        if (error instanceof Unverifiable) return { state: 'error', ...reasonOf(error.reason), evidence: error.message }
        throw error
      }
      if (failure) failures.push(`${pathOf(page.url)}: ${failure.replace(` on ${page.final}`, '')}`)
    }
  }

  for (const expect of check.expect) {
    if (!('select' in expect) || !expect.unique) continue
    const seen = new Map<string, string>()
    for (const page of html) {
      for (const value of await valuesOf(expect, page.html)) {
        const first = seen.get(value)
        if (first && first !== page.url) failures.push(`${expect.select} "${value.slice(0, 60)}" on both ${pathOf(first)} and ${pathOf(page.url)}`)
        else seen.set(value, page.url)
      }
    }
  }

  if (listing && !pages.some(page => page.listed !== undefined)) failures.unshift('the site has no sitemap')
  const linked = html.filter(page => page.via === 'link').length
  const fromSitemap = html.filter(page => page.via === 'sitemap').length
  const named = refusing.slice(0, SHOWN).map(page => `${pathOf(page.url)} (${page.status})`)
  const unread = refusing.length
    ? `; ${named.join(', ')}${refusing.length > SHOWN ? ` and ${refusing.length - SHOWN} more` : ''} refused the checker, not read`
    : ''
  const sample = `${html.length} pages (the home page, ${fromSitemap} from the sitemap${linked ? `, ${linked} found by links` : ''}${unread})`
  // no page to hold to the expectations is no pass
  if (failures.length === 0 && html.length === 0)
    return { state: 'error', reason: refusing.length ? 'refused' : 'unavailable', evidence: `no HTML page to check: ${sample}` }
  if (failures.length === 0) return { state: 'pass', evidence: sample }
  const more = failures.length > SHOWN ? `; and ${failures.length - SHOWN} more` : ''
  return { state: 'fail', evidence: `${failures.slice(0, SHOWN).join('; ')}${more} (${sample})` }
}
