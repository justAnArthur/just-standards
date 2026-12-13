import { type Context, get, type Outcome } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'
import { notServed } from '../../reach.ts'

const MAX_HOPS = 10
const REDIRECT = new Set([301, 302, 303, 307, 308])
/** The permanent redirects RFC 6797 §7.2 asks an HSTS host to answer http:// with ("such as status code 301"). */
const PERMANENT = new Set([301, 308])

/** Where `http://<host>/` leads: the hops it takes, and how it ends. */
export type Walk =
  | { end: 'https'; hops: string[]; temporary: string[] }
  | { end: 'not-served'; reason: string }
  | { end: 'http'; hops: string[]; status: number }
  | { end: 'challenged'; reason: string }
  | { end: 'loop'; hops: string[] }

/**
 * Follows `url`'s HTTP redirects one hop at a time until one reaches `https:`. An http:// address that provably serves
 * nothing (its host refuses the connection or has no address) is as safe as a redirect; any other failure, a timeout or
 * the checker's own network, throws: it says nothing about the site.
 */
export async function walk(url: string): Promise<Walk> {
  const hops = [url]
  const temporary: string[] = []
  let at = url
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    let response: Response
    try {
      response = await get(at, { redirect: 'manual' })
    } catch (error) {
      const reason = hop === 0 ? await notServed(at, error) : undefined
      if (reason) return { end: 'not-served', reason }
      throw error
    }
    await response.body?.cancel()
    // a refusal of the checker (401, 403, 429, a challenge) says nothing about whether http:// redirects
    const blocked = refusal(response)
    if (blocked) return { end: 'challenged', reason: `${at}: ${blocked}` }
    const location = response.headers.get('location')
    if (!REDIRECT.has(response.status) || !location) return { end: 'http', hops, status: response.status }
    if (!PERMANENT.has(response.status)) temporary.push(`${at} answers ${response.status}`)
    at = new URL(location, at).href
    hops.push(at)
    if (at.startsWith('https:')) return { end: 'https', hops, temporary }
  }
  return { end: 'loop', hops }
}

/** `http://<host>/` for the asset's host, and for its www or bare twin, the address people type either way. */
export function httpAddresses(url: string, port?: number) {
  const { hostname } = new URL(url)
  const twin = hostname.startsWith('www.') ? hostname.slice(4) : `www.${hostname}`
  const at = (host: string) => `http://${host}${port ? `:${port}` : ''}/`
  return { own: at(hostname), twin: hostname.split('.').length > 1 ? at(twin) : undefined }
}

const hostOf = (url: string) => new URL(url).hostname

/**
 * `http://` sends visitors to `https://` with a redirect, on the asset's host and on its www or bare twin when that
 * answers: no page is served over http, no hop leads back to http, and a meta refresh or script doesn't count.
 * `httpPort` is for tests; browsers use 80.
 */
export default async function httpsRedirect({ asset }: Context, httpPort?: number): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  if (new URL(asset.url).protocol !== 'https:') return { state: 'fail', evidence: `${asset.url} itself is http://, so there is no HTTPS to send visitors to` }
  const { own, twin } = httpAddresses(asset.url, httpPort)
  const problems: string[] = []
  const met: string[] = []
  const notes: string[] = []
  for (const address of [own, twin]) {
    if (!address) continue
    let result: Walk
    try {
      result = await walk(address)
    } catch (error) {
      return { state: 'error', evidence: `${address} couldn't be read (${(error as Error).message}), so whether it redirects is unknown` }
    }
    if (result.end === 'challenged') return { state: 'error', evidence: result.reason }
    if (result.end === 'not-served') {
      // the twin often has no DNS record at all; the asset's own host refusing port 80 is also fine
      met.push(`${address} is not served (${result.reason})`)
      continue
    }
    if (result.end === 'loop') problems.push(`${address} redirects ${MAX_HOPS} times without reaching https:// (${result.hops.slice(0, 3).join(' → ')}…)`)
    else if (result.end === 'http') {
      const where = result.hops.length > 1 ? `, after ${result.hops.slice(1).join(' → ')},` : ''
      problems.push(`${address}${where} answers ${result.status} over http:// instead of redirecting to https://`)
    } else {
      met.push(`${result.hops.join(' → ')}`)
      const secure = result.hops.at(-1) as string
      if (hostOf(secure) !== hostOf(address))
        notes.push(`${address} reaches HTTPS only on ${hostOf(secure)}, so the HSTS of ${hostOf(address)} is never set (the Observatory takes 5 points)`)
      else if (result.hops.length > 2) notes.push(`${address} takes ${result.hops.length - 2} http:// hop before HTTPS (the Observatory takes 10 points)`)
      // any redirect to https:// meets the item (the Observatory scores them alike); a permanent one is what RFC 6797 §7.2 and OWASP ask for
      for (const hop of result.temporary) notes.push(`${hop}, a temporary redirect: RFC 6797 §7.2 asks for a permanent one (301 or 308)`)
    }
  }
  if (problems.length > 0) return { state: 'fail', evidence: problems.join('; ') }
  return { state: 'pass', evidence: `${met.join('; ')}${notes.length ? `. To improve: ${notes.join('; ')}` : ''}` }
}
