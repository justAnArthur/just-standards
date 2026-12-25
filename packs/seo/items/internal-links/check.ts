import { aside, type Context, get, hostOf, type Outcome, pathOf, resolve, spread, whyUnanswered } from 'just-standards/sdk'
import { refused } from 'just-standards/sdk/firewall'
import { htmlPages, pool, some } from 'just-standards/sdk/seo'
import { anchorsOf } from 'just-standards/sdk/site'

const CHECKED = 100
const CONCURRENCY = 6
/** One redirect (a trailing slash, an old path) is fine; a chain on the site is reported. */
const MAX_HOPS = 1
/** Google's crawlers follow up to 10 redirect hops: past them, or in a loop, the link leads nowhere. */
const LOOP = 10
/** What a scan didn't ask the site for, which had answered 429 and wanted a longer wait than the scan has. */
const LIMITED = 429

interface Probe {
  url: string
  /** 0 without an answer; LIMITED also for a link the checker wasn't let ask for */
  status: number
  /** refused by the host (a login, a firewall): the page may well be there for its visitors */
  gated: boolean
  hops: string[]
}

/**
 * HEAD, and GET when HEAD answers an error: some servers don't implement HEAD, or answer it differently. A link that wasn't
 * asked for is one of many: it is counted as rate-limited, and the others are judged (`aside`).
 */
async function request(url: string): Promise<{ status: number; gated: boolean; location: string | null }> {
  try {
    const head = await aside(() => get(url, { method: 'HEAD', redirect: 'manual' }))
    if (head.status < 400 && !refused(head.status, head.headers)) return { status: head.status, gated: false, location: head.headers.get('location') }
  } catch {
    // HEAD failed or isn't allowed: try GET below
  }
  try {
    const response = await aside(() => get(url, { redirect: 'manual' }))
    await response.body?.cancel()
    const gated = response.status !== LIMITED && refused(response.status, response.headers)
    return { status: response.status, gated, location: response.headers.get('location') }
  } catch (error) {
    return { status: whyUnanswered(error) === 'refused' ? LIMITED : 0, gated: false, location: null }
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
    const { status, gated, location } = await request(current)
    if (status < 300 || status >= 400 || !location || hops.length >= LOOP) return { url, status, gated, hops }
    current = new URL(location, current).href
    hops.push(current)
    if (hostOf(current) !== host) return { url, status, gated, hops }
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

/** What a page that isn't there answers where a broken link shows. */
const GONE = [404, 410]

/**
 * A problem when the site answers 200 for a page that doesn't exist: a catch-all route, a soft 404. `unread` when it says
 * neither that nor that the page is missing (a limit, a refusal, an error, no answer): whether a link that works is one
 * isn't known then.
 */
async function softNotFound(base: string): Promise<{ problem?: string; unread?: { said: string; reason?: 'refused' | 'unavailable' } }> {
  const url = resolve(MISSING, base)
  const { status, gated, hops } = await probe(url)
  if (GONE.includes(status)) return {}
  // a challenge can carry 200: it says nothing of whether the page exists
  if (status !== 200 || gated) {
    const reason = status === LIMITED || gated ? 'refused' : status >= 500 ? 'unavailable' : undefined
    const said = status === LIMITED ? 'rate-limited (429)' : `${status || "didn't answer"}${gated && status === 200 ? ' with a challenge' : ''}`
    return { unread: { said, ...(reason ? { reason } : {}) } }
  }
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
  const gated = probes.filter(p => p.gated)
  const problems = probes.flatMap(({ url, status, gated, hops }) => {
    const source = `(on ${from.get(url)})`
    if (status === 0) return [`${shown(url)} didn't answer ${source}`]
    if (status >= 400 && status !== LIMITED && !gated) return [`${shown(url)} → ${status}${hops.length ? ` after ${hops.length} redirects` : ''} ${source}`]
    if (hops.length >= LOOP) return [`${shown(url)} redirects ${LOOP} times or in a loop ${source}`]
    return []
  })
  const chains = probes
    .filter(({ status, hops }) => hops.length > MAX_HOPS && hops.length < LOOP && status < 400)
    .map(({ url, hops }) => `${shown(url)} → ${hops.map(shown).join(' → ')} (on ${from.get(url)})`)
  if (soft.problem) problems.unshift(soft.problem)
  const notes = [chains.length && `${chains.length} links through a chain of redirects: ${some(chains, 2, '; ')}`].filter(Boolean)
  const also = notes.length ? `; to improve: ${notes.join('; ')}` : ''
  const behind = gated.length
    ? `${gated.length} of ${checked.length} links answered ${[...new Set(gated.map(p => p.status))].join(' or ')}, a login or a firewall: ${some(
        gated.map(p => `${shown(p.url)} (on ${from.get(p.url)})`),
        5,
        ', ',
      )}`
    : ''
  const sample = `${checked.length} of ${from.size} internal links on ${pages.length} pages checked${limited.length ? `, ${limited.length} rate-limited (429) and not judged` : ''}`
  const blind = soft.unread ? `the request for a page that doesn't exist: ${soft.unread.said}, not 404, so whether it has soft 404s isn't known` : ''
  if (problems.length > 0)
    return { state: 'fail', evidence: `${some(problems)} (${sample})${blind && `; ${blind}`}${behind && `; not judged: ${behind}`}${also}` }
  // most links gated is a site that shuts the checker out; a few are its login
  const shut = gated.length * 2 > checked.length
  // a link the site didn't let the checker follow may be a broken one: no pass rests on the others
  const unread = [
    limited.length &&
      `rate-limited (429): ${some(
        limited.map(p => shown(p.url)),
        3,
        ', ',
      )}`,
    shut && behind,
    blind,
  ]
    .filter(Boolean)
    .join('; ')
  const reason = limited.length || shut ? 'refused' : soft.unread?.reason
  if (unread)
    return {
      state: 'error',
      ...(reason ? { reason } : {}),
      evidence: `the links aren't all known to lead somewhere: ${unread} (${sample})${!shut && behind && `; ${behind}`}${also}`,
    }
  if (behind)
    return {
      state: 'manual',
      evidence: `sign in and check where these lead: ${behind}; no other link answers 4xx or 5xx or redirects past ${LOOP} hops (${sample})${also}`,
    }
  return { state: 'pass', evidence: `no link answers 4xx or 5xx or redirects past ${LOOP} hops (${sample})${also}` }
}
