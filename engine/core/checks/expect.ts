import type { CouldntMeasureReason, Follow, ValueAssertion } from '../workspace/index.ts'
import {
  assertPublic,
  ExcludedHostError,
  excluding,
  isExcluded,
  guarding,
  guardProxy,
  imageSize,
  KIND_OF,
  nothingListens,
  PrivateAddressError,
  REFUSED_HEADER,
  refusedByGuard,
  shownOn,
  sniff,
  Unverifiable,
  videoInfo,
} from './web/index.ts'
import { env } from '../env/index.ts'
import { blanked, blankedResponse, bypassFor, bypassNow, carrier, hasCarried, inBypass, twin } from './bypass.ts'
import { ASKS, aside, jittered, noteExcluded, noteLimited, noteWithheld, pause, quietly, runMemory, scanRun } from './scan-run.ts'

/** The name every request of the checker sends (env `STANDARDS_CHECKER`): a host lets it through, or keeps it out, by this text. */
export const checker = () => env().STANDARDS_CHECKER

/** A user agent that isn't the checker's own (a browser's, a crawler's), with the checker's name after it. */
export const withChecker = (userAgent: string) => `${userAgent}; ${checker()}`

const extraHeaders = new Map<string, Record<string, string>>()

/** Headers `get` sends with every request to `origin`, such as a preview deployment's protection bypass. */
export function authorize(origin: string, headers: Record<string, string>) {
  extraHeaders.set(new URL(origin).origin, headers)
}

/** The header a site owner's firewall rule bypasses its challenge for: its value is the asset's own `check_bypass` secret. */
export const CHECK_HEADER = 'x-standards-check'
/**
 * Vercel's Protection Bypass for Automation header: a Vercel-hosted site whose project's automation bypass secret is the
 * same value lets the checker past its deployment protection and platform challenges, which a WAF rule can't skip.
 */
export const VERCEL_BYPASS_HEADER = 'x-vercel-protection-bypass'

/**
 * The origins of the sites being checked, each with its own bypass secret if its asset names one: only that origin
 * gets it, never another checked site, PageSpeed, W3C, npm or a third party.
 */
const sites = new Map<string, string | undefined>()

/**
 * Marks the origin of `url`, with and without `www.`, as a checked site's: with `secret` (its asset's `check_bypass`),
 * requests to it carry CHECK_HEADER. A site marked again without a secret keeps the one it has: another asset at the
 * same address (a repo's homepage) doesn't take a website's away mid-run. An empty secret is none.
 */
export function checkedSite(url: string, secret?: string) {
  let origin: string
  try {
    origin = new URL(url).origin
  } catch {
    return
  }
  if (!/^https?:/.test(origin)) return
  for (const at of [origin, twin(origin)]) sites.set(at, secret ?? sites.get(at))
}

/**
 * The extra headers a request to `url` carries: what `authorize` set for its origin and, on a checked site with a
 * bypass secret, CHECK_HEADER (unless `token` is false: the browser's subresources, whose redirects it can't see before
 * they are followed). In a scan the secret is the scan's own (`withBypass`), never one the process knows from a workspace.
 */
export function headersFor(url: string, { token = true } = {}) {
  let origin: string
  try {
    origin = new URL(url).origin
  } catch {
    return undefined
  }
  const value = !token ? undefined : inBypass() ? bypassFor(origin) : sites.get(origin)
  const extra = extraHeaders.get(origin)
  if (!value) return extra
  return { [CHECK_HEADER]: value, [VERCEL_BYPASS_HEADER]: value, ...extra }
}

/** While a preview is checked: production origins (with and without `www.`) → the preview's origin. */
const aliases = new Map<string, string>()
const previews = new Set<string>()

/**
 * Serves `production` from `preview` until `unalias`: `get` fetches a production URL (from a sitemap, a canonical, an
 * og:image) from the preview instead, and `sameUrl` takes the two for one. Returns the undo.
 */
export function alias(production: string, preview: string) {
  const from = new URL(production).origin
  const to = new URL(preview).origin
  for (const origin of [from, twin(from)]) aliases.set(origin, to)
  previews.add(to)
  return () => {
    for (const origin of [from, twin(from)]) aliases.delete(origin)
    previews.delete(to)
  }
}

/**
 * Whether any request is redirected to a preview or carries extra headers: the browser then routes every request through
 * `local` and `headersFor`. A scan's own secret isn't counted: the browser adds it another way (`carryBypass`).
 */
export const rewriting = () => aliases.size > 0 || extraHeaders.size > 0 || (!inBypass() && [...sites.values()].some(Boolean))

/** Whether `url` is on a preview being checked: previews send `x-robots-tag: noindex` of their own. */
export const isPreview = (url: string) => {
  try {
    return previews.has(new URL(url).origin)
  } catch {
    return false
  }
}

/** A production URL as the preview being checked serves it; any other URL as it is. */
export function local(url: string) {
  try {
    const parsed = new URL(url)
    const to = aliases.get(parsed.origin)
    return to ? `${to}${parsed.pathname}${parsed.search}${parsed.hash}` : url
  } catch {
    return url
  }
}

/** A checked site's own origin (or the preview standing in for it): the one the checks crawl, and must be polite to. */
const isSite = (origin: string) => sites.has(origin) || previews.has(origin)

