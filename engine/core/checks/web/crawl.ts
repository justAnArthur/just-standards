import { get, local, sameUrl } from '../expect.ts'

const CHILD_SITEMAPS = 5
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
export async function sitemapPages(sitemap: string) {
  const xml = await text(sitemap)
  if (!xml) return undefined
  if (!xml.includes('<sitemapindex')) return locs(xml)
  const children = await Promise.all(locs(xml).slice(0, CHILD_SITEMAPS).map(text))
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

async function crawlFresh(base: string, count: number) {
  const urls = (await sitemapPages(await sitemapOf(base))) ?? []
  const home = resolve('/', base)
  // A sitemap may list a URL twice, or the home page in another spelling.
  // On a preview, the sitemap lists production URLs: they are read from the preview.
  const own = [...new Set(urls.map(local).filter(url => hostOf(url) === hostOf(base)))].filter(url => !sameUrl(url, home) && !sameUrl(url, base))
  const sample = [home, ...spread(own, count - 1)]
  const pages: Page[] = []
  const queue = [...sample]
  const worker = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) pages.push(await fetchPage(url))
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return sample.map(url => pages.find(page => page.url === url) as Page)
}

const cache = new Map<string, Promise<Page[]>>()

/**
 * The home page and up to `count - 1` pages sampled from the sitemap, on the base URL's host. One process crawls each site
 * once: every crawl item of a check run reads the same pages.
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
