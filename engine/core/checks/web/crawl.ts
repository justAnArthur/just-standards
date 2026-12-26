import { AsyncLocalStorage } from 'node:async_hooks'
import { answerOf, get, getPage, local, reasonOf, refused, sameUrl, turnedAway, unreadReason, Withheld, whyUnanswered } from '../expect.ts'
import { env } from '../../env/index.ts'
import { LEFT_ALONE_OUTCOME, aside, jittered, pause, retryAfterMs, runMemory, scanRun } from '../scan-run.ts'
import type { CouldntMeasureReason, Outcome } from '../../workspace/index.ts'
import { select, streamed } from './html.ts'

const CHILD_SITEMAPS = 5
/** Whether a page is listed is answered from the whole sitemap, not the first children. */
const ALL_CHILD_SITEMAPS = 50
const CONCURRENCY = 6

export const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')

async function text(url: string) {
  try {
    const response = await get(url)
    return response.ok ? await sitemapText(response) : undefined
  } catch {
    return undefined
  }
}

/** A sitemap's text: a `.xml.gz` served as gzip bytes (not as a Content-Encoding fetch undoes) is decompressed. */
export async function sitemapText(response: Response) {
  const bytes = new Uint8Array(await response.arrayBuffer())
  const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b
  return new TextDecoder().decode(gzip ? Bun.gunzipSync(bytes) : bytes)
}

/**
 * The URLs a sitemap lists: the `<loc>`s of XML, or the lines of a text sitemap (one absolute URL per line, which the
 * sitemaps protocol allows); none for anything else, an HTML page included.
 */
export function sitemapLocs(body: string) {
  if (/^\s*</.test(body)) return [...body.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(match => (match[1] as string).replaceAll('&amp;', '&'))
  const lines = body
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
  return lines.every(line => /^https?:\/\/\S+$/i.test(line)) ? lines : []
}
const locs = sitemapLocs

/** What a crawl needs of a sitemap file. */
interface SitemapFile {
  index: boolean
  urls: string[]
}

const sitemapFiles = runMemory<SitemapFile | undefined>({ scanOnly: true, keeps: file => !!file })

/**
 * A sitemap file, read; undefined when it doesn't answer with one. A scan reads each once: every `browser` item lists the
 * sitemap for its own sample of pages. One that couldn't be read isn't remembered: the next item asks again.
 */
const sitemapFile = (url: string) =>
  sitemapFiles(url, async () => {
    const body = await text(url)
    return body ? { index: body.includes('<sitemapindex'), urls: locs(body) } : undefined
  })

/** The sitemap robots.txt names, else `/sitemap.xml`, else `/sitemap-index.xml` (Astro's default) when only that one answers. */
export async function sitemapOf(base: string) {
  const robots = (await text(resolve('/robots.txt', base))) ?? ''
  const named = robots.match(/^sitemap:\s*(\S+)/im)?.[1]
  if (named) return named
  const plain = resolve('/sitemap.xml', base)
  if (await sitemapFile(plain)) return plain
  const index = resolve('/sitemap-index.xml', base)
  return (await sitemapFile(index)) ? index : plain
}

/** The page URLs of a sitemap, following an index into its first few children; undefined when there is none. */
export async function sitemapPages(sitemap: string, childCount = CHILD_SITEMAPS) {
  const file = await sitemapFile(sitemap)
  if (!file?.index) return file?.urls
  const children = await Promise.all(file.urls.slice(0, childCount).map(sitemapFile))
  return children.flatMap(child => child?.urls ?? [])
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
  /** The HTML as React's inline scripts leave it (`streamed`), as visitors see it; empty for a page that isn't HTML. */
  html: string
  /** The HTML as the server sent it, before any script runs: what a crawler that runs none reads. */
  sent: string
  error?: string
  /** For a page that got no answer (status 0): why, when the engine can tell (`whyUnanswered`). */
  unanswered?: CouldntMeasureReason
  /** How the crawl came to it: the home page, the sitemap, or a link on another page. */
  via?: 'home' | 'sitemap' | 'link'
  /** The sitemap lists it; undefined when the site has no sitemap. */
  listed?: boolean
}

/** How many pages a crawl would have read and a scan didn't ask for, the site having refused them: by the crawl's pages. */
const unasked = new WeakMap<Page[], number>()
/** How many pages a crawl left out, as they lead to a host the checker was told to leave alone: by the crawl's pages. */
const leftAlone = new WeakMap<Page[], number>()
/** Crawls that ended because the scan's time did: their last pages gave no answer for that, and not for the site. */
const cutShort = new WeakSet<Page[]>()

/** The page, or why it didn't answer; undefined for one a scan doesn't ask for, the home page aside: without it there is no crawl. */
async function fetchPage(url: string, via: Page['via'], signal?: AbortSignal): Promise<Page | undefined> {
  try {
    const response = await (via === 'home' ? getPage(url, signal) : aside(() => getPage(url, signal)))
    const sent = /html/.test(response.headers.get('content-type') ?? '') ? await response.text() : ''
    if (!sent) await response.body?.cancel()
    return { url, final: response.url || url, status: response.status, headers: response.headers, html: streamed(sent), sent, via }
  } catch (error) {
    if (error instanceof Withheld && via !== 'home') return undefined
    const unanswered = whyUnanswered(error)
    const page: Page = {
      url,
      final: url,
      status: 0,
      headers: new Headers(),
      html: '',
      sent: '',
      error: (error as Error).message,
      ...(unanswered ? { unanswered } : {}),
      via,
    }
    if ((error as Error).name === 'TimeoutError') hung.add(page)
    return page
  }
}

/** Paths that are files, not pages, or a framework's internals. */
const NOT_A_PAGE =
  /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|mp4|webm|mov|mp3|zip|gz|xml|txt|json|js|css|woff2?|ttf|csv|docx?|xlsx?)$|\/(api|_next|cdn-cgi|wp-json|__)\//i