/**
 * At most this many requests to one origin at a time, across every check of the process: a burst reads as an attack to a
 * site's firewall. A checked site gets STANDARDS_PER_SITE, any other host (PageSpeed, npm, OSV) STANDARDS_PER_ORIGIN.
 */
const limitOf = (origin: string) => (isSite(origin) ? env().STANDARDS_PER_SITE : env().STANDARDS_PER_ORIGIN)
const queues = new Map<string, { active: number; waiting: (() => void)[] }>()

/** A turn at the origin, after those already waiting for one, or `ahead` of them. Throws `signal`'s reason, and waits no more, once it ends. */
async function slot(origin: string, ahead = false, signal?: AbortSignal | null) {
  signal?.throwIfAborted()
  const queue = queues.get(origin) ?? { active: 0, waiting: [] }
  queues.set(origin, queue)
  // a finished request hands its turn to the next waiting one, so no newcomer takes it in between
  if (queue.active >= limitOf(origin)) {
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const leave = () => {
      const at = queue.waiting.indexOf(resolve)
      // one that was given its turn meanwhile has to give it back itself
      if (at < 0) return
      queue.waiting.splice(at, 1)
      reject(signal?.reason)
    }
    if (ahead) queue.waiting.unshift(resolve)
    else queue.waiting.push(resolve)
    signal?.addEventListener('abort', leave, { once: true })
    await promise.finally(() => signal?.removeEventListener('abort', leave))
  } else queue.active++
  return () => {
    const next = queue.waiting.shift()
    if (next) next()
    else queue.active--
  }
}

/** When the next request to each checked site may start. */
const nextStart = new Map<string, number>()

/** Waits until a request to `origin` may start: requests to a checked site start STANDARDS_SITE_GAP_MS apart, jittered. */
async function paced(origin: string, signal = scanRun()?.signal) {
  const gap = env().STANDARDS_SITE_GAP_MS
  if (!gap || !isSite(origin)) return
  const now = Date.now()
  const at = Math.max(now, nextStart.get(origin) ?? 0)
  nextStart.set(origin, at + jittered(gap))
  if (at > now) await pause(at - now, signal)
}

/**
 * In a scan, a page's turn at the site, shared with the requests: what loads at once stays at STANDARDS_PER_SITE, pages
 * and requests together, however the lanes overlap. Ahead of waiting requests: pages are what a scan waits for. Returns
 * what gives the turn back, once the page has loaded.
 */
export async function pageTurn(url: string) {
  const { origin } = new URL(local(url))
  const release = await slot(origin, true)
  await scanRun()?.backoff.over()
  await paced(origin)
  let held = true
  return () => {
    if (held) release()
    held = false
  }
}

/** The statuses hosts are known to refuse a client with: 454 and 455 from a shared host, 466 seen from one. */
const HOST_REFUSALS = new Set([401, 403, 429, 454, 455, 466])
/** Refusals of ModSecurity and AWS WAF that a site's own code answers by mistake too: read as one only under the wide rule. */
const WIDE_REFUSALS = new Set([405, 406])

/** What a firewall (Vercel, Cloudflare, AWS WAF) marked its own answer as, rather than the site's: `challenge`, `deny`, …; undefined for the site's. */
export const mitigation = (headers?: Pick<Headers, 'get'>) =>
  headers?.get('x-vercel-mitigated') ?? headers?.get('cf-mitigated') ?? headers?.get('x-amzn-waf-action') ?? undefined

/** Which firewall marked the answer as its challenge; undefined for the site's own answer. */
export function challengedBy(headers: Pick<Headers, 'get'>) {
  if (headers.get('x-vercel-mitigated') === 'challenge') return "Vercel's firewall"
  if (headers.get('cf-mitigated') === 'challenge') return 'Cloudflare'
  if (['challenge', 'captcha'].includes(headers.get('x-amzn-waf-action') ?? '')) return 'AWS WAF'
}

/** An answer a firewall marks as its challenge rather than the site's, whatever its status. */
export const challengeMarked = (headers?: Pick<Headers, 'get'>) => !!headers && challengedBy(headers) !== undefined

/**
 * Whether an answer is a refusal hosts are known to give: a firewall's marked challenge or HOST_REFUSALS, and with `wide`
 * (see `answerOf`) 405 and 406. The guard's own refusal (its proxy's 403, marked REFUSED_HEADER) is never the host's.
 */
export function knownRefusal(status: number, headers?: Pick<Headers, 'get'>, wide = false) {
  if (headers?.get(REFUSED_HEADER)) return false
  return challengeMarked(headers) || HOST_REFUSALS.has(status) || (wide && WIDE_REFUSALS.has(status))
}

/** What an answer is: the guard's own refusal, the host's, a server that didn't serve, a page that isn't there, or a page. */
export type Answer = 'guarded' | 'refused' | 'unavailable' | 'missing' | 'page'

/**
 * What `status` and `headers` come to; the one place that decides it. Only a known refusal is one (`knownRefusal`); `wide`,
 * for the home page and for any answer of a site whose home page was refused, takes 405 and 406 for one too. Any other
 * error status, unknown 4xx and anything over 599 included, is the site's own answer; 5xx and none are the server not serving.
 */
