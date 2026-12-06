import { get, local, sameUrl } from '../expect.ts'
import { select } from './html.ts'

const CHILD_SITEMAPS = 5
/** Whether a page is listed is answered from the whole sitemap, not the first children. */
const ALL_CHILD_SITEMAPS = 50
const CONCURRENCY = 6

export const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')

async function text(url: string) {
  try {
    const response = await get(url)
    return response.ok ? await response.text() : undefined
  } catch {
    return undefined
  }
}

const locs = (xml: string) => [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(match => (match[1] as string).replaceAll('&amp;', '&'))

/** The sitemap robots.txt names, else `/sitemap.xml`, else `/sitemap-index.xml` (Astro's default) when only that one answers. */
export async function sitemapOf(base: string) {
  const robots = (await text(resolve('/robots.txt', base))) ?? ''
  const named = robots.match(/^sitemap:\s*(\S+)/im)?.[1]
  if (named) return named
  const plain = resolve('/sitemap.xml', base)
  if (await text(plain)) return plain
  const index = resolve('/sitemap-index.xml', base)
  return (await text(index)) ? index : plain
}

/** The page URLs of a sitemap, following an index into its first few children; undefined when there is none. */
export async function sitemapPages(sitemap: string, childCount = CHILD_SITEMAPS) {
  const xml = await text(sitemap)
  if (!xml) return undefined
  if (!xml.includes('<sitemapindex')) return locs(xml)
  const children = await Promise.all(locs(xml).slice(0, childCount).map(text))
  return children.flatMap(child => (child ? locs(child) : []))
}

/** `count` URLs spread over the whole list, so the sample isn't only the first section of the site. */
export const spread = <T>(items: T[], count: number) =>
  items.length <= count ? items : Array.from({ length: count }, (_, i) => items[Math.floor((i * items.length) / count)] as T)

export interface Page {
  /** The URL asked for. */
  url: string
  /** Where it ended up after redirects. */
  final: string
  status: number
  headers: Headers
  /** Empty for a page that isn't HTML. */
  html: string
  error?: string
  /** The sitemap lists it; false for a page found only by following links, undefined when the site has no sitemap. */
  listed?: boolean
}

async function fetchPage(url: string): Promise<Page> {
  try {
    const response = await get(url)
    const html = /html/.test(response.headers.get('content-type') ?? '') ? await response.text() : ''
    if (!html) await response.body?.cancel()
    return { url, final: response.url || url, status: response.status, headers: response.headers, html }
  } catch (error) {
    return { url, final: url, status: 0, headers: new Headers(), html: '', error: (error as Error).message }
  }
}

/** Paths that are files, not pages, or a framework's internals. */
const NOT_A_PAGE =
  /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|mp4|webm|mov|mp3|zip|gz|xml|txt|json|js|css|woff2?|ttf|csv|docx?|xlsx?)$|\/(api|_next|cdn-cgi|wp-json|__)\//i

/** A page URL without fragment and query, its trailing slash as written: the key a crawl dedupes by. */
const keyOf = (url: string) => {
  const parsed = new URL(url)
  return `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}`
}

/** The site's own page links on a page, resolved against the URL it was asked for, without query and fragment. */
async function pageLinks(page: Page, host: string) {
  if (!page.html) return []
  const links: string[] = []
  for (const anchor of await select(page.html, 'a[href]')) {
    const href = anchor.attrs.href?.trim()
    if (!href || /^(#|mailto:|tel:|javascript:|data:)/i.test(href)) continue
    let url: URL
    try {
      url = new URL(href, page.url)
    } catch {
      continue
    }
    if (!/^https?:$/.test(url.protocol) || hostOf(url.href) !== host || NOT_A_PAGE.test(url.pathname)) continue
    url.hash = ''
    url.search = ''
    links.push(url.href)
  }
  return links
}

async function fetchAll(urls: string[]) {
  const pages = new Map<string, Page>()
  const queue = [...urls]
  const worker = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) pages.set(url, await fetchPage(url))
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return urls.map(url => pages.get(url) as Page)
}

/** How many link levels below the home page a crawl follows. */
const DEPTH = 3

async function crawlFresh(base: string, count: number) {
  const home = resolve('/', base)
  const host = hostOf(base)
  const sitemap = await sitemapUrls(base)
  // A sitemap may list a URL twice, or the home page in another spelling.
  // On a preview, the sitemap lists production URLs: they are read from the preview.
  const own = [...new Set((sitemap ?? []).map(local).filter(url => hostOf(url) === host))].filter(url => !sameUrl(url, home) && !sameUrl(url, base))
  const seen = new Set([keyOf(home)])
  const [homePage] = await fetchAll([home])
  const pages: Page[] = [homePage as Page]

  // Half the sample from the sitemap, spread over it; the rest from links, so a sitemap that lists one URL can't shrink
  // the sample, and pages it leaves out are found. Whatever one side lacks, the other fills.
  const budget = count - 1
  const fromSitemap = spread(own, Math.min(own.length, budget - Math.floor(budget / 2)))
  for (const url of fromSitemap) seen.add(keyOf(url))
  pages.push(...(await fetchAll(fromSitemap)))

  let frontier = [homePage as Page]
  for (let depth = 0; depth < DEPTH && pages.length < count && frontier.length; depth++) {
    const found: string[] = []
    for (const page of frontier) {
      for (const link of await pageLinks(page, host)) {
        if (seen.has(keyOf(link)) || found.length >= count - pages.length) continue
        seen.add(keyOf(link))
        found.push(link)
      }
    }
    frontier = await fetchAll(found)
    pages.push(...frontier)
  }
  // Too few links: more of the sitemap.
  if (pages.length < count) {
    const rest = own.filter(url => !seen.has(keyOf(url)))
    pages.push(...(await fetchAll(spread(rest, count - pages.length))))
  }
  if (sitemap) {
    const listed = new Set(sitemap.map(url => keyOf(local(url))))
    for (const page of pages) page.listed = listed.has(keyOf(page.url)) || (page.url === home && listed.has(keyOf(base)))
  }
  return pages
}

const sitemaps = new Map<string, Promise<string[] | undefined>>()

/** Every page URL the site's sitemap lists (an index followed into its first children), once per process; undefined when there is none. */
export function sitemapUrls(base: string) {
  let urls = sitemaps.get(base)
  if (!urls) {
    urls = sitemapOf(base).then(sitemap => sitemapPages(sitemap, ALL_CHILD_SITEMAPS))
    sitemaps.set(base, urls)
  }
  return urls
}

const cache = new Map<string, Promise<Page[]>>()

/**
 * The home page first, then up to `count - 1` pages on the base URL's host: half sampled across the sitemap, half found
 * by following links from the home page (up to three levels down), each marked `listed` when the sitemap has it. One
 * process crawls each site once: every crawl item of a check run reads the same pages.
 */
export function crawl(base: string, count = 20) {
  const key = `${base} ${count}`
  let pages = cache.get(key)
  if (!pages) {
    pages = crawlFresh(base, count)
    cache.set(key, pages)
  }
  return pages
}

/** A page's path for evidence: shorter than its URL. */
export const pathOf = (url: string) => {
  const { pathname, search } = new URL(url)
  return `${pathname}${search}`
}

/** `path` against the site's `base` URL, keeping the base's own path. */
export const resolve = (path: string, base: string) => new URL(path.replace(/^\//, ''), base.endsWith('/') ? base : `${base}/`).href
