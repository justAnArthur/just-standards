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
  /** `signal` fires when the scan's time is up, at `endsAt` (`performance.now()`); none when it has no limit. */
  constructor(
    readonly signal?: AbortSignal,
    endsAt?: number,
  ) {
    this.backoff = new Backoff(signal, endsAt)
  }
}

/** How often, at most, a scan asks for what the site answers 429 for, each time after the wait the site asks for. */
export const ASKS = 3
/** The longest wait a site may ask for in a scan without a time limit; with one, what is left of it. */
const LONGEST_WAIT_MS = 120_000

/** How long a Retry-After header asks to wait, in seconds or until a date; undefined without one. */
export function retryAfterMs(header: string | null) {
  if (!header?.trim()) return undefined
  const ms = Number.isFinite(Number(header)) ? Number(header) * 1000 : Date.parse(header) - Date.now()
  return ms > 0 ? ms : undefined
}

/**
 * The scanned site's rate limit. A 429 to any request, page or file of it holds back every new one, in both lanes, for as
 * long as the site asks; then the scan goes on. A site that wants a longer wait than the scan has, or refuses on after
 * the waits with nothing answered in between, isn't asked any more: the checks left report its refusal.
 */
class Backoff {
  #until = 0
  #answered = true
  /** the headers of the answer that ended the asking, which the checks left get */
  refusal: Headers | undefined

  constructor(
    readonly signal?: AbortSignal,
    readonly endsAt?: number,
  ) {}

  turnedAway(headers: Headers) {
    const now = performance.now()
    const ms = retryAfterMs(headers.get('retry-after')) ?? jittered(env().STANDARDS_RETRY_MS)
    if (ms > (this.endsAt === undefined ? LONGEST_WAIT_MS : this.endsAt - now)) {
      this.refusal ??= headers
      return
    }
    if (now >= this.#until) this.#answered = false
    this.#until = Math.max(this.#until, now + ms)
  }

  /** A request was refused through every wait. */
  stillRefused(headers: Headers) {
    if (!this.#answered) this.refusal ??= headers
  }

  answered() {
    this.#answered = true
  }

  /** Resolves when the site may be asked again, or won't be. */
  async over() {
    for (;;) {
      const left = this.#until - performance.now()
      if (left <= 0 || this.refusal || this.signal?.aborted) return
      await pause(left, this.signal)
    }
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
}

const checking = new AsyncLocalStorage<Checking>()

/** The scan this code runs in; undefined anywhere else. */
export const scanRun = () => checking.getStore()?.run

/** Runs one check (or a read of the site) as part of `run`. */
export async function inScan<T>(run: ScanRun, fn: () => Promise<T>): Promise<T> {
  const check: Checking = { run }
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