export function answerOf(status: number, headers?: Pick<Headers, 'get'>, { wide = false } = {}): Answer {
  if (headers?.get(REFUSED_HEADER)) return 'guarded'
  if (knownRefusal(status, headers, wide)) return 'refused'
  if (status === 0 || (status >= 500 && status <= 599)) return 'unavailable'
  return status === 404 || status === 410 ? 'missing' : 'page'
}

/**
 * Why a check couldn't read a home page that answered `status`, to spread into its error: `refused` where the answer is a
 * refusal, `unavailable` for any other error status or no answer; none for the guard's own refusal or a served page.
 */
export function unreadReason({ status, headers }: { status: number; headers?: Pick<Headers, 'get'> }) {
  const answer = answerOf(status, headers, { wide: true })
  if (answer === 'guarded') return {}
  if (answer === 'refused') return { reason: 'refused' as const }
  return status === 0 || status >= 400 ? { reason: 'unavailable' as const } : {}
}

/**
 * The bot protection that says, in a header of its own, that it answered instead of the site: Vercel's or Cloudflare's
 * mitigation header (a challenge or a deny), DataDome's challenge id, Sucuri's block. Undefined otherwise, the site's own
 * 403 behind a CDN included: a CDN's server header says only what the answer was served through.
 */
export function firewallOf(headers: Pick<Headers, 'get'>) {
  if (headers.get('x-vercel-mitigated')) return "Vercel's firewall"
  if (headers.get('cf-mitigated')) return 'Cloudflare'
  if (headers.get('x-datadome-cid')) return 'DataDome'
  if (headers.get('x-sucuri-block')) return 'Sucuri'
}

/**
 * Whether a firewall may have let the checker in at `url` for a site's bypass secret (CHECK_HEADER): requests there carry it, or
 * one asked for there carried it on a hop it was redirected to (`http://` to the site's `https://`, one site to another). The
 * second is known only once it was asked for, so a check asks this after its requests.
 */
export const bypassed = (url: string) => !!headersFor(url)?.[CHECK_HEADER] || hasCarried(url) || hasCarried(local(url))

/**
 * Whether the host refused the checker instead of answering for the page (`answerOf`): nothing of the page was read, so a
 * check can't say it is met or not met.
 */
export const refused = (status: number, headers?: Pick<Headers, 'get'>, wide = false) => answerOf(status, headers, { wide }) === 'refused'

/**
 * Whether `response`, the answer for `url` of the site whose home page is `home`, refuses the checker. A 4xx that only the
 * home page is read that widely for counts once the home page itself is refused, which is then asked for.
 */
export async function refusedAt({ status, headers }: Pick<Response, 'status' | 'headers'>, url: string, home: string) {
  if (refused(status, headers)) return true
  if (!refused(status, headers, true)) return false
  if (sameUrl(url, home)) return true
  const door = await get(home)
  await door.body?.cancel()
  return refused(door.status, door.headers, true)
}

/**
 * A firewall turning the checker away for now, worth asking once more later: a 429, or a marked challenge. Any other
 * refusal is the host's final answer (a /.git a server denies, a shared host's 466): never asked again.
 */
export function turnedAway(response: Pick<Response, 'status' | 'headers'>) {
  return response.status === 429 || challengeMarked(response.headers)
}

/** How long to wait before asking again: the site's Retry-After (up to 30 s), else STANDARDS_RETRY_MS, jittered. */
function backoffOf(response: Response) {
  const seconds = Number(response.headers.get('retry-after'))
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds, 30) * 1000
  return jittered(env().STANDARDS_RETRY_MS)
}

/** Answers that were asked a second time (or whose site already turned a second ask away), by their headers. */
const retriedHeaders = new WeakSet<Headers>()
/** Sites that turned the checker away even when asked again: asking each of their pages twice would only add waiting. */
const stillTurnedAway = new Set<string>()

/** Whether an answer with these headers was asked for again after a firewall turned the checker away. */
export const wasRetried = (headers: Headers) => retriedHeaders.has(headers)

/**
 * Fetches `url` as `get` does, and times it: `ms` runs from when the request is sent, after its turn in the origin's
 * queue and its pacing, to its response's headers (redirects included). A checked site that turns the checker away
 * (`turnedAway`) is asked once more, after a backoff; that second answer is the one returned. Always a request of its
 * own, never an answer another check got; in a scan, no page of the site loads beside it.
 */
export async function timed(url: string, init: RequestInit = {}) {
  // page loads wait for the timing, so in a scan it doesn't wait behind every request of the other checks
  const ahead = await quietly()
  return request(url, init, { ahead })
}

/** A request a scan didn't send: the site had refused it, or refuses everything, for longer than the scan can wait. It is no answer. */
export class Withheld extends Error {
  constructor(readonly url: string) {
    super(`${url} wasn't asked for again: the site had answered 429, and refuses the checker for longer than the scan can wait`)
  }
}

/** Whether the scanned page is refused still, asked once more. */
async function stillRefused(page: string) {
  const { origin } = new URL(page)
  const release = await slot(origin, true)
  try {
    await scanRun()?.backoff.over()
    await paced(origin)
    const response = await send(page, {})
    await response.body?.cancel()
    return response.status === 429
  } finally {
    release()
  }
}

/** A signal that ends with the first of these to end. */
const either = (...signals: (AbortSignal | null | undefined)[]) => {
  const given = signals.filter(one => !!one)
  return given.length > 1 ? AbortSignal.any(given) : given[0]
}

