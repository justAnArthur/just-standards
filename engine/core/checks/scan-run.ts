// A run is one look at the assets: what its checks read is remembered until it ends, and no longer (`runMemory`). An
// anonymous scan is a run that also has to itself its time limit, the answers its checks share and the quiet its timings
// need. `standards check`, a preview's re-check and a baseline are runs without those (`inRun`).
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Outcome, SiteTiming } from '../workspace/index.ts'
import { env } from '../env/index.ts'
import { excluding, LEFT_ALONE, withoutExcluded } from '../guard/index.ts'
import { SharedAnswers } from './answers.ts'

export class ScanRun {
  readonly answers = new SharedAnswers()
  readonly quiet = new Quiet()
  readonly backoff: Backoff
  /** How the scanned site answered: what tells a slow site from the scan's own time limit. */
  readonly site = new SiteTimes()
  /**
   * Fires when the scan's time is up; never when it has no limit. Always there, so a program a check starts runs in a group
   * of its own (`supervised`), which `killGroups` reaches when the scan's command is stopped.
   */
  readonly signal: AbortSignal
  /** When `signal` fires (`performance.now()`); undefined without a time limit. */
  readonly endsAt: number | undefined
  /** `url` is the page scanned. */
  constructor({ url, signal = new AbortController().signal, endsAt }: { url: string; signal?: AbortSignal; endsAt?: number }) {
    this.signal = signal
    this.endsAt = endsAt
    this.backoff = new Backoff(url, signal, endsAt)
  }
}

/** The middle of `values`, rounded to a millisecond; undefined when there are none. */
const median = (values: number[]) => {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length / 2
  return Math.round(sorted.length % 2 ? sorted[Math.floor(middle)]! : (sorted[middle - 1]! + sorted[middle]!) / 2)
}

/**
 * How the scanned site answered one scan (`SiteTiming`): the checker's requests to it, timed from sending to the headers,
 * and the browser's loads of its pages, timed to the load event; and what got no answer in time, or whose connection the site
 * dropped. What the scan's own time
 * limit cut short is the caller's to leave out: it says nothing about the site.
 */
export class SiteTimes {
  #requests: number[] = []
  #requestsTimedOut = 0
  #requestsDropped = 0
  #loads: number[] = []
  #loadsTimedOut = 0
  #loadsDropped = 0

  answered(ms: number) {
    this.#requests.push(ms)
  }

  timedOut() {
    this.#requestsTimedOut++
  }

  /** A request whose connection the site closed, reset or refused. */
  dropped() {
    this.#requestsDropped++
  }

  loaded(ms: number) {
    this.#loads.push(ms)
  }

  loadTimedOut() {
    this.#loadsTimedOut++
  }

  /** A page load whose connection the site closed, reset or refused. */
  loadDropped() {
    this.#loadsDropped++
  }

