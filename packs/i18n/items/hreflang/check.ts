import { type Context, get, type Outcome, type Page, pathOf, sameUrl, select, sitemapLocs, sitemapOf, sitemapText } from 'just-standards/sdk'
import { unlessUnread } from 'just-standards/sdk/links'
import { refusal } from 'just-standards/sdk/firewall'
import { htmlPages, pool, some } from 'just-standards/sdk/seo'
import { isOutcome, notMultilingual, primary, siteOf } from '../../locales.ts'

/** How many alternate URLs are fetched to check they answer 200 and link back. */
const FETCHED = 40
const CONCURRENCY = 6
/** Child sitemaps of an index read for their hreflang alternates. */
const CHILD_SITEMAPS = 10
/** An ISO 639 language, optionally a script and an ISO 3166 region (or UN M.49 area): `sk`, `en-GB`, `zh-Hant-TW`, `es-419`. */
const CODE = /^[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?$/i

/** Where an alternate was declared: Google reads the three alike (HTML, HTTP headers, sitemap). */
type Via = 'html' | 'header' | 'sitemap'

interface Alternate {
  code: string
  href: string
  /** the href as written: Google wants it fully qualified */
  written: string
  via: Via
}
interface Fetched {
  /** why the host refused the checker instead of answering for the page */
  refused?: string
  status: number
  lang?: string
  alternates: Alternate[]
}

const absolute = (href: string) => /^https?:\/\//i.test(href)
const resolved = (href: string, base: string) => {
  try {
    return new URL(href, base).href
  } catch {
    return undefined
  }
}

async function htmlAlternates(html: string, base: string): Promise<Alternate[]> {
  const links = await select(html, 'link[rel="alternate"][hreflang]')
  return links.flatMap(link => {
    const written = link.attrs.href?.trim()
    const href = written && resolved(written, base)
    return href && written ? [{ code: (link.attrs.hreflang ?? '').trim(), href, written, via: 'html' as const }] : []
  })
}

/** `Link: <https://example.com/sk>; rel="alternate"; hreflang="sk", …` */
export function headerAlternates(link: string | null, base: string): Alternate[] {
  if (!link) return []
  return [...link.matchAll(/<([^>]*)>([^,<]*)/g)].flatMap(match => {
    const params = match[2] as string
    const code = params.match(/hreflang\s*=\s*"?([^";,\s]+)"?/i)?.[1]
    if (!code || !/rel\s*=\s*"?[^"]*\balternate\b/i.test(params)) return []
    const written = (match[1] as string).trim()
    const href = resolved(written, base)
    return href ? [{ code, href, written, via: 'header' as const }] : []
  })
}

/** Each `<url>` of a sitemap with the `<xhtml:link rel="alternate" hreflang>` it lists, by its `<loc>`. */
export function sitemapAlternates(xml: string): Map<string, Alternate[]> {
  const byPage = new Map<string, Alternate[]>()
  for (const block of xml.match(/<url>[\s\S]*?<\/url>/g) ?? []) {
    const loc = sitemapLocs(`<urlset>${block}</urlset>`)[0]
    if (!loc) continue
    const alternates = [...block.matchAll(/<(?:\w+:)?link\b([^>]*)\/?>/g)].flatMap(match => {
      const attrs = match[1] as string
      const code = attrs.match(/hreflang\s*=\s*"([^"]*)"/)?.[1]
      const written = attrs.match(/href\s*=\s*"([^"]*)"/)?.[1]?.replaceAll('&amp;', '&')
      const href = written && resolved(written, loc)
      return code && written && href ? [{ code, href, written, via: 'sitemap' as const }] : []
    })
    if (alternates.length) byPage.set(loc, alternates)
  }
  return byPage
}

/** The hreflang alternates the site's sitemap (and up to CHILD_SITEMAPS children of an index) lists, by page. */
async function sitemapMap(base: string, unread: string[]) {
  const text = async (url: string) => {
    try {
      const response = await get(url)
      // a sitemap the host didn't let the checker read is not one without alternates
      const turnedAway = refusal(response)
      if (turnedAway) {
        await response.body?.cancel()
        unread.push(`${pathOf(url)}: ${turnedAway}`)
        return ''
      }
      return response.ok ? await sitemapText(response) : (await response.body?.cancel(), '')
    } catch {
      return ''
    }
  }
  const root = await sitemapOf(base).catch(() => undefined)
  if (!root) return new Map<string, Alternate[]>()
  const xml = await text(root)
  const documents = xml.includes('<sitemapindex') ? await Promise.all(sitemapLocs(xml).slice(0, CHILD_SITEMAPS).map(text)) : [xml]
  const all = new Map<string, Alternate[]>()
  for (const document of documents) for (const [loc, alternates] of sitemapAlternates(document)) all.set(loc, alternates)
  return all
}