/** Waits for work the checks share; throws `signal`'s reason once it ends, while the work goes on for the others. */
async function orGivenUp(shared: Promise<void>, signal?: AbortSignal | null) {
  if (!signal) return shared
  const { promise, reject } = Promise.withResolvers<never>()
  const leave = () => reject(signal.reason)
  signal.addEventListener('abort', leave, { once: true })
  if (signal.aborted) leave()
  await Promise.race([shared, promise]).finally(() => signal.removeEventListener('abort', leave))
}

/** Sends a request in its turn; `page` when it reads a page of the site, whose refusal may be the site's. */
async function request(url: string, init: RequestInit, { ahead = false, page = false } = {}): Promise<{ response: Response; ms: number }> {
  const target = local(url)
  const origin = new URL(target).origin
  const method = (init.method ?? 'GET').toUpperCase()
  const retryable = isSite(origin) && (method === 'GET' || method === 'HEAD')
  const run = scanRun()
  const ended = either(run?.signal, init.signal)
  const backoff = run?.backoff.covers(target) ? run.backoff : undefined
  const asksForPage = page || !!backoff?.isScannedPage(target)
  // asked under another name (a crawler's, a phone's), the question is what that name gets: always asked, and no word on the site
  const own = !new Headers(init.headers).has('user-agent')
  const read = `${method} ${target}`
  /** the scan's wait this request was sent again after */
  let waited: ReturnType<NonNullable<typeof backoff>['wait']>
  for (let attempt = 0; ; attempt++) {
    run?.signal?.throwIfAborted()
    const release = await slot(origin, ahead, init.signal)
    let response: Response
    let ms: number
    try {
      await backoff?.over(ended)
      // a wait the caller ended is its own reason, whatever became of the site meanwhile
      init.signal?.throwIfAborted()
      if (own && backoff?.withholds('requests', read)) {
        noteWithheld(target)
        throw marked(new Withheld(target), 'refused')
      }
      await paced(origin, ended)
      const started = performance.now()
      try {
        response = await send(target, init)
      } catch (error) {
        if (error instanceof ExcludedHostError) noteExcluded()
        // the site's own doing, never the scan's time running out
        if (backoff && !run?.signal?.aborted) {
          if ((error as { name?: string }).name === 'TimeoutError') run!.site.timedOut()
          else if (dropped(error)) run!.site.dropped()
        }
        throw error
      }
      ms = performance.now() - started
      if (backoff) run!.site.answered(ms)
    } finally {
      release()
    }
    // a scan waits for the site in both its lanes, then asks again; a 429 of another host it redirected to is that host's
    if (backoff?.covers(response.url || target)) {
      const limited = response.status === 429
      if (waited && !asksForPage) backoff.waited(waited, limited)
      if (limited) {
        waited = retryable && attempt + 1 < ASKS ? backoff.wait(response.headers, asksForPage, attempt) : undefined
        if (waited) {
          await response.body?.cancel()
          // it has waited for its turn already
          ahead = true
          continue
        }
        if (attempt > 0) retriedHeaders.add(response.headers)
        noteLimited()
        const refusal = { url: target, headers: response.headers, page: asksForPage, asked: attempt + 1 }
        if (retryable && own && backoff.refuse('requests', read, refusal))
          await orGivenUp(
            backoff.confirm('requests', () => stillRefused(backoff.url)),
            init.signal,
          )
        return { response, ms }
      }
      if (own) backoff.answered('requests')
    }
    if (!retryable || !turnedAway(response)) {
      // any answer that isn't a turn-away (a page, a 404, a plain 403 on /.env) clears it: a later challenge is asked again
      if (retryable) stillTurnedAway.delete(origin)
      return { response, ms }
    }
    if (attempt > 0 || stillTurnedAway.has(origin)) {
      if (attempt > 0) stillTurnedAway.add(origin)
      retriedHeaders.add(response.headers)
      return { response, ms }
    }
    await response.body?.cancel()
    await pause(backoffOf(response), ended)
  }
}

