import { aside, type Context, get, hostOf, type Outcome, pathOf, resolve, spread, whyUnanswered } from 'just-standards/sdk'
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

/** What a scan didn't ask the site for, which had answered 429 and wanted a longer wait than the scan has. */
const LIMITED = 429

interface Probe {
  url: string
  /** 0 without an answer; LIMITED also for a link the checker wasn't let ask for */
  status: number
  hops: string[]
}

/**
 * HEAD, and GET when HEAD answers an error: some servers don't implement HEAD, or answer it differently. A link that wasn't
 * asked for is one of many: it is counted as rate-limited, and the others are judged (`aside`).
 */
async function request(url: string): Promise<{ status: number; location: string | null }> {
  try {
    const head = await aside(() => get(url, { method: 'HEAD', redirect: 'manual' }))
    if (head.status < 400) return { status: head.status, location: head.headers.get('location') }
  } catch {
    // HEAD failed or isn't allowed: try GET below
  }
  try {
    const response = await aside(() => get(url, { redirect: 'manual' }))
    await response.body?.cancel()
    return { status: response.status, location: response.headers.get('location') }
  } catch (error) {
    return { status: whyUnanswered(error) === 'refused' ? LIMITED : 0, location: null }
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
    const { status, location } = await request(current)
    if (status < 300 || status >= 400 || !location || hops.length >= LOOP) return { url, status, hops }
    current = new URL(location, current).href
    hops.push(current)
    if (hostOf(current) !== host) return { url, status, hops }
  }
}

/** Same-host links of a page, absolute and without their fragment; links within the page itself are left out. */
async function ownLinks(html: string, base: string, host: string) {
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

/**
 * A problem when the site answers 200 for a page that doesn't exist: a catch-all route, a soft 404. `unread` when the site
 * limited the checker instead of answering: whether a working link is one isn't known then.
 */
async function softNotFound(base: string): Promise<{ problem?: string; unread?: true }> {
  const url = resolve(MISSING, base)
  const { status, hops } = await probe(url)
  if (status === LIMITED) return { unread: true }
  if (status !== 200) return {}
  const after = hops.length ? ` after ${hops.length} redirects` : ''
  return { problem: `${pathOf(url)} answers 200${after}: a page that doesn't exist looks alive, so a broken link can't be told from a working one` }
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
  const limited = probes.filter(p => p.status === LIMITED)
  // a path on the asset's own origin, else the whole URL: http:// and the other host are part of the story
  const origin = new URL(ctx.asset.url as string).origin
  const shown = (url: string) => (new URL(url).origin === origin ? pathOf(url) : url)
  const soft = await softNotFound(ctx.asset.url as string)
  const gated = probes.filter(p => GATED.includes(p.status))
  const problems = probes.flatMap(({ url, status, hops }) => {
    const source = `(on ${from.get(url)})`
    if (status === 0) return [`${shown(url)} didn't answer ${source}`]
    if (status >= 400 && status !== LIMITED && !GATED.includes(status))
      return [`${shown(url)} → ${status}${hops.length ? ` after ${hops.length} redirects` : ''} ${source}`]
    if (hops.length >= LOOP) return [`${shown(url)} redirects ${LOOP} times or in a loop ${source}`]
    return []
  })
  const chains = probes
    .filter(({ status, hops }) => hops.length > MAX_HOPS && hops.length < LOOP && status < 400)
    .map(({ url, hops }) => `${shown(url)} → ${hops.map(shown).join(' → ')} (on ${from.get(url)})`)
  if (soft.problem) problems.unshift(soft.problem)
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
  const blind = soft.unread ? `the site rate-limited (429) the request for a page that doesn't exist, so whether it has soft 404s isn't known` : ''
  if (problems.length > 0) return { state: 'fail', evidence: `${some(problems)} (${sample})${blind && `; ${blind}`}${also}` }
  // a link the site didn't answer for may be a broken one: no pass rests on the others
  const unread = [
    limited.length &&
      `rate-limited (429): ${some(
        limited.map(p => shown(p.url)),
        3,
        ', ',
      )}`,
    blind,
  ]
    .filter(Boolean)
    .join('; ')
  if (unread) return { state: 'error', reason: 'refused', evidence: `the links aren't all known to lead somewhere: ${unread} (${sample})${also}` }
  // all behind a login or a firewall: none was judged
  if (gated.length === checked.length) return { state: 'error', reason: 'refused', evidence: `no internal link could be followed (${sample})${also}` }
  return { state: 'pass', evidence: `no link answers 4xx or 5xx or redirects past ${LOOP} hops (${sample})${also}` }
}
