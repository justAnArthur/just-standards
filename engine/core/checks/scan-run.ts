// What one anonymous scan has to itself while it runs: its time limit, the answers its checks share, what it remembers of
// the site, and the quiet its timings need. `standards check`, a preview's re-checks and a watch run outside a scan, where
// there is none of it: every read is asked for again.
import { AsyncLocalStorage } from 'node:async_hooks'
import { env } from '../env/index.ts'
import { SharedAnswers } from './answers.ts'

export class ScanRun {
  readonly answers = new SharedAnswers()
  readonly quiet = new Quiet()
  readonly backoff: Backoff
  /** Fires when the scan's time is up; none when it has no limit. */
  readonly signal?: AbortSignal
  /** `url` is the page scanned; `endsAt` (`performance.now()`) is when `signal` fires. */
  constructor({ url, signal, endsAt }: { url: string; signal?: AbortSignal; endsAt?: number }) {
    this.signal = signal
    this.backoff = new Backoff(url, signal, endsAt)
  }
}

/** How often, at most, a scan asks for what the site answers 429 for, each time after the wait the site asks for. */
export const ASKS = 3
/** The share of a scan's time it may spend waiting for a site that limits it, all waits together. */
const WAITING_SHARE = 1 / 3
/** The same for a scan without a time limit. */
const WAITING_MS = 120_000
/** This many pages refused, with none answered in between, and the site is taken to refuse the rest. */
const REFUSED_PAGES = 3
/** How long a program a check started (an AI judge, a scanner) has to end once the scan's time is up, before it is killed. */
export const STOP_GRACE_MS = 1000
/** The browser, as a reader of the site; any other is named by its user agent, the checker's own by ''. */
export const BROWSER = 'browser'

/** How long a Retry-After header asks to wait, in seconds or until a date; undefined without one. */
export function retryAfterMs(header: string | null) {
  if (!header?.trim()) return undefined
  const ms = Number.isFinite(Number(header)) ? Number(header) * 1000 : Date.parse(header) - Date.now()
  return ms > 0 ? ms : undefined
}