/** What a connection the site closed, reset or refused fails with: the site's server, never our resolver or the guard. */
const DROPPED = new Set(['ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'EPIPE', 'ConnectionClosed', 'ConnectionRefused'])

/** Whether a request failed because the site closed, reset or refused its connection (an error's `cause` followed). */
function dropped(error: unknown) {
  if (whyUnanswered(error) !== 'unavailable') return false
  for (let depth = 0; depth < 5 && typeof error === 'object' && error !== null; depth++) {
    if (DROPPED.has(String((error as { code?: unknown }).code))) return true
    error = (error as { cause?: unknown }).cause
  }
  return false
}

/** Errors `get` and `timed` threw for a request the site didn't answer for, with why (`whyUnanswered`). */
const unanswered = new WeakMap<object, CouldntMeasureReason>()

/** `error`, marked as a request the site didn't answer for, for `reason`. */
function marked<E>(error: E, reason: CouldntMeasureReason): E {
  if (typeof error === 'object' && error !== null) unanswered.set(error, reason)
  return error
}

/**
 * Why `get` or `timed` threw, as a couldn't-measure reason: `unavailable` when the site didn't answer (fetch failed: a
 * network error, a timeout; endless redirects; a name that doesn't exist), `refused` for a deployment behind Vercel's
 * sign-in and for what a scan didn't ask the site for again (`Withheld`), `excluded` for a request that led to a host the checker
 * was told to leave alone; an error's `cause` is followed. Undefined for
 * anything else the engine can't pin on the site: the guard refusing a private address (by its lookup or its proxy) and
 * our own resolver failing for a moment included.
 */
export function whyUnanswered(error: unknown): CouldntMeasureReason | undefined {
  // an error that wraps another (`new Error(…, { cause })`) says why its cause does: followed a few levels, no further
  for (let depth = 0; depth < 5 && typeof error === 'object' && error !== null; depth++) {
    if (error instanceof PrivateAddressError) return error.address === 'no address' ? 'unavailable' : undefined
    if (error instanceof ExcludedHostError) return 'excluded'
    const reason = unanswered.get(error)
    if (reason) return reason
    error = (error as { cause?: unknown }).cause
  }
  return undefined
}

/**
 * Whether a lookup or fetch error is the site's: its name doesn't exist (ENOTFOUND), or it didn't answer. A temporary
 * failure of our own resolver (EAI_AGAIN) and the guard's proxy refusing a host (a failed tunnel to a host it just
 * refused) are the checker's, never the site's.
 */
export function sitesFault(error: unknown, url: string) {
  const { code } = (error ?? {}) as { code?: string }
  if (code === 'EAI_AGAIN') return false
  if (code === 'ERR_PROXY_TUNNEL' && refusedByGuard(url)) {
    guarded(error)
    return false
  }
  return true
}

/** Errors that are the private-address guard refusing a request: its proxy's 403, or a tunnel it refused. */
const guardRefusals = new WeakSet<object>()

function guarded<E>(error: E): E {
  if (typeof error === 'object' && error !== null) guardRefusals.add(error)
  return error
}

/**
 * Whether `error` is the private-address guard refusing the request (its lookup, its proxy's 403, a tunnel it refused),
 * an error's `cause` followed: the checker's own rule, which says nothing about the site and gives it no reason.
 */
export function refusedByTheGuard(error: unknown): boolean {
  for (let depth = 0; depth < 5 && typeof error === 'object' && error !== null; depth++) {
    if (error instanceof PrivateAddressError) return error.address !== 'no address'
    if (guardRefusals.has(error)) return true
    error = (error as { cause?: unknown }).cause
  }
  return false
}

/** `{ reason }` to spread into an outcome, or nothing when the reason isn't known. */
export const reasonOf = (reason: CouldntMeasureReason | undefined) => (reason ? { reason } : {})

/** What a request may set and still be the same read for every check that sends it. */
const SHAREABLE = new Set(['method', 'headers', 'redirect'])

/**
 * What names a read that checks can share: a GET's URL, headers (with their values) and redirect mode; undefined for any
 * other request. Following redirects or not, the request sent is the same: an answer that is no redirect is also the
 * answer to the read in the other mode (`twin`).
 */
function readOf(url: string, init: RequestInit) {
  const set = Object.entries(init).filter(([, value]) => value !== undefined)
  if ((init.method ?? 'GET').toUpperCase() !== 'GET' || !set.every(([name]) => SHAREABLE.has(name))) return undefined
  const target = new URL(local(url))
  target.hash = ''
  const mode = init.redirect ?? 'follow'
  const key = (redirect: string) => JSON.stringify([target.href, redirect, [...new Headers(init.headers)]])
  const direct = ({ status, url }: Pick<Response, 'status' | 'url'>) => (status < 300 || status >= 400) && url === target.href
  return { key: key(mode), ...(mode === 'error' ? {} : { twin: { key: key(mode === 'follow' ? 'manual' : 'follow'), holds: direct } }) }
}

/** An answer of the site's own that asking again would give again: not a refusal, a firewall's, or a server error. */
const lasting = ({ status, headers }: Response) => status < 500 && !refused(status, headers) && !mitigation(headers)

/**
 * The response, as sent. Within one anonymous scan, an identical read (the same GET: URL and headers) is sent
 * once and each check gets the answer as a response of its own; `cache: 'no-store'` asks for a request of its own,
 * for a check whose measure is the answer being fresh (its cookies, its cache headers, a comparison of two answers).
 * `signal` ends the request, in its wait for a turn at the site and in its body too: `get` throws the signal's reason, which says
 * nothing about the site (`whyUnanswered` is undefined). A request with one is its own.
 * Outside a scan every call is a request. In one, a URL the site refused for longer than the scan can wait isn't asked for
 * again: `get` throws (`Withheld`, `whyUnanswered` says `refused`), and the check couldn't be measured (`heard`).
 */
export const get = (url: string, init: RequestInit = {}) => reading(url, init, false)

/**
 * `get` for a page of the checked site, as the crawl reads it: several of them refused may mean the site refuses the checker. An
 * answer is shared as `get`'s are. `signal` ends a request this sends; a check that waited for its answer then asks for itself. Where
 * another check is already asking for the page, this waits for that answer, however `signal` ends: the caller stops waiting itself.
 */
export const getPage = (url: string, signal?: AbortSignal) => reading(url, {}, true, signal)

const led = runMemory<boolean>()

/**
 * Whether the asset's page at `url` leads to a host the checker was told to leave alone, asked once per run: then no check of that site is
 * run. Any other answer, or none, is each check's own to read. Nothing is asked without such hosts.
 */
export async function leadsToExcluded(url: string): Promise<boolean> {
  if (!excluding()) return false
  const leads = await led(url, () =>
    aside(async () => {
      try {
        await (await get(url)).body?.cancel()
      } catch (error) {
        return whyUnanswered(error) === 'excluded'
      }
      return false
    }),
  )
  if (leads) noteExcluded()
  return leads
}

/** Whether `url` is of a host the checker was told to leave alone. */
export const leftAlone = (url: string) => URL.canParse(url) && isExcluded(new URL(url).hostname)

/** Whether a service may be given an address; `reason` where it may not, and why is known. */
export interface Clear {
  clear: boolean
  reason?: CouldntMeasureReason
}

/**
 * Whether a service that visits `url` itself, and follows it anywhere, may be asked: always without hosts to leave alone; with them, only
 * once `url` has answered us, all its redirects followed here, or nothing listens there. One that refused us, failed or didn't answer may
 * lead others anywhere.
 */
export async function clearToVisit(url: string): Promise<Clear> {
  if (!excluding()) return { clear: true }
  const asked = Date.now()
  try {
    const { status, headers, body } = await get(url)
    await body?.cancel()
    return clearOf(status, headers)
  } catch (error) {
    if (connectionRefused(error) || nothingListens(url, asked)) return { clear: true }
    return { clear: false, ...reasonOf(whyUnanswered(error)) }
  }
}

/** What an answer to us says of where others are led: the site's own page, one that isn't there included, says it all. */
export function clearOf(status: number, headers?: Pick<Headers, 'get'>): Clear {
  const answer = answerOf(status, headers)
  return answer === 'page' || answer === 'missing' ? { clear: true } : { clear: false, ...unreadReason({ status, headers }) }
}

/** Whether no server is there, said by the connection itself; behind the guard's proxy, `nothingListens` says it. */
const connectionRefused = (error: unknown) => ['ConnectionRefused', 'ECONNREFUSED'].includes(String((error as { code?: unknown } | null)?.code))

async function reading(url: string, { cache, ...init }: RequestInit, page: boolean, signal?: AbortSignal) {
  const read = cache === 'no-store' ? undefined : readOf(url, init)
  const run = scanRun()
  const send = () => ask(url, signal ? { ...init, signal } : init, page)
  return run && read ? run.answers.share(read, send, lasting) : send()
}

/**
 * One request and its response. A checked site's page that follows its redirects to Vercel's sign-in throws: the checks
 * would grade the sign-in page, not the site. A request that handles redirects itself (`redirect: 'manual'`) sees the 3xx.
 */
async function ask(url: string, init: RequestInit, page: boolean) {
  const { response } = await request(url, init, { page })
  if ((init.redirect ?? 'follow') === 'follow' && isSite(new URL(local(url)).origin) && VERCEL_LOGIN.test(response.url)) {
    await response.body?.cancel()
    throw marked(
      new Error(
        `${url} is behind Vercel Deployment Protection: the checks would grade its sign-in page; give them a protection bypass or check the public domain`,
      ),
      'refused',
    )
  }
  return response
}

/** Where a deployment behind Vercel's protection sends a visitor without access. */
const VERCEL_LOGIN = /^https:\/\/vercel\.com\/(sso-api|login|sso)(\/|\?|$)/

const REDIRECTS = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 20

/** Where a response to `from` redirects, if it does. */
function redirectTarget(from: string, status: number, location: string | null) {
  if (!REDIRECTS.has(status) || !location) return undefined
  try {
    return new URL(location, from).href
  } catch {
    return undefined
  }
}

/**
 * The guard on one hop (R7): its host is resolved again (a redirect may name a new one, or the same name may now answer
 * with another address) and refused when private; the request then goes through the guard's proxy, which connects only
 * to the address it checked. Off only where STANDARDS_PRIVATE_HOSTS is `*` (local tests).
 */
async function guardedHop(url: string) {
  if (!guarding()) return {}
  await assertPublic(url)
  if (url.startsWith('data:')) return {}
  return { proxy: await guardProxy() }
}

/** A refusal from the guard's proxy (the host answered differently on its second lookup), thrown as the error it is. */
async function guardRefusal(response: Response) {
  const rule = response.headers.get(REFUSED_HEADER)
  if (response.status !== 403 || !rule) return response
  if (rule === 'excluded') throw new ExcludedHostError()
  throw guarded(new Error((await response.text()).trim()))
}

const CREDENTIALS = ['authorization', 'cookie', 'proxy-authorization']
const hasCredentials = (headers: RequestInit['headers']) => CREDENTIALS.some(name => new Headers(headers).has(name))
const withoutCredentials = (headers: RequestInit['headers']) => Object.fromEntries([...new Headers(headers)].filter(([name]) => !CREDENTIALS.includes(name)))

/**
 * Sends the request. Redirects are followed here, hop by hop, when the guard is on (each hop is checked) or the request
 * carries credentials or extra headers (CHECK_HEADER, a preview's bypass): fetch would carry the extra ones on to
 * wherever the site redirects, a third party included, and each hop gets only its own. The caller's credentials stop at
 * the first redirect to another origin (another scheme or port too), as a browser's fetch has it. With a scan's secret every redirect is followed here: a later hop
 * may be the one that gets it.
 */
async function send(target: string, init: RequestInit) {
  const timeUp = scanRun()?.signal
  const deadline = AbortSignal.timeout(20_000)
  const signal = either(deadline, timeUp, init.signal)!
  /** The caller gave the request up: that says nothing of the site. */
  const givenUp = () => !!init.signal?.aborted && signal.reason === init.signal.reason
  const follows = (init.redirect ?? 'follow') === 'follow'
  const carries = carrier(target)
  let url = target
  let request = init
  for (let hop = 0; ; hop++) {
    timeUp?.throwIfAborted()
    // a host whose name doesn't resolve has no site to answer; the guard refusing a private address is the guard's
    const guard = await guardedHop(url).catch(error => {
      throw (error as { code?: string }).code === 'ENOTFOUND' ? marked(error, 'unavailable') : error
    })
    const extra = headersFor(url)
    if (extra?.[CHECK_HEADER]) carries()
    const manual = follows && (!!extra || !!guard.proxy || !!bypassNow() || hasCredentials(request.headers))
    const response = await guardRefusal(
      await fetch(url, {
        redirect: 'follow',
        ...request,
        ...(manual ? { redirect: 'manual' as const } : {}),
        headers: { 'user-agent': checker(), ...extra, ...request.headers },
        signal,
        ...guard,
      }).catch(error => {
        throw !givenUp() && sitesFault(error, url) ? marked(error, 'unavailable') : error
      }),
    )
    const next = manual ? redirectTarget(url, response.status, response.headers.get('location')) : undefined
    if (!next) return blankedResponse(response)
    await response.body?.cancel()
    if (hop >= MAX_REDIRECTS) throw marked(new Error(`${target} redirects more than ${MAX_REDIRECTS} times`), 'unavailable')
    // as fetch does: a 303, and a 301 or 302 of a POST, is followed with a GET
    const method = (request.method ?? 'GET').toUpperCase()
    if ((response.status === 303 && method !== 'HEAD') || ((response.status === 301 || response.status === 302) && method === 'POST')) {
      request = { ...request, method: 'GET', body: undefined }
    }
    if (new URL(next).origin !== new URL(url).origin) request = { ...request, headers: withoutCredentials(request.headers) }
    url = blanked(next)
  }
}

/**
 * Whether a request to `url` with `headers` only ever reaches origins `headersFor` gives the same headers, its redirects
 * followed: the browser can then carry them along, as Playwright does with a continued request's headers. A hop the
 * guard refuses doesn't stay.
 */
export async function staysWith(url: string, headers: Record<string, string>) {
  const same = (at: string) => JSON.stringify(headersFor(at) ?? {}) === JSON.stringify(headersFor(url) ?? {})
  let at = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!same(at)) return false
    let response: Response
    try {
      const guard = await guardedHop(at)
      response = await guardRefusal(
        await fetch(at, { redirect: 'manual', headers: { ...headers, ...headersFor(at) }, signal: AbortSignal.timeout(20_000), ...guard }),
      )
    } catch {
      return false
    }
    await response.body?.cancel()
    const next = redirectTarget(at, response.status, response.headers.get('location'))
    if (!next) return true
    at = next
  }
  return false
}

