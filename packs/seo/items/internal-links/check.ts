import { type Context, documentBase, get, hostOf, type Outcome, pathOf, resolve, spread } from 'just-standards/sdk'
import { htmlPages, pool, some } from 'just-standards/sdk/seo'
import { anchorsOf } from 'just-standards/sdk/site'

const CHECKED = 100
const CONCURRENCY = 6
/** One redirect (a trailing slash, an old path) is fine; a chain on the site is reported. */
const MAX_HOPS = 1
/** Google's crawlers follow up to 10 redirect hops: past them, or in a loop, the link leads nowhere. */
const LOOP = 10
/** Answers to a page behind a login, or a firewall's to the checker: the page may well be there for its visitors. */
const GATED = [401, 403]

interface Probe {
  url: string
  status: number
  hops: string[]
}

/** HEAD, and GET when HEAD answers an error: some servers don't implement HEAD, or answer it differently. */
async function request(url: string) {
  try {
    const head = await get(url, { method: 'HEAD', redirect: 'manual' })
    if (head.status < 400) return head
  } catch {
    // HEAD failed or isn't allowed: try GET below
  }
  try {
    const response = await get(url, { redirect: 'manual' })
    await response.body?.cancel()
    return response
  } catch {
    return undefined
  }
}

/**
 * Follows the redirects by hand, to count them, while they stay on the site: once one leaves it (a job board, a sign-in
 * server), where it ends is that site's, and the link is judged by reaching it.
 */
async function probe(url: string): Promise<Probe> {
  const hops: string[] = []
  const host = hostOf(url)
  let current = url
  for (;;) {
    const response = await request(current)
    if (!response) return { url, status: 0, hops }
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || !location || hops.length >= LOOP) return { url, status: response.status, hops }
    current = new URL(location, current).href
    hops.push(current)
    if (hostOf(current) !== host) return { url, status: response.status, hops }
  }
}

/** Same-host links of a page, absolute and without their fragment; links within the page itself are left out. */
async function ownLinks(html: string, page: string, host: string) {
  const base = documentBase(html, page)
  return (await anchorsOf(html)).flatMap(({ href }) => {
    if (!href || href.startsWith('#')) return []
    try {
      const url = new URL(href, base)
      url.hash = ''
      if (!/^https?:$/.test(url.protocol) || hostOf(url.href) !== host) return []
      // Cloudflare's email obfuscation: a script turns it back into a mailto
      if (url.pathname.startsWith('/cdn-cgi/l/email-protection')) return []
      return [url.href]
    } catch {
      return []
    }
  })
}

/** A path no site has: it must answer 404 (or 410), or a broken link looks alive. */
export const MISSING = 'standards-check-missing-page-7f3a'

/** A problem when the site answers 200 for a page that doesn't exist: a catch-all route, a soft 404. */
async function softNotFound(base: string) {
  const url = resolve(MISSING, base)
  const { status, hops } = await probe(url)
  if (status === 200)
    return `${pathOf(url)} answers 200${hops.length ? ` after ${hops.length} redirects` : ''}: a page that doesn't exist looks alive, so a broken link can't be told from a working one`
}

export default async function internalLinks(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const host = hostOf(ctx.asset.url as string)

  const from = new Map<string, string>()
  for (const page of pages) {
    for (const link of await ownLinks(page.html, page.final, host)) if (!from.has(link)) from.set(link, pathOf(page.url))
  }
  // a page that links nowhere has no links to judge, which is no pass
  if (from.size === 0) return { state: 'na', evidence: `no internal links on ${pages.length} pages` }

  const checked = spread([...from.keys()], CHECKED)
  const probes = await pool(checked, CONCURRENCY, probe)
  const limited = probes.filter(p => p.status === 429)
  // a path on the asset's own origin, else the whole URL: http:// and the other host are part of the story
  const origin = new URL(ctx.asset.url as string).origin
  const shown = (url: string) => (new URL(url).origin === origin ? pathOf(url) : url)
  const soft = await softNotFound(ctx.asset.url as string)
  const gated = probes.filter(p => GATED.includes(p.status))
  const problems = probes.flatMap(({ url, status, hops }) => {
    const source = `(on ${from.get(url)})`
    if (status === 0) return [`${shown(url)} didn't answer ${source}`]
    if (status >= 400 && status !== 429 && !GATED.includes(status))
      return [`${shown(url)} → ${status}${hops.length ? ` after ${hops.length} redirects` : ''} ${source}`]
    if (hops.length >= LOOP) return [`${shown(url)} redirects ${LOOP} times or in a loop ${source}`]
    return []
  })
  const chains = probes
    .filter(({ status, hops }) => hops.length > MAX_HOPS && hops.length < LOOP && status < 400)
    .map(({ url, hops }) => `${shown(url)} → ${hops.map(shown).join(' → ')} (on ${from.get(url)})`)
  if (soft) problems.unshift(soft)
  const notes = [
    chains.length && `${chains.length} links through a chain of redirects: ${some(chains, 2, '; ')}`,
    gated.length &&
      `${gated.length} answered ${[...new Set(gated.map(p => p.status))].join(' or ')} to the checker (a login or a firewall), not judged: ${some(
        gated.map(p => shown(p.url)),
        2,
        ', ',
      )}`,
  ].filter(Boolean)
  const also = notes.length ? `; to improve: ${notes.join('; ')}` : ''
  const sample = `${checked.length} of ${from.size} internal links on ${pages.length} pages checked${limited.length ? `, ${limited.length} rate-limited (429) and not judged` : ''}`
  if (problems.length > 0) return { state: 'fail', evidence: `${some(problems)} (${sample})${also}` }
  return { state: 'pass', evidence: `no link answers 4xx or 5xx or redirects past ${LOOP} hops (${sample})${also}` }
}