/** A page's alternates, however declared: its HTML, its `Link` header, and its `<url>` in the sitemap. */
async function alternatesOf(url: string, html: string, headers: Headers, sitemap: Map<string, Alternate[]>) {
  const fromSitemap = [...sitemap].find(([loc]) => sameUrl(loc, url))?.[1] ?? []
  return [...(await htmlAlternates(html, url)), ...headerAlternates(headers.get('link'), url), ...fromSitemap]
}

const langOf = async (html: string) => (await select(html, 'html'))[0]?.attrs.lang?.trim()

function codeProblem(code: string) {
  if (code.toLowerCase() === 'x-default') return undefined
  if (code.includes('_')) return `"${code}" uses _ (write ${code.replace('_', '-')})`
  if (!CODE.test(code)) return `"${code}" is not a language code`
  if (/-uk$/i.test(code)) return `"${code}": the United Kingdom is GB`
}

/** The alternate exactly as linked: a redirect is not a 200, and its page is read for the way back. */
async function fetchAlternate(url: string, sitemap: Map<string, Alternate[]>): Promise<Fetched> {
  try {
    const response = await get(url, { redirect: 'manual' })
    const turnedAway = refusal(response)
    if (turnedAway) {
      await response.body?.cancel()
      return { status: response.status, alternates: [], refused: turnedAway }
    }
    if (response.status !== 200 || !/html/.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel()
      return { status: response.status, alternates: [] }
    }
    const html = await response.text()
    return { status: 200, lang: await langOf(html), alternates: await alternatesOf(url, html, response.headers, sitemap) }
  } catch {
    return { status: 0, alternates: [] }
  }
}

/**
 * On a site in more than one language, pages carry hreflang alternates (in their HTML, a `Link` header or the sitemap,
 * which Google reads alike): valid codes, fully-qualified URLs, themselves among them, every language the site declares on
 * its home page, and each alternate answers 200 and links back. No x-default, and an alternate whose `<html lang>` says
 * another language, are reported to improve: Google recommends the first and doesn't read the second.
 */