/** A value as an assertion reads it: trimmed, and blank counts as missing (`content=" "` is no description). */
const trimmed = (value: string | string[] | undefined) => {
  if (value === undefined) return undefined
  if (Array.isArray(value)) {
    const kept = value.map(entry => entry.trim()).filter(Boolean)
    return kept.length ? kept : undefined
  }
  return value.trim() || undefined
}

/** Bodies are read whole, up to this, when no `max_bytes` says otherwise: an og:video is a few megabytes. */
const READ_LIMIT = 20_000_000

/** The response's bytes, up to `limit`; `over` when the body is longer (chunked responses included). */
async function readUpTo(response: Response, limit: number): Promise<{ bytes: Uint8Array; over: boolean; error?: string }> {
  const reader = response.body?.getReader()
  if (!reader) return { bytes: new Uint8Array(), over: false }
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    let next: Awaited<ReturnType<typeof reader.read>>
    try {
      next = await reader.read()
    } catch (error) {
      await reader.cancel().catch(() => {})
      return { bytes: concat(chunks, length), over: false, error: (error as Error).message }
    }
    const { done, value } = next
    if (done) break
    chunks.push(value)
    length += value.length
    if (length > limit) {
      await reader.cancel()
      return { bytes: concat(chunks, length), over: true }
    }
  }
  return { bytes: concat(chunks, length), over: false }
}