  get timing(): SiteTiming {
    const requestsMedian = median(this.#requests)
    const loadsMedian = median(this.#loads)
    return {
      requests: {
        answered: this.#requests.length,
        ...(requestsMedian === undefined ? {} : { median_ms: requestsMedian }),
        timed_out: this.#requestsTimedOut,
        dropped: this.#requestsDropped,
      },
      page_loads: {
        loaded: this.#loads.length,
        ...(loadsMedian === undefined ? {} : { median_ms: loadsMedian }),
        timed_out: this.#loadsTimedOut,
        dropped: this.#loadsDropped,
      },
    }
  }
}

/** How often, at most, a scan asks for what the site answers 429 for, each time after the wait the site asks for. */
export const ASKS = 3
/** The share of a scan's time it may spend waiting for a site that limits it, all waits together. */
const WAITING_SHARE = 1 / 3
/** The same for a scan without a time limit. */
const WAITING_MS = 120_000
/** This many pages refused, with nothing answered in between, and the site may be refusing the checker: the scanned page is asked. */
const REFUSED_PAGES = 3
/** After this many waits that changed nothing, a file or an endpoint that answers 429 is no longer waited for. */
const WAITS_IN_VAIN = 2
/** How long a program a check started (an AI judge, a scanner) has to end once the scan's time is up, before it is killed. */
export const STOP_GRACE_MS = 1000
/** Who reads the site: the checker's own requests, or its browser. A site may limit one and serve the other. */
export type Reader = 'requests' | 'browser'

/** How long a Retry-After header asks to wait, in seconds or until a date; undefined without one. */
export function retryAfterMs(header: string | null) {
  if (!header?.trim()) return undefined
  const ms = Number.isFinite(Number(header)) ? Number(header) * 1000 : Date.parse(header) - Date.now()
  return ms > 0 ? ms : undefined
}

/** One wait of a scan: every request the site turned away before it ends waits for the same one. */
interface Wait {
  /** when it ends (`performance.now()`); a later refusal may ask for longer */
  until: number
  /** a file or an endpoint answered 429 again after it */
  vain?: true
}

const withoutHash = (url: string) => url.replace(/#.*$/, '')
const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')

/**
 * The scanned site's rate limit. A 429 from it holds back every new request, in both lanes, for as long as it asks; then
 * the scan goes on. What it refuses after the waits, or for longer than the scan has to give, isn't asked for again: that
 * URL alone. Only when pages are refused (the scanned one, or several with nothing answered in between) and the scanned
 * page, asked once more, is refused too, is the rest of the site left unasked. What isn't asked reaches its check as an
 * error (`expect.ts`), never as an answer.
 */
class Backoff {
  #wait: Wait = { until: 0 }
  /** the most the scan may spend waiting, and what is left of it */
  readonly #most: number
  #allowance: number
  #refused = new Set<string>()
  #pages = new Map<Reader, Set<string>>()
  #closed = new Set<Reader>()
  #confirming = new Map<Reader, Promise<void>>()
  /** waits in a row after which a file or an endpoint still answered 429 */
  #inVain = 0
  /** files of pages waited for once, with the wait; and those that answered 429 again after it */
  #waitedFor = new Map<string, Wait>()
  #limitedFiles = new Set<string>()

  constructor(
    readonly url: string,
    readonly signal?: AbortSignal,
    endsAt?: number,
  ) {
    this.#most = endsAt === undefined ? WAITING_MS : Math.max(0, endsAt - performance.now()) * WAITING_SHARE
    this.#allowance = this.#most
  }

  /** Whether an answer from `url` is the scanned site's: a redirect may have ended on another host, whose limit isn't its. */
  covers(url: string) {
    return /^https?:/.test(url) && hostOf(url) === hostOf(this.url)
  }

  isScannedPage(url: string) {
    return withoutHash(url) === withoutHash(this.url)
  }

  /**
   * Holds back new requests for as long as the answer asks, and returns that wait; undefined when it is more than the scan
   * has left for waiting, or when waiting for what isn't a `page` has changed nothing so far. `asked` is how often this was
   * asked before: a Retry-After that proved too short is doubled each time, as far as what is left for waiting goes.
   */
  wait(headers: Headers, page: boolean, asked = 0): Wait | undefined {
    if (!page && this.#inVain >= WAITS_IN_VAIN) return undefined
    const now = performance.now()
    const from = Math.max(this.#wait.until, now)
    const ms = retryAfterMs(headers.get('retry-after')) ?? jittered(env().STANDARDS_RETRY_MS)
    const latest = from + this.#allowance
    if (now + ms > latest) return undefined
    const until = Math.min(now + ms * 2 ** asked, latest)
    if (this.#wait.until <= now) this.#wait = { until: now }
    // only what this adds to the wait under way
    if (until > from) {
      this.#allowance -= until - from
      this.#wait.until = until
    }
    return this.#wait
  }

  /** What a file or an endpoint answered when asked again after `wait`: 429 still, or not. However many did, it is one wait in vain. */
  waited(wait: Wait, stillLimited: boolean) {
    if (!stillLimited) this.#inVain = 0
    else if (!wait.vain) {
      wait.vain = true
      this.#inVain++
    }
  }

  /** Resolves when the site may be asked again, or once `signal` ends: then the others go on waiting. */
  async over(signal = this.signal) {
    const left = () => this.#wait.until - performance.now()
    while (left() > 0 && !signal?.aborted) await pause(left(), signal)
  }

  /**
   * `request` (its method and URL) was refused to `reader` for good, after being asked `asked` times: it isn't asked for
   * again. True when the site itself may be refusing, for `confirm` to tell: several pages were, or the scanned page was
   * after a wait, or for longer than any the scan could give. A refused image says nothing about the site.
   */
  refuse(reader: Reader, request: string, { url, headers, page, asked }: { url: string; headers: Headers; page: boolean; asked: number }) {
    this.#refused.add(`${reader} ${withoutHash(request)}`)
    if (!page) return false
    const pages = (this.#pages.get(reader) ?? new Set()).add(withoutHash(url))
    this.#pages.set(reader, pages)
    const final = asked > 1 || (retryAfterMs(headers.get('retry-after')) ?? 0) > this.#most
    return (final && this.isScannedPage(url)) || pages.size >= REFUSED_PAGES
  }

  /** Asks for the scanned page once more (`stillRefused`), once at a time, and leaves the site unasked from then on if it is refused. */
  async confirm(reader: Reader, stillRefused: () => Promise<boolean>) {
    if (this.#closed.has(reader)) return
    const confirming =
      this.#confirming.get(reader) ??
      stillRefused()
        .then(refused => void (refused ? this.#closed.add(reader) : this.#pages.delete(reader)))
        .finally(() => this.#confirming.delete(reader))
    this.#confirming.set(reader, confirming)
    await confirming
  }

  /** Whether `request`, or the whole site, was refused to `reader`, so it isn't asked for. */
  withholds(reader: Reader, request: string) {
    return this.#closed.has(reader) || this.#refused.has(`${reader} ${withoutHash(request)}`)
  }

  answered(reader: Reader) {
    this.#pages.delete(reader)
  }

  /** A file of a page answered 429: whether the page is worth loading again after the wait. Not for one that did so after its wait. */
  fileLimited(url: string, headers: Headers) {
    if (this.#limitedFiles.has(url)) return false
    const waited = this.#waitedFor.get(url)
    const again = waited !== undefined && performance.now() >= waited.until
    if (again) this.waited(waited, true)
    const wait = again ? undefined : this.wait(headers, false)
    if (!wait) {
      this.#limitedFiles.add(url)
      return false
    }
    this.#waitedFor.set(url, wait)
    return true
  }

  fileAnswered(url: string) {
    const waited = this.#waitedFor.get(url)
    if (waited) this.waited(waited, false)
    this.#waitedFor.delete(url)
    this.#limitedFiles.delete(url)
  }
}

/** `ms` stretched or shrunk at random, between half and one and a half times: requests a fixed gap apart read as a bot. */
export const jittered = (ms: number) => Math.round(ms * (0.5 + Math.random()))

/** Waits `ms`, or until `signal` fires. */
export async function pause(ms: number, signal?: AbortSignal) {
  if (!signal) return Bun.sleep(ms)
  const { promise, resolve } = Promise.withResolvers<void>()
  const stop = () => resolve()
  const timer = setTimeout(stop, ms)
  signal.addEventListener('abort', stop, { once: true })
  if (signal.aborted) stop()
  await promise
  clearTimeout(timer)
  signal.removeEventListener('abort', stop)
}

/**
 * Page loads and timings of the scanned site, kept apart: a browser loading a page beside a timed request would be
 * measured with it. A timing waits for the loads under way and holds back the next ones until its check has ended.
 */
class Quiet {
  #loading = new Set<symbol>()
  #timing: Promise<void> | undefined
  #whenIdle = () => {}

  /** Resolves once no check is timing the site, with what says the page has loaded (more than once is once). */
  async load() {
    while (this.#timing) await this.#timing
    const page = Symbol('page')
    this.#loading.add(page)
    return () => {
      if (this.#loading.delete(page) && !this.#loading.size) this.#whenIdle()
    }
  }

  /** Resolves once no page is loading, with what lets them load again. */
  async hold() {
    while (this.#timing) await this.#timing
    const { promise, resolve } = Promise.withResolvers<void>()
    this.#timing = promise
    if (this.#loading.size) await new Promise<void>(idle => (this.#whenIdle = idle))
    return () => {
      this.#timing = undefined
      resolve()
    }
  }
}

interface Checking {
  /** what this run's reads are remembered under: the scan, or an object of the check run's own */
  run: object
  /** the scan this run is, when it is one */
  scan?: ScanRun
  /** the quiet this check's timings hold, from its first one to its end */
  held?: Promise<() => void>
}

/** What one check's AI judges cost, kept apart from its outcome: a check the limit stopped, or one that threw, has none. */
export class Bill {
  #reported = 0
  #uncounted = 0
  #running = 0
  readonly #open = new Set<Promise<void>>()

  /** A judge starts, holding `usd`; returns what records how it ended: its cost, or undefined when it never said. */
  hold(usd: number) {
    this.#running += usd
    const { promise, resolve } = Promise.withResolvers<void>()
    this.#open.add(promise)
    return (cost: number | undefined) => {
      this.#running -= usd
      this.#open.delete(promise)
      // shares added and taken away again leave a hair that isn't money
      if (!this.#open.size) this.#running = 0
      resolve()
      if (cost === undefined) this.#uncounted += usd
      else this.#reported += cost
    }
  }

  /** Once none of the judges started so far runs: a check that asked several may end at the first that failed, while the others still spend. */
  async closed() {
    while (this.#open.size) await Promise.all(this.#open)
  }

  /** For the result: what was reported, and the shares of judges that never said, or still run. */
  get costs() {
    const uncounted = this.#uncounted + this.#running
    return { ...(this.#reported ? { cost_usd: this.#reported } : {}), ...(uncounted ? { uncounted_usd: uncounted } : {}) }
  }
}

const checking = new AsyncLocalStorage<Checking>()

/** The scan this code runs in; undefined anywhere else. */
export const scanRun = () => checking.getStore()?.scan

/** Runs `fn` as one run: its reads are shared and forgotten with it. Inside a run or a scan it is part of that one. */
export const inRun = <T>(fn: () => Promise<T>): Promise<T> => (checking.getStore() ? fn() : checking.run({ run: {} }, fn))

const bills = new AsyncLocalStorage<Bill>()

/** The bill of the check this code runs in; undefined where nobody keeps one. */
export const billOf = () => bills.getStore()

/** Runs one check with `bill`, which gets what its AI judges cost. */
export const billed = <T>(bill: Bill, fn: () => Promise<T>): Promise<T> => bills.run(bill, fn)

/** Runs one check (or a read of the site) as part of `run`; `bill` gets what its AI judges cost. */
export async function inScan<T>(run: ScanRun, fn: () => Promise<T>, bill = new Bill()): Promise<T> {
  const check: Checking = { run, scan: run }
  try {
    return await checking.run(check, () => billed(bill, fn))
  } finally {
    // not waited for: a check the limit stopped may still be waiting for its quiet
    void check.held?.then(release => release())
  }
}

/** In a scan, waits until no page of the site is loading, and keeps it so until the check ends: true then. Elsewhere there is nothing to keep, and it is false. */
export async function quietly() {
  const check = checking.getStore()
  if (!check?.scan) return false
  await (check.held ??= check.scan.quiet.hold())
  return true
}

/** What the site kept from a check: its own reads, and those it shares. */
interface Note {
  /** a URL it had refused, which wasn't asked for again */
  withheld?: string
  /** an answer of 429, after the waits */
  limited?: true
  /** it led to a host the checker was told to leave alone, which wasn't asked */
  excluded?: true
}
const notes = new AsyncLocalStorage<Note>()

/** Notes that the check this code runs in wanted `url`, which wasn't asked for. */
export function noteWithheld(url: string) {
  const note = notes.getStore()
  if (note) note.withheld ??= url
}

/** Notes that the site answered the check this code runs in 429 still, after the waits. */
export function noteLimited() {
  const note = notes.getStore()
  if (note) note.limited = true
}

/** Notes that what the check this code runs in wanted is at a host to leave alone. */
export function noteExcluded() {
  const note = notes.getStore()
  if (note) note.excluded = true
}

/** The outcome of a check that would have had to read a host to leave alone. */
export const LEFT_ALONE_OUTCOME: Outcome = { state: 'error', reason: 'excluded', evidence: LEFT_ALONE }

/**
 * Runs `fn`, whose answers the check can do without (which pages to sample, one link of many): what it was kept from asking
 * isn't the check's. A check that reads this way says in its evidence what it didn't read.
 */
export const aside = <T>(fn: () => Promise<T>): Promise<T> => (notes.getStore() ? notes.run({}, fn) : fn())

/**
 * `measure`'s outcome, held to what it could read: a check that was kept from asking the site for something measured
 * nothing, whatever it made of the error, which many take for a page that doesn't answer. A reason it gave itself is kept
 * (an AI judge paused for its budget). One that says none, and was answered 429, couldn't measure for that: which check meets
 * the 429 itself, and which is only kept from asking after it, is a matter of their order. One that met a host to leave alone
 * measured nothing either, in a scan or not, and says nothing of what it met.
 */
export async function heard(measure: () => Promise<Outcome>): Promise<Outcome> {
  if (!scanRun() && !excluding()) return measure()
  const note: Note = {}
  const measured = await notes.run(note, measure)
  const outcome = excluding() ? { ...measured, evidence: withoutExcluded(measured.evidence) } : measured
  if (note.excluded) return { ...LEFT_ALONE_OUTCOME, ...(outcome.cost_usd ? { cost_usd: outcome.cost_usd } : {}) }
  if (note.limited && outcome.state === 'error' && !outcome.reason) return { ...outcome, reason: 'refused' }
  if (!note.withheld || outcome.reason === 'jurisdiction') return outcome
  if (outcome.state === 'error') return { ...outcome, reason: outcome.reason ?? 'refused' }
  const evidence = `${note.withheld} wasn't asked for again: the site had answered 429, and refuses the checker for longer than the scan can wait`
  return { state: 'error', reason: 'refused', evidence, ...(outcome.cost_usd ? { cost_usd: outcome.cost_usd } : {}) }
}

interface Kept<V> {
  value: Promise<V>
  /** the value, once it is there */
  had?: { value: V }
  note: Note
}

/**
 * What a run remembers of a site, by key, until it ends; outside a run nothing, so a second look at an address reads it
 * again. With `scanOnly`, only a scan remembers. Two runs in one process never read each other's pages, nor a read the
 * other's limit cut short. Every check that reads what is remembered learns what its maker was kept from asking. `keeps`
 * says which values are worth keeping. `had` gives what the run has read by now and starts nothing: undefined for a key nobody asked for, or
 * whose reading failed or hasn't ended.
 */
export function runMemory<V>({ scanOnly = false, keeps = () => true }: { scanOnly?: boolean; keeps?: (value: V) => boolean } = {}) {
  const ofRuns = new WeakMap<object, Map<string, Kept<V>>>()
  const had = (key: string): V | undefined => {
    const check = checking.getStore()
    return check && ofRuns.get(check.run)?.get(key)?.had?.value
  }
  const read = async (key: string, make: () => Promise<V>): Promise<V> => {
    const check = checking.getStore()
    if (!check || (scanOnly && !check.scan)) return make()
    const memory = ofRuns.get(check.run) ?? new Map<string, Kept<V>>()
    ofRuns.set(check.run, memory)
    let kept = memory.get(key)
    if (!kept) {
      const note: Note = {}
      kept = { value: notes.run(note, make), note }
      memory.set(key, kept)
    }
    const value = await kept.value
    kept.had = { value }
    if (kept.note.withheld) noteWithheld(kept.note.withheld)
    if (kept.note.limited) noteLimited()
    if (kept.note.excluded) noteExcluded()
    if (!keeps(value) && memory.get(key) === kept) memory.delete(key)
    return value
  }
  return Object.assign(read, { had })
}