const withoutHash = (url: string) => url.replace(/#.*$/, '')
const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')

/**
 * The scanned site's rate limit. A 429 from it holds back every new request, in both lanes, for as long as it asks; then
 * the scan goes on. What it refuses after the waits, or for longer than the scan has to give, is refused for that URL
 * alone. Only when the scanned page is refused, or several pages with none answered in between, is the rest of the site:
 * the checks left then report its refusal without asking. Kept apart by reader: a site may limit a crawler's name or
 * the browser and serve the checker's plain requests.
 */
class Backoff {
  #until = 0
  /** the most the scan may spend waiting, and what is left of it */
  readonly #most: number
  #allowance: number
  #refused = new Map<string, Headers>()
  #pages = new Map<string, Set<string>>()
  /** files of pages waited for once, until when; and those that answered 429 again after it */
  #waitedFor = new Map<string, number>()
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

  /** Holds back new requests for as long as the answer asks; false when that is more than the scan has left for waiting. */
  wait(headers: Headers) {
    const now = performance.now()
    const until = now + (retryAfterMs(headers.get('retry-after')) ?? jittered(env().STANDARDS_RETRY_MS))
    // only what this adds to the wait under way
    const more = until - Math.max(this.#until, now)
    if (more <= 0) return true
    if (more > this.#allowance) return false
    this.#allowance -= more
    this.#until = until
    return true
  }

  /** Resolves when the site may be asked again. */
  async over() {
    for (let left = this.#until - performance.now(); left > 0 && !this.signal?.aborted; left = this.#until - performance.now()) await pause(left, this.signal)
  }

  /**
   * `url` was refused to `reader` for good, `asked` times in all: it isn't asked for again. The scanned page speaks for the
   * site when it refused on after a wait, or wants one no scan gives; not when only the allowance for waiting was spent.
   */
  refuse(reader: string, url: string, headers: Headers, asked: number) {
    const page = withoutHash(url)
    this.#refused.set(`${reader} ${page}`, headers)
    const pages = (this.#pages.get(reader) ?? new Set()).add(page)
    this.#pages.set(reader, pages)
    const final = asked > 1 || (retryAfterMs(headers.get('retry-after')) ?? 0) > this.#most
    if ((final && page === withoutHash(this.url)) || pages.size >= REFUSED_PAGES) this.#refused.set(reader, headers)
  }

  /** The headers of the answer that refused `url`, or the whole site, to `reader`; undefined while it may be asked. */
  refusalOf(reader: string, url: string) {
    return this.#refused.get(reader) ?? this.#refused.get(`${reader} ${withoutHash(url)}`)
  }

  answered(reader: string) {
    this.#pages.delete(reader)
  }

  /** A file of a page answered 429: whether the page is worth loading again after the wait. Not for one that did so after its wait. */
  fileLimited(url: string, headers: Headers) {
    if (this.#limitedFiles.has(url)) return false
    const waited = this.#waitedFor.get(url)
    if ((waited !== undefined && performance.now() >= waited) || !this.wait(headers)) {
      this.#limitedFiles.add(url)
      return false
    }
    this.#waitedFor.set(url, this.#until)
    return true
  }

  fileAnswered(url: string) {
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
  run: ScanRun
  /** the quiet this check's timings hold, from its first one to its end */
  held?: Promise<() => void>
  /** what its AI judges cost */
  readonly bill: Bill
}

/** What one check's AI judges cost, kept apart from its outcome: a check the limit stopped, or one that threw, has none. */
export class Bill {
  #reported = 0
  #unreported = 0
  #running = 0

  /** A judge starts, holding `usd`; returns what records how it ended: its cost, or undefined when it never said. */
  hold(usd: number) {
    this.#running += usd
    return (cost: number | undefined) => {
      this.#running -= usd
      if (cost === undefined) this.#unreported += usd
      else this.#reported += cost
    }
  }

  /** For the result: what was reported, and the most that judges which never said, or still run, may have spent. */
  get costs() {
    const unreported = this.#unreported + this.#running
    return { ...(this.#reported ? { cost_usd: this.#reported } : {}), ...(unreported ? { unreported_usd: unreported } : {}) }
  }
}

const checking = new AsyncLocalStorage<Checking>()

/** The scan this code runs in; undefined anywhere else. */
export const scanRun = () => checking.getStore()?.run

/** The bill of the check this code runs in; undefined outside a scan. */
export const scanBill = () => checking.getStore()?.bill

/** Runs one check (or a read of the site) as part of `run`; `bill` gets what its AI judges cost. */
export async function inScan<T>(run: ScanRun, fn: () => Promise<T>, bill = new Bill()): Promise<T> {
  const check: Checking = { run, bill }
  try {
    return await checking.run(check, fn)
  } finally {
    // not waited for: a check the limit stopped may still be waiting for its quiet
    void check.held?.then(release => release())
  }
}

/** In a scan, waits until no page of the site is loading, and keeps it so until the check ends: true then. Elsewhere there is nothing to keep, and it is false. */
export async function quietly() {
  const check = checking.getStore()
  if (!check) return false
  await (check.held ??= check.run.quiet.hold())
  return true
}

/** A map each scan has of its own, gone with it; undefined outside a scan. */
export function scanMemory<V>() {
  const maps = new WeakMap<ScanRun, Map<string, V>>()
  return () => {
    const run = scanRun()
    if (!run) return undefined
    const own = maps.get(run) ?? new Map<string, V>()
    maps.set(run, own)
    return own
  }
}

/**
 * What a run remembers of a site: a scan's own map, else the process's, which is one check run. Two scans in one process
 * never read each other's pages, nor a read the other's limit cut short.
 */
export function runMemory<V>() {
  const ofProcess = new Map<string, V>()
  const ofScan = scanMemory<V>()
  return () => ofScan() ?? ofProcess
}
