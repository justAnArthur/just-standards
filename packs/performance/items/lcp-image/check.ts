import type { Page } from 'playwright-core'
import { type Context, decode, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import type { DomElement } from 'just-standards/sdk/dom'

/** The Largest Contentful Paint entries in-page code reads (no DOM lib: see just-standards/sdk/dom). */
declare class PerformanceObserver {
  constructor(callback: (list: { getEntries(): { url: string; element: DomElement | null }[] }) => void)
  observe(options: { type: 'largest-contentful-paint'; buffered: boolean }): void
  disconnect(): void
}
declare function setTimeout(fn: () => void, ms: number): void
declare const location: { href: string }
declare function fetch(url: string, init: { credentials: 'include' }): Promise<{ ok: boolean; text(): Promise<string> }>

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
}

export const probe = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Lcp | null>(done => {
        let last: { url: string; element: DomElement | null } | undefined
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
            .then(response => (response.ok ? response.text() : ''))
            .catch(() => '')
            .then(html => done({ ...seen, html }))
        }, 250)
      }),
  ) as Promise<Lcp | null>

/** Every URL the HTML as served names in `src`, `srcset`, `href` or `imagesrcset`: what the browser's preload scanner sees. */
export function namedIn(html: string, base: string) {
  const urls = new Set<string>()
  for (const [, attr, value] of html.matchAll(/\s(src|srcset|href|imagesrcset)\s*=\s*["']([^"']+)["']/gi)) {
    const candidates = /srcset$/i.test(attr as string)
      ? decode(value as string)
          .split(/,\s+/)
          .map(part => part.trim().split(/\s+/)[0] ?? '')
      : [decode(value as string)]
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
