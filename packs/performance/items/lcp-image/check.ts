import type { Page } from 'playwright-core'
import { type Context, decode, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import { refused } from 'just-standards/sdk/firewall'
import { srcsetUrls } from 'just-standards/sdk/site'
import type { DomFetch, DomLcpEntry, DomLocation, PerformanceObserverConstructor } from 'just-standards/sdk/dom'

declare const PerformanceObserver: PerformanceObserverConstructor<DomLcpEntry>, location: DomLocation, fetch: DomFetch

/** The page's LCP element as the browser chose it, before any scroll or click (input ends LCP). */
export interface Lcp {
  /** the image's URL; empty when the LCP is text */
  url: string
  tag: string
  loading: string | null
  fetchpriority: string | null
  /**
   * The page's HTML as the server sends it, asked again from inside the page: with the browser's cookies and user agent,
   * so a firewall that let the browser in serves the same page, not a challenge. Empty when it couldn't be read.
   */
  html: string
  /** what that second request was answered with: a firewall may refuse it */
  status: number
  headers: [string, string][]
}

export const probe = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Lcp | null>(done => {
        let last: DomLcpEntry | undefined
        const observer = new PerformanceObserver(list => {
          last = list.getEntries().at(-1)
        })
        observer.observe({ type: 'largest-contentful-paint', buffered: true })
        // buffered entries arrive in a task of their own
        setTimeout(() => {
          observer.disconnect()
          if (!last) return done(null)
          const { url, element } = last
          const seen = {
            url,
            tag: element?.tagName.toLowerCase() ?? '',
            loading: element?.getAttribute('loading') ?? null,
            fetchpriority: element?.getAttribute('fetchpriority') ?? null,
          }
          fetch(location.href, { credentials: 'include' })
            .then(async response => ({ status: response.status, headers: [...response.headers], html: response.ok ? await response.text() : '' }))
            .catch(() => ({ status: 0, headers: [] as [string, string][], html: '' }))
            .then(again => done({ ...seen, ...again }))
        }, 250)
      }),
  ) as Promise<Lcp | null>

/**
 * Every URL the HTML as served names in `src`, `srcset`, `href` or `imagesrcset`, quoted or not (`<img src=/hero.jpg>`):
 * what the browser's preload scanner sees.
 */
export function namedIn(html: string, base: string) {
  const urls = new Set<string>()
  for (const [, attr, double, single, bare] of html.matchAll(/\s(src|srcset|href|imagesrcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
    const value = double ?? single ?? bare ?? ''
    const candidates = /srcset$/i.test(attr as string) ? srcsetUrls(decode(value)) : [decode(value)]
    for (const candidate of candidates) {
      try {
        urls.add(new URL(candidate, base).href)
      } catch {
        // not a URL
      }
    }
  }
  return urls
}

/**
 * The home page's Largest Contentful Paint image starts loading as early as it can: it is named in the HTML as served
 * (an `<img>` or a preload), not found later by a script or a stylesheet, and it isn't lazy-loaded.
 */
export default async function lcpImage(visits: Visit[], _ctx: Context): Promise<Outcome> {
  const [visit] = visits
  if (!visit) return { state: 'error', evidence: 'no page was visited' }
  const lcp = visit.probe as Lcp | null | undefined
  if (!lcp) return { state: 'error', evidence: `${pathOf(visit.final)}: the browser reported no Largest Contentful Paint` }
  if (!lcp.url) return { state: 'na', evidence: `${pathOf(visit.final)}: the largest content is text (a <${lcp.tag || 'text'}>), not an image` }
  const image = lcp.url.startsWith('data:') ? 'an inline data: image' : pathOf(lcp.url)
  const problems: string[] = []
  if (lcp.loading === 'lazy') problems.push(`it is lazy-loaded (<${lcp.tag} loading="lazy">), so it waits for layout`)
  if (!lcp.url.startsWith('data:')) {
    if (refused(lcp.status, new Headers(lcp.headers)))
      return { state: 'error', reason: 'refused', evidence: `${pathOf(visit.final)}: the host refused the checker the HTML as served (${lcp.status})` }
    if (!lcp.html) return { state: 'error', evidence: `${pathOf(visit.final)}: the HTML as served could not be read again from the page` }
    if (!namedIn(lcp.html, visit.final).has(lcp.url))
      problems.push(
        `the HTML as served names it in no <img> src or srcset and no preload${lcp.tag === 'img' ? '' : ` (it is a CSS background${lcp.tag ? ` of a <${lcp.tag}>` : ''})`}, so the browser finds it late`,
      )
  }
  const priority = lcp.fetchpriority === 'high' ? ', fetchpriority="high"' : ''
  if (problems.length) return { state: 'fail', evidence: `${pathOf(visit.final)}: the LCP image ${image}: ${problems.join('; ')}` }
  return { state: 'pass', evidence: `${pathOf(visit.final)}: the LCP image ${image} is in the HTML as served, not lazy${priority}` }
}
