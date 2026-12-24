import { type Context, type Outcome, timed } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'

const LIMIT_MS = 800
const RUNS = 3

interface Sample {
  ms: number
  status: number
  url: string
  /** the host's firewall answered instead of the site: its time says nothing about the site */
  challenge?: string
  /** The CDN's word for how it served the page (x-vercel-cache, cf-cache-status, x-cache), upper case. */
  cache?: string
  headers: string
}

/** Which CDN answered and how, from its headers: `x-vercel-cache: HIT, age 12, x-vercel-id iad1::fra1`. */
export function cacheOf(headers: Headers): { cache?: string; shown: string } {
  const named = ['x-vercel-cache', 'cf-cache-status', 'x-cache'].find(name => headers.has(name))
  const cache = named ? headers.get(named)!.split(/[\s,]/)[0]!.toUpperCase() : undefined
  // a Vercel id is the edge, the function's region if any, and a request id: the last part names nothing
  const id = headers.get('x-vercel-id')?.split('::').slice(0, -1).join('::')
  const age = headers.get('age')
  const shown = [named ? `${named}: ${cache}` : 'no cache header', age ? `age ${age}` : '', id ? `x-vercel-id ${id}` : ''].filter(Boolean).join(', ')
  return { ...(cache ? { cache } : {}), shown }
}

/** A CDN's answer that went to the origin: the busted request then measures the origin's own speed. */
const MISSED = /^(MISS|BYPASS|DYNAMIC|EXPIRED|REVALIDATED)$/

/**
 * Time from sending the request to the response's headers, redirects included: the first byte a browser gets. The
 * clock starts after the request's turn in the checker's queue for the site, so waiting behind other checks isn't counted.
 */
async function firstByte(url: string): Promise<Sample> {
  const { response, ms } = await timed(url)
  await response.body?.cancel()
  const { cache, shown } = cacheOf(response.headers)
  const challenge = refusal(response, true)
  return { ms, status: response.status, url: response.url || url, ...(cache ? { cache } : {}), ...(challenge ? { challenge } : {}), headers: shown }
}

/** What the busted request measured: the origin only when the CDN says it missed. */
const bustedLabel = (sample: Sample) =>
  sample.cache && MISSED.test(sample.cache) ? 'uncached' : `cache-busted (still ${sample.cache ?? 'unknown: no cache header'})`

/**
 * The home page's first byte, three ways, each within 800 ms: the first request, cold (a cold edge cache or a
 * function's cold start, what the first visitor after a quiet spell waits); the median of the three after it, warm; and
 * a request with a query the CDN hasn't seen, the origin's own speed.
 */
export default async function ttfb({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const runs: Sample[] = []
  let cold: Sample
  try {
    cold = await firstByte(asset.url)
    // one after another, so they don't compete with each other
    for (let i = 0; i < RUNS; i++) runs.push(await firstByte(asset.url))
  } catch (error) {
    return { state: 'error', evidence: `${asset.url} did not respond: ${(error as Error).message}` }
  }
  // A cache-busting query: what a visitor gets when the CDN has no copy, unless the CDN ignores the query
  const busted = new URL(asset.url)
  busted.searchParams.set('_std', String(Date.now()))
  let origin: Sample
  try {
    origin = await firstByte(busted.href)
  } catch (error) {
    return { state: 'error', evidence: `${busted.href} did not respond: ${(error as Error).message}` }
  }
  const last = runs.at(-1)!
  const turnedAway = [cold, ...runs, origin].find(sample => sample.challenge)
  if (turnedAway) return { state: 'error', reason: 'refused', evidence: `${turnedAway.url}: ${turnedAway.challenge}` }
  if (last.status >= 500) return { state: 'error', reason: 'unavailable', evidence: `${last.url} answered ${last.status} (${last.headers})` }
  if (last.status !== 200) return { state: 'fail', evidence: `${last.url} answered ${last.status} (${last.headers})` }
  const times = runs.map(run => Math.round(run.ms)).sort((a, b) => a - b)
  const median = times[Math.floor(times.length / 2)]!
  const where = `${last.url}${last.url.replace(/\/$/, '') === asset.url.replace(/\/$/, '') ? '' : ` (from ${asset.url})`}`
  const first = `${Math.round(cold.ms)} ms cold (${cold.headers})`
  const warm = `median ${median} ms of ${times.join(', ')} ms warm (${last.headers})`
  const label = bustedLabel(origin)
  const second = `${Math.round(origin.ms)} ms ${label} (${origin.headers})`
  const all = `${first}; ${warm}; ${second}`
  if (cold.ms > LIMIT_MS)
    return {
      state: 'fail',
      evidence: `${where}: the first request's first byte took ${first}, over ${LIMIT_MS} ms: a cold start or a cold cache is a visitor's wait too (${warm}; ${second})`,
    }
  if (median > LIMIT_MS) return { state: 'fail', evidence: `${where}: first byte after ${warm}, over ${LIMIT_MS} ms; ${first}; ${second}` }
  if (origin.ms > LIMIT_MS) {
    const why = label === 'uncached' ? 'the cache hides a slow origin' : `the ${label} request is slow`
    return { state: 'fail', evidence: `${where}: first byte after ${second}, over ${LIMIT_MS} ms: ${why} (${first}; ${warm})` }
  }
  return { state: 'pass', evidence: `${where}: first byte after ${all}` }
}
