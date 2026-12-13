// What the scan page does with its fragment, and how it follows a scan through /api/scans: pure of React and of the
// browser (fetch and sleep are given), so its limits are tested (follow.test.ts).
import type { ScanResult } from '../../../src/scans/index.ts'

export type LandedState = 'met' | 'not_met' | 'manual' | 'couldnt_measure' | 'na'
export interface Landed {
  item: string
  state: LandedState
}
export interface Status {
  state: string
  url: string
  expires_at: string
  landed: Landed[]
  error?: string
}

const TOKEN = /^[A-Za-z0-9_-]{16,200}$/

/** What a fragment asks for: nothing (the form), a section of the report, a scan to start, one to follow, or nonsense. */
export type Fragment = { kind: 'none' } | { kind: 'section' } | { kind: 'start'; url: string } | { kind: 'follow'; token: string } | { kind: 'invalid' }

export function readFragment(hash: string): Fragment {
  const raw = hash.replace(/^#/, '')
  if (!raw) return { kind: 'none' }
  let text: string
  try {
    text = decodeURIComponent(raw)
  } catch {
    // a malformed escape (`#%E0`) is a broken link, not a crash
    return { kind: 'invalid' }
  }
  if (text.startsWith('s-')) return { kind: 'section' }
  if (text.startsWith('url=')) return { kind: 'start', url: text.slice(4) }
  if (TOKEN.test(text)) return { kind: 'follow', token: text }
  return { kind: 'invalid' }
}

/** Polls every two seconds unless the server says how long to wait. */
export const POLL_MS = 2000
/** The longest a Retry-After is waited for here; a longer one is still honoured, a little at a time. */
const MAX_WAIT_MS = 60_000
/** Failed requests in a row (network errors, 5xx, other answers that say nothing) before the page gives up. */
export const MAX_MISSES = 5

/** How long to wait before asking again: the response's Retry-After in seconds when it has one, else POLL_MS. */
export function waitOf(response: Response | undefined): number {
  const seconds = Number(response?.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(MAX_WAIT_MS, seconds * 1000) : POLL_MS
}

/** How following a scan ends. */
export type Outcome =
  | { kind: 'done'; result: ScanResult }
  | { kind: 'failed'; url: string; error?: string }
  | { kind: 'gone'; error?: string }
  | { kind: 'lost'; network: boolean; status?: number }
  | { kind: 'stopped' }

export interface FollowDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  sleep: (ms: number) => Promise<void>
  /** False once the page has moved on (another fragment): following stops quietly. */
  alive: () => boolean
  onStatus: (status: Status) => void
}

const errorOf = async (response: Response) => {
  try {
    const body = (await response.json()) as { error?: unknown }
    return typeof body.error === 'string' ? body.error : undefined
  } catch {
    return undefined
  }
}

/**
 * Follows a scan by its token until it is done, failed or gone. Status and result are asked for with the token as a
 * Bearer header only. 202 and 429 wait as long as Retry-After says; a network error, a 5xx or any other unexpected
 * answer counts as a miss, and MAX_MISSES misses in a row end it as lost, whether polling the status or the result.
 */
export async function followScan(token: string, deps: FollowDeps): Promise<Outcome> {
  const init: RequestInit = { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' }
  let misses = 0
  let last: { network: boolean; status?: number } = { network: true }
  const ask = async (url: string) => {
    try {
      return await deps.fetch(url, init)
    } catch {
      return undefined
    }
  }
  const miss = async (response: Response | undefined) => {
    last = response ? { network: false, status: response.status } : { network: true }
    misses++
    if (misses < MAX_MISSES) await deps.sleep(waitOf(response))
  }
  while (deps.alive()) {
    if (misses >= MAX_MISSES) return { kind: 'lost', ...last }
    const response = await ask('/api/scans/status')
    if (!deps.alive()) return { kind: 'stopped' }
    if (response?.status === 404) return { kind: 'gone', error: await errorOf(response) }
    if (response?.status === 429) {
      await deps.sleep(waitOf(response))
      continue
    }
    if (!response?.ok) {
      await miss(response)
      continue
    }
    const status = (await response.json()) as Status
    deps.onStatus(status)
    if (status.state === 'failed') return { kind: 'failed', url: status.url, error: status.error }
    if (status.state !== 'done') {
      misses = 0
      await deps.sleep(POLL_MS)
      continue
    }
    const answer = await ask('/api/scans/result')
    if (!deps.alive()) return { kind: 'stopped' }
    if (answer?.status === 200) return { kind: 'done', result: (await answer.json()) as ScanResult }
    if (answer?.status === 422) return { kind: 'failed', url: status.url, error: await errorOf(answer) }
    if (answer?.status === 404) return { kind: 'gone', error: await errorOf(answer) }
    if (answer?.status === 202 || answer?.status === 429) {
      await deps.sleep(waitOf(answer))
      continue
    }
    await miss(answer)
  }
  return { kind: 'stopped' }
}