export default async function hreflang(ctx: Context): Promise<Outcome> {
  const site = await siteOf(ctx)
  if (isOutcome(site)) return site
  const single = notMultilingual(site)
  if (single) return single
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const declared = site.locales.map(locale => `${locale.code} (${locale.via.join(', ')})`).join(', ')
  const unread: string[] = []
  const sitemap = await sitemapMap(ctx.asset.url as string, unread)
  const sitemapRefused = unread.length > 0

  const linked = new Map<Page, Alternate[]>()
  for (const page of pages) {
    const alternates = await alternatesOf(page.final, page.html, page.headers, sitemap)
    if (alternates.length > 0) linked.set(page, alternates)
  }
  if (linked.size === 0)
    return unlessUnread(
      { state: 'fail', evidence: `the site is in ${declared}, but none of ${pages.length} pages carries hreflang alternates (HTML, Link header or sitemap)` },
      unread,
      'missing',
    )

  const problems: string[] = []
  const notes: string[] = []
  // the home page has a counterpart in every language the site offers
  const homePage = pages.find(page => sameUrl(page.final, site.url))
  const home = homePage ? (linked.get(homePage) ?? []) : await htmlAlternates(site.html, site.url)
  const left = site.locales.filter(locale => !home.some(a => primary(a.code) === locale.language))
  if (left.length) problems.push(`${pathOf(site.url)}: its alternates leave out ${left.map(locale => `${locale.code} (${locale.via.join(', ')})`).join(', ')}`)

  const targets = new Set<string>()
  for (const [page, alternates] of linked) {
    const path = pathOf(page.url)
    for (const problem of new Set(alternates.map(a => codeProblem(a.code)).filter(Boolean))) problems.push(`${path}: hreflang ${problem}`)
    for (const { code, written } of alternates.filter(a => !absolute(a.written)))
      problems.push(`${path}: hreflang ${code} → "${written}" is not a fully-qualified URL`)
    if (!alternates.some(a => a.code.toLowerCase() === 'x-default')) notes.push(`${path}: no x-default`)
    const byCode = new Map<string, string>()
    for (const { code, href } of alternates) {
      const first = byCode.get(code.toLowerCase())
      if (first && !sameUrl(first, href)) problems.push(`${path}: hreflang ${code} names both ${first} and ${href}`)
      byCode.set(code.toLowerCase(), href)
    }
    // the x-default page (a language chooser, or the root that serves a language) lists itself as x-default
    const self = alternates.find(a => sameUrl(a.href, page.final))
    if (!self) problems.push(`${path}: its alternates don't include the page itself`)
    const lang = await langOf(page.html)
    if (self && lang && self.code.toLowerCase() !== 'x-default' && primary(lang) !== primary(self.code))
      notes.push(`${path}: lists itself as ${self.code} but <html lang="${lang}">`)
    for (const { href } of alternates) if (!sameUrl(href, page.final)) targets.add(href)
  }

  const fetchedUrls = [...targets].slice(0, FETCHED)
  const fetched = new Map(fetchedUrls.map((url, i) => [url, i]))
  const answers = await pool(fetchedUrls, CONCURRENCY, url => fetchAlternate(url, sitemap))
  for (const [page, alternates] of linked) {
    const path = pathOf(page.url)
    for (const { code, href } of alternates) {
      const index = fetched.get(href)
      if (index === undefined) continue
      const answer = answers[index] as Fetched
      // an alternate the checker wasn't given says nothing about its way back
      if (answer.refused) {
        unread.push(`${path}: hreflang ${code} → ${pathOf(href)}: ${answer.refused}`)
        continue
      }
      if (answer.status >= 300 && answer.status < 400) {
        // a redirect from the checker's location may be a redirect by country or language that Google's crawlers don't get
        notes.push(`${path}: hreflang ${code} → ${pathOf(href)} redirects (${answer.status}) from the checker's location`)
        continue
      }
      if (answer.status !== 200) {
        problems.push(`${path}: hreflang ${code} → ${href} answered ${answer.status || 'nothing'}`)
        continue
      }
      if (code.toLowerCase() === 'x-default') continue
      if (!answer.alternates.some(back => sameUrl(back.href, page.final) || sameUrl(back.href, page.url))) {
        const none = `${path}: hreflang ${code} → ${pathOf(href)}, which doesn't link back`
        // the way back may be in the sitemap the checker wasn't given
        if (sitemapRefused) unread.push(`${none} in its HTML or Link header, and the sitemap was refused`)
        else problems.push(none)
      }
      if (answer.lang && primary(answer.lang) !== primary(code))
        notes.push(`${path}: hreflang ${code} → ${pathOf(href)}, a page in <html lang="${answer.lang}">`)
    }
  }
  const skipped = targets.size - fetchedUrls.length
  const methods = [...new Set([...linked.values()].flat().map(a => a.via))].join(', ')
  const sample = `${linked.size} of ${pages.length} pages carry alternates (${methods}); ${fetchedUrls.length} alternate URLs fetched${skipped > 0 ? ` (${skipped} more not, the sample limit)` : ''}`
  // by page, in crawl order
  const order = [...linked.keys()].map(page => pathOf(page.url))
  const byPage = (list: string[]) => [...new Set(list)].sort((a, b) => order.indexOf(a.split(':')[0] as string) - order.indexOf(b.split(':')[0] as string))
  const also = notes.length ? `; to improve: ${some(byPage(notes), 4)}` : ''
  // what a page leaves out may be in the sitemap the checker wasn't given
  if (problems.length > 0) return { state: 'fail', evidence: `${some(byPage(problems), 8)} (${sample})${also}` }
  if (unread.length) return { state: 'error', reason: 'refused', evidence: `${some(byPage(unread), 3)} (${sample})${also}` }
  const codes = [...new Set([...linked.values()].flat().map(a => a.code))].join(', ')
  const redirects = notes.some(note => / redirects \(\d+\)/.test(note))
  return {
    state: 'pass',
    evidence: `${codes}: valid, reciprocal, ${redirects ? 'the alternates answer 200 or redirect' : 'every alternate answers 200'} (${sample})${also}`,
  }
}