function concat(chunks: Uint8Array[], length: number) {
  const out = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/** Whether a follow needs the body: anything past the status and Content-Type. */
const readsBody = (expect: Follow) => expect.max_bytes !== undefined || expect.min_bytes !== undefined || !!expect.sniff || !!expect.image || !!expect.video

async function follow(url: string, expect: Follow) {
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return `${url} did not respond (${(error as Error).message})`
  }
  if (response.status !== expect.status) {
    await response.body?.cancel()
    if (refused(response.status, response.headers))
      throw new Unverifiable(`${url} answered ${response.status}: the host refused the checker, so it wasn't read`, 'refused')
    return `${url} answered ${response.status}, expected ${expect.status}`
  }
  const type = response.headers.get('content-type') ?? ''
  if (expect.content_type && !type.startsWith(expect.content_type)) {
    await response.body?.cancel()
    return `${url} is ${type || 'untyped'}, expected ${expect.content_type}`
  }
  if (!readsBody(expect)) {
    await response.body?.cancel()
    return undefined
  }
  const limit = expect.max_bytes ?? READ_LIMIT
  const { bytes, over, error } = await readUpTo(response, limit)
  if (error) return `${url} stopped after ${bytes.length} bytes (${error})`
  if (over) return expect.max_bytes ? `${url} is over ${expect.max_bytes} bytes` : `${url} is over ${READ_LIMIT} bytes: too big to inspect`
  if (expect.min_bytes !== undefined && bytes.length < expect.min_bytes) return `${url} is ${bytes.length} bytes, under ${expect.min_bytes}`
  const format = sniff(bytes)
  const kind = KIND_OF[format]
  const wanted = expect.sniff ?? (expect.image ? 'image' : expect.video ? 'video' : undefined)
  if (wanted && kind !== wanted)
    return `${url} is ${format === 'unknown' ? 'not a known format' : format} by its bytes, not ${wanted === 'image' ? 'an image' : `a ${wanted}`}${type ? ` (served as ${type})` : ''}`
  if (expect.image) {
    const size = imageSize(bytes)
    if (!size) return `${url} is ${format}: its pixel size can't be read (PNG, JPEG, GIF or WebP)`
    const { width, height, min_width, min_height } = expect.image
    const shown = `${size.width}×${size.height}`
    if ((width && size.width !== width) || (height && size.height !== height)) return `${url} is ${shown}, expected ${width ?? '*'}×${height ?? '*'}`
    if ((min_width && size.width < min_width) || (min_height && size.height < min_height)) {
      return `${url} is ${shown}, under ${min_width ?? 0}×${min_height ?? 0}`
    }
  }
  if (expect.video) {
    const info = await videoInfo(bytes)
    if (!info) return `${url} is ${format}: its duration can't be read${format === 'webm' ? ' without ffprobe' : ''}`
    const { min_s, max_s, codecs, min_width } = expect.video
    if ((min_s !== undefined || max_s !== undefined) && info.duration_s === undefined) return `${url}: no duration in the file`
    const seconds = info.duration_s ?? 0
    if (min_s !== undefined && seconds < min_s) return `${url} is ${seconds.toFixed(1)} s, under ${min_s} s`
    if (max_s !== undefined && seconds > max_s) return `${url} is ${seconds.toFixed(1)} s, over ${max_s} s`
    if (codecs && !info.codecs.some(codec => codecs.includes(codec)))
      return `${url} is ${info.codecs.join(', ') || 'of no known codec'}, expected ${codecs.join(' or ')}`
    if (min_width && (info.width ?? 0) < min_width) return `${url} is ${info.width ?? 0} px wide, under ${min_width}`
  }
}

