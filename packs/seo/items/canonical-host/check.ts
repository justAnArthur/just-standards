import { lookup } from 'node:dns/promises'
import { type Context, get, type Outcome } from 'just-standards/sdk'
import { refusal, refused } from 'just-standards/sdk/firewall'

/** Permanent redirects: 308 is what Vercel and Next send, and a crawler reads it like a 301. */
const PERMANENT = [301, 308]
/** Google's crawlers follow up to 10 redirect hops. */
const LOOP = 10

// Second-level labels under which a registrable domain has three labels: example.co.uk, example.com.au.
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu'])

/** The host's other name, `www.` added or removed; undefined for a subdomain (`app.example.com`, `me.github.io`), which has none. */
export function otherHost(host: string) {
  if (host.startsWith('www.')) return host.slice(4)
  const labels = host.split('.')
  const apex = labels.length === 2 || (labels.length === 3 && SECOND_LEVEL.has(labels[1] as string))
  return apex ? `www.${host}` : undefined
}

/**
 * How many redirects an alias may take: one when it differs from the canonical origin in the host or the scheme alone; two when
 * it differs in both, since `http://example.com` → `https://example.com` → `https://www.example.com` is what HSTS preloading asks for.
 */
const allowedHops = (alias: URL, canonical: URL) => (alias.protocol !== canonical.protocol && alias.hostname !== canonical.hostname ? 2 : 1)

interface Hop {
  status: number
  location?: string
}

/** The redirects from `url` until one lands on `origin`, stopping after `limit + 1`; `error` when a request gets no answer. */
async function follow(url: string, origin: string, limit: number) {
  const chain: Hop[] = []
  let current = url
  while (chain.length <= limit) {
    let response: Response
    try {
      response = await get(current, { redirect: 'manual' })
    } catch (error) {
      return { chain, reached: false, error: `${current}: ${(error as Error).message}` }
    }
    await response.body?.cancel()
    const turnedAway = refused(response.status, response.headers) ? refusal(response) : undefined
    if (turnedAway) return { chain, reached: false, turnedAway: `${current}: ${turnedAway}` }
    const location = response.headers.get('location') ?? undefined
    chain.push({ status: response.status, location })
    if (response.status < 300 || response.status >= 400 || !location) return { chain, reached: false }
    current = new URL(location, current).href
    if (new URL(current).origin === origin) return { chain, reached: true }
  }
  return { chain, reached: false }
}

const show = (chain: Hop[]) => chain.map(hop => `${hop.status}${hop.location ? ` → ${hop.location}` : ''}`).join(', ')

/**
 * One problem with an alias, or a note when it reaches the canonical origin but not as Google prefers it (a temporary
 * redirect, a chain): both still land there, so they are reported to improve. Undefined when it is as it should be.
 */
async function judgeAlias(
  alias: string,
  canonical: URL,
): Promise<string | { dns: true; problem: string } | { note: string } | { refused: string } | undefined> {
  const limit = allowedHops(new URL(alias), canonical)
  const { chain, reached, error, turnedAway } = await follow(alias, canonical.origin, LOOP)
  if (turnedAway) return { refused: turnedAway }
  const first = chain[0]
  if (!first) {
    const host = new URL(alias).hostname
    const resolves = await lookup(host).then(
      () => true,
      () => false,
    )
    if (!resolves) return { dns: true, problem: `${host} does not resolve: add a DNS record for it and redirect it to ${canonical.origin}` }
    return `${alias} does not answer (${error?.replace(`${alias}: `, '')}): it should redirect to ${canonical.origin}`
  }
  if (first.status === 200) return `${alias} answers 200 as well as ${canonical.origin}: the same site on two hosts`
  if (!reached) return `${alias} does not reach ${canonical.origin}${error ? ` (${error})` : ''}: ${show(chain)}`
  const lost = await keepsPath(alias, canonical)
  if (lost) return lost
  if (chain.some(hop => !PERMANENT.includes(hop.status)))
    return { note: `${alias} redirects temporarily (${show(chain)}): 301 or 308 tell search engines the move is for good` }
  if (chain.length > limit) return { note: `${alias} takes ${chain.length} redirects to reach ${canonical.origin}: ${show(chain)}` }
}

/** A deep link with a query, as someone shared it on the other host: the redirect must land on the same path and query. */
export const DEEP = '/standards-check/deep-link?ref=shared'

/** A problem when the alias sends a deep link to the home page (or anywhere but its own path) on the canonical origin. */
async function keepsPath(alias: string, canonical: URL) {
  const deep = new URL(DEEP, alias).href
  const { chain, reached, turnedAway } = await follow(deep, canonical.origin, LOOP)
  if (turnedAway) return { refused: turnedAway }
  const last = chain.at(-1)?.location
  if (!reached || !last) return `${deep} does not reach ${canonical.origin}: ${show(chain)}`
  const landed = new URL(last, deep)
  if (`${landed.pathname}${landed.search}` !== DEEP) return `${deep} redirects to ${landed.href}: the path and query are lost on the way to ${canonical.origin}`
}

/**
 * `start`, after its redirects, lands on the one origin that answers 200 (the canonical one); every alias on another origin
 * reaches it through permanent redirects, in one hop (two when both the scheme and the host change).
 */
export async function judgeHosts(start: string, aliases: string[]): Promise<Outcome> {
  let landed: Response
  try {
    landed = await get(start)
  } catch (error) {
    return { state: 'error', evidence: `${start} did not answer (${(error as Error).message})` }
  }
  await landed.body?.cancel()
  const shut = refusal(landed, true)
  if (shut) return { state: 'error', reason: 'refused', evidence: `${start}: ${shut}` }
  if (landed.status >= 400) return { state: 'error', reason: 'unavailable', evidence: `${start} answered ${landed.status}` }
  if (landed.status !== 200) return { state: 'fail', evidence: `${start} answered ${landed.status}, so no host serves the site` }
  const canonical = new URL(landed.url || start)

  const others = aliases.filter(alias => new URL(alias).origin !== canonical.origin)
  const problems: string[] = []
  const notes: string[] = []
  // a host without DNS is named once, not once per scheme
  const unresolved = new Set<string>()
  const unread: string[] = []
  for (const alias of others) {
    const host = new URL(alias).hostname
    if (unresolved.has(host)) continue
    const judged = await judgeAlias(alias, canonical)
    if (typeof judged === 'string') problems.push(judged)
    else if (judged && 'refused' in judged) unread.push(judged.refused)
    else if (judged && 'dns' in judged) {
      unresolved.add(host)
      problems.push(judged.problem)
    } else if (judged) notes.push(judged.note)
  }
  const also = notes.length ? `; to improve: ${notes.join('; ')}` : ''
  if (problems.length > 0) return { state: 'fail', evidence: `${problems.join('; ')}${also}` }
  if (unread.length) return { state: 'error', reason: 'refused', evidence: `${unread.join('; ')}${also}` }
  const redirect = others.length === 1 ? 'redirects' : 'redirect'
  return { state: 'pass', evidence: `${canonical.href} answers 200; ${others.join(', ')} ${redirect} to it, keeping the path${also}` }
}

export default async function canonicalHost({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const { hostname, pathname, search } = new URL(asset.url)
  const hosts = [hostname, otherHost(hostname)].filter(host => host !== undefined)
  const urls = (scheme: string) => hosts.map(host => `${scheme}://${host}${pathname}${search}`)
  return judgeHosts(asset.url, [...urls('https'), ...urls('http')])
}
