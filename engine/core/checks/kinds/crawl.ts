import { sameUrl } from '../expect.ts'
import { crawl, type Page, pathOf, select } from '../web/index.ts'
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

/** Why a page the crawl found by a link should be in the sitemap and isn't; a redirect, a noindex or a canonical elsewhere needn't be. */
async function unlisted(page: Page) {
  if (page.listed !== false || page.status !== 200 || !page.html || !sameUrl(page.final, page.url)) return undefined
  const [robots] = await select(page.html, 'meta[name="robots" i]')
  if (/noindex|\bnone\b/i.test(`${robots?.attrs.content ?? ''} ${page.headers.get('x-robots-tag') ?? ''}`)) return undefined
  const [canonical] = await select(page.html, 'link[rel="canonical"]')
  const href = canonical?.attrs.href?.trim()
  if (href && !sameUrl(new URL(href, page.final).href, page.final)) return undefined
  return 'linked from the site but not in the sitemap'
}

export async function crawlCheck(check: CrawlCheck, { asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url, check.pages)
  const home = pages[0]
  if (!home || home.status === 0) return { state: 'error', evidence: `${asset.url} did not respond${home?.error ? ` (${home.error})` : ''}` }
  if (home.status >= 500) return { state: 'error', evidence: `${home.url} answered ${home.status}` }

  const failures: string[] = []
  const html = pages.filter(page => page.html && page.status > 0 && page.status < 400)
  for (const page of pages) {
    // A broken link is `internal-links`' to report; here it would fail every crawl item.
    if (page.listed === false && page.status >= 400) continue
    if (page.status === 0 || page.status >= 400) {
      failures.push(`${pathOf(page.url)} answered ${page.status || `nothing (${page.error})`}`)
      continue
    }
    if (!page.html) continue
    for (const expect of check.expect) {
      if ('in_sitemap' in expect) {
        const failure = await unlisted(page)
        if (failure) failures.push(`${pathOf(page.url)}: ${failure}`)
        continue
      }
      const failure = await expectOne(expect, page, page.html, page.final)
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

  if (check.expect.some(expect => 'in_sitemap' in expect) && !pages.some(page => page.listed !== undefined)) failures.unshift('the site has no sitemap')
  const linked = html.filter(page => page !== home && page.listed === false).length
  const sample = `${html.length} pages (the home page, ${html.length - 1 - linked} from the sitemap${linked ? `, ${linked} found by links` : ''})`
  if (failures.length === 0) return { state: 'pass', evidence: sample }
  const more = failures.length > SHOWN ? `; and ${failures.length - SHOWN} more` : ''
  return { state: 'fail', evidence: `${failures.slice(0, SHOWN).join('; ')}${more} (${sample})` }
}