/** A URL without its fragment or a trailing slash, for comparing two spellings of one page. */
export const sameUrl = (a: string, b: string) => {
  const plain = (url: string) => {
    const parsed = new URL(local(url))
    parsed.hash = ''
    return parsed.href.replace(/\/$/, '')
  }
  return plain(a) === plain(b)
}

/** The first way `value` misses the assertion, or undefined when it holds. `base` resolves relative URLs: it is the page's URL. */
export async function assertValue(label: string, raw: string | string[] | undefined, a: ValueAssertion, base?: string, page?: { text: string }) {
  const value = trimmed(raw)
  if (value === undefined) return a.optional ? undefined : `${label} is missing`
  const text = Array.isArray(value) ? value.join(', ') : value
  const shown = text.length > 80 ? `${text.slice(0, 77)}…` : text

  if (a.equals !== undefined && text !== a.equals) return `${label} is "${shown}", expected "${a.equals}"`
  if (a.matches && !new RegExp(a.matches, 'i').test(text)) return `${label} does not match /${a.matches}/`
  if (a.not_matches && new RegExp(a.not_matches, 'i').test(text)) return `${label} matches /${a.not_matches}/`
  const length = value.length
  if (a.min_length !== undefined && length < a.min_length) return `${label} has length ${length}, under ${a.min_length}`
  if (a.max_length !== undefined && length > a.max_length) return `${label} has length ${length}, over ${a.max_length}`
  if (a.absolute_url && !/^https?:\/\//.test(text)) return `${label} is not an absolute URL: "${shown}"`
  if (a.json) {
    try {
      JSON.parse(text)
    } catch {
      return `${label} is not valid JSON`
    }
  }
  if (a.self && base) {
    let resolved: string
    try {
      resolved = new URL(text, base).href
    } catch {
      return `${label} "${shown}" is not a URL`
    }
    if (!sameUrl(resolved, base)) return `${label} is ${resolved}, not the page itself (${base})`
  }
  if (a.visible_text && page && !shownOn(text, page.text)) return `${label} "${shown}" isn't written in the page's visible text`
  if (a.follow) {
    let target: string
    try {
      target = new URL(text, base).href
    } catch {
      return `${label} "${shown}" is not a URL`
    }
    return follow(target, a.follow)
  }
}