/** One key for every spelling of a page: host without `www.`, path without a trailing slash; no scheme, query or fragment. */
export const keyOf = (url: string) => {
  const parsed = new URL(local(url))
  return `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname.replace(/\/$/, '')}`
}

/**
 * The site's own page links on a page, without fragment, and without query unless `query` keeps it. Relative links resolve against where the page ended
 * up; on a preview, links to the preview's origin are spelled as the production URL the crawl asked for, and absolute
 * production links count as the site's.
 */
export async function pageLinks(page: Page, base: string, { query = false } = {}) {
  if (!page.html) return []
  const host = hostOf(local(base))
  const asked = new URL(page.url)
  const landed = new URL(page.final)
  const links: string[] = []
  for (const anchor of await select(page.html, 'a[href]')) {
    const href = anchor.attrs.href?.trim()
    if (!href || /^(#|mailto:|tel:|javascript:|data:)/i.test(href)) continue
    let url: URL
    try {
      url = new URL(href, page.final)
    } catch {
      continue
    }
    if (!/^https?:$/.test(url.protocol) || hostOf(local(url.href)) !== host || NOT_A_PAGE.test(url.pathname)) continue
    if (url.origin === landed.origin && landed.origin !== asked.origin) url = new URL(`${url.pathname}${url.search}`, asked.origin)
    url.hash = ''
    if (!query) url.search = ''
    links.push(url.href)
  }
  return links
}

/** Second asks of a crawl that got no page either: after these, the site is shut or down, and the rest isn't asked again. */
const IN_VAIN = 3
/** The share of the time a scan has left that a crawl may give its second asks, their waits and their answers together. */
const AGAIN_SHARE = 1 / 6
/** The same where there is no time limit. */
const AGAIN_MS = 45_000
/** Pages that kept their request waiting until it was given up: asking again would cost as much again. */
const hung = new WeakSet<Page>()

/**
 * Whether a page's answer may be a moment's: a 403, a server error or none at all. A 401 is a login; a 429 and a challenge
 * were asked again already, and what the checker's own guard refused stays refused.
 */
const momentary = ({ status, headers, unanswered }: Page) =>
  (status === 403 && !turnedAway({ status, headers }) && refused(status, headers)) || status >= 500 || (status === 0 && unanswered === 'unavailable')

/** What a crawl has left for asking again: how often that got no page, and the time for it. */
interface Again {
  vain: number
  ms: number
}

/**
 * Asks once more, after a pause and then one at a time, for the pages that gave such an answer: their second one counts. The
 * pause is the longest a page's Retry-After asks for. A page whose first answer, or wait, took more than there is time left for
 * (`took`) keeps the first, and so does one whose second answer doesn't come in that time.
 */
async function askAgain(pages: Map<string, Page | undefined>, took: Map<string, number>, via: Page['via'], again: Again) {
  const signal = scanRun()?.signal
  if (again.vain >= IN_VAIN) return
  const waits = [...pages].flatMap(([url, page]) => {
    if (!page || !momentary(page) || hung.has(page)) return []
    const ms = retryAfterMs(page.headers.get('retry-after')) ?? 0
    // a wait leaves at least a quarter of the time to ask in
    return ms + Math.max(took.get(url) ?? 0, again.ms / 4) <= again.ms ? [{ url, ms }] : []
  })
  if (!waits.length) return
  const until = performance.now() + again.ms
  const left = () => until - performance.now()
  try {
    // where no page names a wait, ours takes at most half of what the slowest first answer, come as slowly again, leaves of the time
    const slowest = Math.max(...waits.map(({ url }) => took.get(url) ?? 0))
    await pause(Math.max(...waits.map(({ ms }) => ms)) || Math.min(jittered(env().STANDARDS_RETRY_MS), (again.ms - slowest) / 2), signal)
    for (const { url } of waits) {
      if (again.vain >= IN_VAIN || signal?.aborted) return
      if ((took.get(url) ?? 0) > left()) continue
      const late = Symbol('late')
      const answered = new AbortController()
      const ended = signal ? AbortSignal.any([signal, answered.signal]) : answered.signal
      const second = await Promise.race([fetchPage(url, via, answered.signal), pause(left(), ended).then(() => late)])
      // no timer outlives the answer, which would keep the command from ending, and no request the time for it, which would keep its turn at the site
      answered.abort()
      if (typeof second === 'symbol') return
      // not asked for, as the site refuses everything by now: the first answer is the one there is
      if (second) pages.set(url, second)
      if (!second || second.status === 0 || second.status >= 400) again.vain++
      // the site takes no more requests, or lets them hang
      if (second && (hung.has(second) || turnedAway(second))) again.vain = IN_VAIN
    }
  } finally {
    again.ms = Math.max(0, left())
  }
}

async function fetchAll(urls: string[], via: Page['via'], again: Again) {
  const pages = new Map<string, Page | undefined>()
  const took = new Map<string, number>()
  const queue = [...urls]
  const worker = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      const started = performance.now()
      pages.set(url, await fetchPage(url, via))
      took.set(url, performance.now() - started)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  await askAgain(pages, took, via, again)
  return { read: urls.flatMap(url => pages.get(url) ?? []), unasked: [...pages.values()].filter(page => !page).length }
}

/** How many link levels below the home page a crawl follows. */
const DEPTH = 3

async function crawlFresh(base: string, count: number) {
  const home = resolve('/', base)
  const host = hostOf(base)
  // which pages to read; an item about the sitemap itself reads it (`sitemapUrls`)
  const sitemap = await aside(() => sitemapUrls(base))
  // A sitemap may list a URL twice, or the home page in another spelling.
  // On a preview, the sitemap lists production URLs: they are read from the preview.
  const own = [...new Set((sitemap ?? []).map(local).filter(url => hostOf(url) === host))].filter(url => !sameUrl(url, home) && !sameUrl(url, base))
  const seen = new Set([keyOf(home)])
  const limit = scanRun()?.endsAt
  const again: Again = { vain: 0, ms: limit === undefined ? AGAIN_MS : Math.max(0, limit - performance.now()) * AGAIN_SHARE }
  const homePage = (await fetchAll([home], 'home', again)).read[0] as Page
  const pages: Page[] = [homePage]
  let left = 0
  let alone = 0
  seen.add(keyOf(homePage.final))
  // A page that redirects to one already in the sample is the same page: it is left out.
  const add = (fetched: Awaited<ReturnType<typeof fetchAll>>) => {
    left += fetched.unasked
    const kept = fetched.read.filter(page => {
      if (page.unanswered === 'excluded') {
        alone++
        return false
      }
      // a page that ended where it was asked for (on a preview, the alias's spelling of the same URL) was counted when asked
      if (page.final === page.url || keyOf(page.final) === keyOf(page.url)) return true
      const key = keyOf(page.final)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    pages.push(...kept)
    return kept
  }

  // Half the sample from the sitemap, spread over it; the rest from links, so a sitemap that lists one URL can't shrink
  // the sample, and pages it leaves out are found. Whatever one side lacks, the other fills.
  const budget = count - 1
  const fromSitemap = spread(own, Math.min(own.length, budget - Math.floor(budget / 2)))
  for (const url of fromSitemap) seen.add(keyOf(url))
  add(await fetchAll(fromSitemap, 'sitemap', again))

  let frontier = [homePage]
  for (let depth = 0; depth < DEPTH && pages.length < count && frontier.length; depth++) {
    const found: string[] = []
    for (const page of frontier) {
      for (const link of await pageLinks(page, base)) {
        if (seen.has(keyOf(link)) || found.length >= count - pages.length) continue
        seen.add(keyOf(link))
        found.push(link)
      }
    }
    frontier = add(await fetchAll(found, 'link', again))
  }
  // Too few links: more of the sitemap.
  if (pages.length < count) {
    const rest = own.filter(url => !seen.has(keyOf(url)))
    add(await fetchAll(spread(rest, count - pages.length), 'sitemap', again))
  }
  if (sitemap) {
    const listed = new Set(sitemap.map(keyOf))
    for (const page of pages) page.listed = listed.has(keyOf(page.url)) || listed.has(keyOf(page.final))
  }
  if (left) unasked.set(pages, left)
  if (alone) leftAlone.set(pages, alone)
  if (scanRun()?.signal?.aborted) cutShort.add(pages)
  return pages
}

/** The `Disallow` paths robots.txt gives every crawler (`User-agent: *`). */
export function disallowedForAll(robots: string) {
  const paths: string[] = []
  let all = false
  let inRules = false
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const [field, ...rest] = line.split(':')
    const value = rest.join(':').trim()
    const name = field?.trim().toLowerCase()
    if (name === 'user-agent') {
      // a new group starts after rules; consecutive user-agent lines share one
      if (inRules) all = false
      inRules = false
      all ||= value === '*'
    } else if (name === 'disallow' || name === 'allow') {
      inRules = true
      if (all && name === 'disallow' && value) paths.push(value)
    }
  }
  return paths
}

const robotsFiles = runMemory<string | null>()
/** The site's robots.txt, once per run; empty when there is none, null when it couldn't be asked: no answer, or a server error. */
export const robotsRead = (base: string) =>
  robotsFiles(base, async () => {
    try {
      const response = await get(resolve('/robots.txt', base))
      if (response.ok) return await sitemapText(response)
      return response.status >= 500 ? null : ''
    } catch {
      return null
    }
  })
/** The site's robots.txt, once per run; empty when none was read. */
export const robotsOf = async (base: string) => (await robotsRead(base)) ?? ''

/**
 * The pages of a crawl that items hold to page standards: those that answered with HTML, except pages found only by a
 * link that the site keeps out of search (noindex, a canonical elsewhere): a login or a filtered list isn't a page of
 * the site's content, and pages that redirect to another host. The home page and the sitemap's pages on the site count.
 */
interface LeftOut {
  /** the crawled pages the check's sample left out for landing on another host, by path */
  elsewhere: Map<string, string>
  /** how many pages of its crawl a scan didn't ask for */
  unasked: number
  /** how many pages of its crawl lead to a host the checker was told to leave alone */
  alone: number
  /** the crawled pages, the home page aside, whose request the site's limit or firewall answered instead, by path */
  limited: Set<string>
  /** the crawled pages the sitemap lists, so the site wants them read, that answered 401, 403 or a server error, or nothing: path and answer */
  listed: Map<string, string>
  /** such pages found by a link alone: a login, or a page `internal-links` reports as broken */
  linked: Map<string, string>
  /** whether one of `listed` or `linked` refused the checker, rather than failing */
  refused: boolean
  /** how many pages the crawl has, the home page aside */
  pages: number
}
/** While a check runs: what its sample of pages lacks. */
const leftOut = new AsyncLocalStorage<LeftOut>()

/**
 * Runs a check, then says in its evidence what its sample of crawled pages lacks: those that redirect to another host, and
 * those the site didn't let the checker read (answered 429 or a firewall's challenge, or not asked for after that, or a
 * 401, a 403, a server error or no answer). A page dropped without a word would read as one the check judged. Those unread
 * may be the ones that don't meet the standard, or that it applies to: neither `pass` nor `na` rests on the others, and
 * becomes couldn't measure; what fails without them fails. Pages found by a link alone that don't open (a login, a broken
 * link) are only named, unless they are most of the crawl: they may be no pages for the public.
 */
export async function noteLeftOut(run: () => Promise<Outcome>): Promise<Outcome> {
  const lacks: LeftOut = { elsewhere: new Map(), unasked: 0, alone: 0, limited: new Set(), listed: new Map(), linked: new Map(), refused: false, pages: 0 }
  let outcome = await leftOut.run(lacks, run)
  if (lacks.unasked) {
    const pages = lacks.unasked === 1 ? "1 page wasn't asked for" : `${lacks.unasked} pages weren't asked for`
    outcome = { ...outcome, evidence: `${outcome.evidence}; ${pages}: the site had answered 429` }
  }
  // most of the crawl left out: what is left doesn't speak for the site
  if ((outcome.state === 'pass' || outcome.state === 'na') && lacks.alone > lacks.pages)
    return { ...LEFT_ALONE_OUTCOME, ...(outcome.cost_usd ? { cost_usd: outcome.cost_usd } : {}) }
  if (lacks.alone)
    outcome = {
      ...outcome,
      evidence: `${outcome.evidence}; ${lacks.alone === 1 ? '1 crawled page' : `${lacks.alone} crawled pages`} left out: the checker was told not to follow where ${lacks.alone === 1 ? 'it leads' : 'they lead'}`,
    }
  if (lacks.limited.size) {
    const [first, ...more] = lacks.limited
    const pages = more.length ? `${first} and ${more.length} more pages` : first
    outcome = { ...outcome, evidence: `${outcome.evidence}; the site turned the checker away from ${pages} (429 or a challenge), not read` }
  }
  const shut = [...lacks.listed, ...lacks.linked]
  if (shut.length) {
    const named = shut.slice(0, 3).map(([path, said]) => `${path} (${said})`)
    const more = shut.length > named.length ? ` and ${shut.length - named.length} more` : ''
    outcome = { ...outcome, evidence: `${outcome.evidence}; not read: ${named.join(', ')}${more}` }
  }
  const limited = lacks.unasked > 0 || lacks.limited.size > 0
  if ((outcome.state === 'pass' || outcome.state === 'na') && (limited || lacks.listed.size || lacks.linked.size * 2 > lacks.pages))
    outcome = {
      ...outcome,
      state: 'error',
      reason: limited || lacks.refused ? 'refused' : 'unavailable',
      evidence: `not every page could be read: ${outcome.evidence}`,
    }
  const left = lacks.elsewhere
  if (!left.size) return outcome
  const which = [...left]
    .slice(0, 3)
    .map(([path, host]) => `${path} → ${host}`)
    .join(', ')
  const count = left.size === 1 ? '1 crawled page left out: it redirects' : `${left.size} crawled pages left out: they redirect`
  return { ...outcome, evidence: `${outcome.evidence}; ${count} to another host (${which}${left.size > 3 ? ', …' : ''})` }
}

export async function sampled(pages: Page[]) {
  const kept: Page[] = []
  const site = pages[0] && hostOf(local(pages[0].final))
  for (const page of pages) {
    // a refusal is not the site's page, whatever its status: a challenge can carry 200
    if (!page.html || page.status === 0 || page.status >= 400 || refused(page.status, page.headers)) continue
    // a link that lands on another host (an identity provider's sign-in page) has left the site
    if (page !== pages[0] && hostOf(local(page.final)) !== site) {
      leftOut.getStore()?.elsewhere.set(pathOf(page.url), new URL(page.final).hostname)
      continue
    }
    if (page.via === 'link' && (await outOfIndex(page))) continue
    kept.push(page)
  }
  return kept
}

/** The page asks to stay out of the index, or names another page as the one to index. */
export async function outOfIndex(page: Page) {
  const [robots] = await select(page.html, 'meta[name="robots" i]')
  if (/noindex|\bnone\b/i.test(`${robots?.attrs.content ?? ''} ${page.headers.get('x-robots-tag') ?? ''}`)) return true
  const [canonical] = await select(page.html, 'link[rel="canonical"]')
  const href = canonical?.attrs.href?.trim()
  if (!href) return false
  try {
    return !sameUrl(new URL(href, page.final).href, page.final)
  } catch {
    return false
  }
}

const sitemaps = runMemory<string[] | undefined>()

/**
 * Every page URL the site's sitemaps list (each `Sitemap:` line of robots.txt, an index followed into up to 50
 * children), once per run; undefined when there is none.
 */
export const sitemapUrls = (base: string) =>
  sitemaps(base, async () => {
    const named = [...(await robotsOf(base)).matchAll(/^sitemap:\s*(\S+)/gim)].map(match => match[1] as string)
    const roots = named.length ? named : [await sitemapOf(base)]
    const lists = await Promise.all(roots.map(root => sitemapPages(root, ALL_CHILD_SITEMAPS)))
    return lists.some(Boolean) ? lists.flatMap(list => list ?? []) : undefined
  })

const crawls = runMemory<Page[]>()
/** The pages of a crawl that names no number: the one most checks share. */
export const CRAWL_PAGES = 20

/** What `crawl(base)` gave this run, if a check asked for it and it ended in the scan's time; starts none. */
export const crawled = (base: string) => {
  const pages = crawls.had(`${base} ${CRAWL_PAGES}`)
  return pages && !cutShort.has(pages) ? pages : undefined
}

/**
 * The home page first, then up to `count - 1` pages on the base URL's host: half sampled across the sitemap, half found
 * by following links from the home page (up to three levels down), each marked with how it was found and whether the
 * sitemap lists it. One run crawls each site once: every crawl item of a check run reads the same pages. A page a scan
 * doesn't ask for, because the site had refused it, isn't in the sample: the evidence of the check that asked says how many.
 */
export async function crawl(base: string, count = CRAWL_PAGES) {
  const pages = await crawls(`${base} ${count}`, () => crawlFresh(base, count))
  const lacks = leftOut.getStore()
  if (lacks) {
    lacks.unasked = Math.max(lacks.unasked, unasked.get(pages) ?? 0)
    lacks.alone = Math.max(lacks.alone, leftAlone.get(pages) ?? 0)
    lacks.pages = Math.max(lacks.pages, pages.length - 1)
    for (const page of pages.slice(1)) {
      if (turnedAway(page)) lacks.limited.add(pathOf(page.url))
      else if (refused(page.status, page.headers) || page.status === 0 || page.status >= 500) {
        const shut = page.via === 'sitemap' || page.listed ? lacks.listed : lacks.linked
        shut.set(pathOf(page.url), `${page.status || 'no answer'}`)
        lacks.refused ||= refused(page.status, page.headers)
      }
    }
  }
  return pages
}

/**
 * The error of a check whose crawl of `base` has no home page to read: none answered, or it was refused or answered an
 * error. Undefined with a page, and for a missing one (404, 410): that leaves the site's other pages to read.
 */
export function unreadCrawlHome(base: string, home: Page | undefined): Outcome | undefined {
  if (!home || home.status === 0)
    return { state: 'error', ...reasonOf(home?.unanswered), evidence: `${base} did not respond${home?.error ? ` (${home.error})` : ''}` }
  if (answerOf(home.status, home.headers) === 'missing') return undefined
  const unread = unreadReason(home)
  if (!unread.reason) return undefined
  const why = unread.reason === 'refused' ? ': the host refused the checker, so no page was read' : ''
  return { state: 'error', ...unread, evidence: `${home.url} answered ${home.status}${why}` }
}

/** A page's path for evidence: shorter than its URL. */
export const pathOf = (url: string) => {
  const { pathname, search } = new URL(url)
  return `${pathname}${search}`
}

/** `path` against the site's `base` URL, keeping the base's own path. */
export const resolve = (path: string, base: string) => new URL(path.replace(/^\//, ''), base.endsWith('/') ? base : `${base}/`).href
