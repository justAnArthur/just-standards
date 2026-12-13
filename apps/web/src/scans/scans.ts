// The free anonymous scan of a URL: anyone may start one, within the limits; the execution layer's executor runs the
// engine's scan in a Workflow; its result is read by its link alone, and deleted after 30 days. Every guard fails
// closed: a URL the private-address guard refuses, a limit reached, or a database that can't be read refuses the scan.
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { and, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm'
import { getDomain } from 'tldts'
import { guarding, PrivateAddressError, scannable } from '../../../../engine/core/guard/index.ts'
import { type Db, schema } from '../db/index.ts'
import { type Env, env, isProduction, mayMigrate } from '../env/index.ts'
import type { Executor } from '../execution/index.ts'
import { contractState, ScanResult } from './contract.ts'

/** How long a result is kept, and readable by its link: the promise made on the checker page (trust.md). */
export const RETENTION_DAYS = 30
/** A scan still queued or running this long after it was asked for has stopped: its workflow is gone. */
export const SCAN_STALE_MS = 20 * 60_000
const DAY_MS = 86_400_000
/**
 * How long limit windows are kept after they start, then deleted: the longest window configured (a day at least), and
 * a day more. A window deleted before it ends would let its count start again from nothing.
 */
export const limitKeepMs = (e: Env) => Math.max(e.SCAN_CLIENT_WINDOW_MIN, e.SCAN_HOST_WINDOW_MIN, e.WAITLIST_CLIENT_WINDOW_MIN, 24 * 60) * 60_000 + DAY_MS
/** Money is counted in millionths of a USD. */
const MICRO = 1_000_000
const MAX_URL = 2048

/** A scan that may not start: the HTTP status to answer with, and why, in a sentence the checker page can show. */
export class ScanRefused extends Error {
  constructor(
    readonly status: 400 | 429 | 503,
    message: string,
    readonly limit?: 'host' | 'client' | 'daily',
    /** Seconds until the limit's window ends. */
    readonly retryAfter?: number,
  ) {
    super(message)
  }
}

/** A scan's id in the database: the SHA-256 of its link's token, so the table alone opens no result. */
export const idOf = (token: string) => createHash('sha256').update(token).digest('hex')
/** 24 random bytes, base64url: what a link carries. */
const TOKEN = /^[A-Za-z0-9_-]{32}$/

/**
 * Who is asking, as the per-client limit counts it: an HMAC of their address, never the address. The address comes
 * only from a source this deployment trusts: on Vercel `x-real-ip`, which Vercel sets itself; behind a proxy of our
 * own, the header SCAN_CLIENT_IP_HEADER names, which that proxy sets. Production with neither has no address it can
 * trust and refuses. Off production (local development), `x-real-ip`, the first `x-forwarded-for` hop, or one shared
 * bucket.
 */
export function clientKey(headers: Headers, e: Env): string | undefined {
  const header = e.VERCEL_ENV ? 'x-real-ip' : e.SCAN_CLIENT_IP_HEADER
  // a trusted header carries exactly one address, or the request isn't counted (and so refused)
  const trusted = header ? headers.get(header)?.trim() : undefined
  const local = () =>
    [headers.get('x-real-ip'), headers.get('x-forwarded-for')?.split(',')[0]].map(value => value?.trim()).find(value => value && isIP(value)) ?? 'local'
  const address = header ? (trusted && isIP(trusted) ? trusted : undefined) : isProduction(e) ? undefined : local()
  if (!address || !e.SCAN_LIMIT_SECRET) return undefined
  return createHmac('sha256', e.SCAN_LIMIT_SECRET).update(clientOf(address)).digest('base64url')
}

/**
 * The part of an address that names one client: an IPv4 address whole; an IPv6 one by its /64, the network one
 * subscriber gets and can rotate addresses within; an IPv4-mapped IPv6 address as its IPv4 address.
 */
export function clientOf(address: string): string {
  if (isIP(address) !== 6) return address
  const groups = hextets(address)
  // ::ffff:a.b.c.d however it is written: compressed or not, dotted or in hex
  if (groups.slice(0, 5).every(group => group === 0) && groups[5] === 0xffff)
    return [groups[6]! >> 8, groups[6]! & 0xff, groups[7]! >> 8, groups[7]! & 0xff].join('.')
  return `${groups
    .slice(0, 4)
    .map(group => group.toString(16))
    .join(':')}::/64`
}

/** An IPv6 address's eight 16-bit groups, `::` expanded and a trailing dotted IPv4 part read as two. */
function hextets(address: string): number[] {
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address)
  const text = dotted
    ? `${address.slice(0, dotted.index)}${((Number(dotted[1]) << 8) | Number(dotted[2])).toString(16)}:${((Number(dotted[3]) << 8) | Number(dotted[4])).toString(16)}`
    : address
  const [head = '', tail] = text.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = tail === undefined ? 0 : 8 - left.length - right.length
  return [...left, ...Array<string>(missing).fill('0'), ...right].map(group => parseInt(group, 16))
}

/**
 * The target the per-host limit counts: the registrable domain, by the public suffix list with its private part, so
 * `shop.example.co.uk` and `blog.example.co.uk` are one target while `alice.github.io` and `bob.github.io` are two. An
 * IP literal is counted by its address, an IPv6 one by its /64. Never by the address a name resolves to: many sites
 * share one (a CDN's anycast address), and one busy site would block them all.
 */
export function hostKey(url: string): string {
  const host = new URL(url).hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1')
  if (isIP(host)) return clientOf(host)
  return getDomain(host, { allowPrivateDomains: true }) ?? host
}

/** The fixed window of `minutes` that `now` falls in; a day's starts at UTC midnight. */
export const windowOf = (now: Date, minutes: number) => {
  const ms = minutes * 60_000
  const start = Math.floor(now.getTime() / ms) * ms
  return { start: new Date(start), secondsLeft: Math.ceil((start + ms - now.getTime()) / 1000) }
}

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** Takes one from a limit's window (a scan's, or a waitlist sign-up's), or none when it is used up: one statement, so instances can't both take the last. */
export async function take(tx: Tx, kind: (typeof schema.scanLimit.$inferInsert)['kind'], key: string, windowStart: Date, limit: number): Promise<boolean> {
  return (await taken(tx, kind, key, windowStart, limit)) !== undefined
}

/** Takes one from a limit's window as `take` does: the window's count with this one, or undefined when it was used up. */
async function taken(tx: Tx, kind: (typeof schema.scanLimit.$inferInsert)['kind'], key: string, windowStart: Date, limit: number): Promise<number | undefined> {
  const { scanLimit } = schema
  const taken = await tx
    .insert(scanLimit)
    .values({ kind, key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [scanLimit.kind, scanLimit.key, scanLimit.windowStart],
      set: { count: sql`${scanLimit.count} + 1` },
      setWhere: lt(scanLimit.count, limit),
    })
    .returning({ count: scanLimit.count })
  return taken[0]?.count
}

/** The share of a limit at which it is near: a warning is logged as it is crossed. */
const NEAR = 0.8

/** A limit near or reached, as its warning is logged: which limit and window, never who asked. */
export interface LimitWarning {
  limit: 'client' | 'daily' | 'ai_budget'
  level: 'near' | 'reached'
  /** The window: its length in minutes and its start; the AI budget's is its UTC day. */
  window_min: number
  window_start: string
  /** How much of it is used, this scan's share included, and how much there is (USD for the AI budget). */
  used: number
  of: number
}

/**
 * The warning a limit's window just crossed into, from its count with this scan's one: `reached` as the last one is
 * taken, `near` as the count reaches 80% (when that is short of the limit). Every later scan in the window counts past
 * it, so each window warns once for each.
 */
function crossed(count: number, of: number): LimitWarning['level'] | undefined {
  if (count === of) return 'reached'
  if (count === Math.ceil(of * NEAR)) return 'near'
  return undefined
}

/** Logs a limit's warning: one JSON line. */
const warnLimit = (warning: LimitWarning) => console.warn(JSON.stringify({ event: 'anonymous_scan.limit', ...warning }))

/**
 * What this scan's AI-judged items may spend, in millionths of a USD, reserved from the day's budget under a row lock:
 * a whole SCAN_AI_PER_SCAN_USD, or nothing when less than that is left or no budget is set (they pause; the rest runs).
 */
async function reserveAi(tx: Tx, day: string, e: Env, warnings: LimitWarning[]): Promise<number> {
  if (e.SCAN_AI_DAILY_USD === undefined) return 0
  const { scanAiDay } = schema
  await tx.insert(scanAiDay).values({ day }).onConflictDoNothing()
  const [row] = await tx.select().from(scanAiDay).where(eq(scanAiDay.day, day)).for('update')
  if (!row) throw new Error(`the AI budget's day ${day} has no row`)
  const perScan = Math.round(e.SCAN_AI_PER_SCAN_USD * MICRO)
  const budget = Math.round(e.SCAN_AI_DAILY_USD * MICRO)
  const before = row.spent + row.reserved
  const reserved = budget - before < perScan ? 0 : perScan
  const after = before + reserved
  // Near once 80% of the day's budget is used, reached once less than a share is left (the next scan pauses its AI):
  // each logged once a day, marked on the day's row under its lock, since a settled scan gives its reservation back
  // and the use falls and climbs again.
  const near = !row.warnedNear && after >= budget * NEAR
  const reached = !row.warnedReached && budget - after < perScan
  if (reserved || near || reached)
    await tx
      .update(scanAiDay)
      .set({ reserved: sql`${scanAiDay.reserved} + ${reserved}`, ...(near ? { warnedNear: true } : {}), ...(reached ? { warnedReached: true } : {}) })
      .where(eq(scanAiDay.day, day))
  const window = { limit: 'ai_budget', window_min: 24 * 60, window_start: `${day}T00:00:00.000Z`, used: after / MICRO, of: e.SCAN_AI_DAILY_USD } as const
  if (near) warnings.push({ ...window, level: 'near' })
  if (reached) warnings.push({ ...window, level: 'reached' })
  return reserved
}

/** What a typed URL means: `example.com` is `https://example.com`. */
const withScheme = (url: string) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`)

/** The engine's private-address guard: whether a URL may be scanned. */
export interface Guard {
  scannable: (url: string) => Promise<string>
}
const ENGINE_GUARD: Guard = { scannable }

/** The URL as the private-address guard accepts it, or why not, said plainly. */
async function guarded(typed: string, guard: Guard): Promise<string> {
  try {
    const url = await guard.scannable(withScheme(typed))
    const parsed = new URL(url)
    if (parsed.username || parsed.password) throw new ScanRefused(400, 'give the URL without a user name or password')
    return url
  } catch (error) {
    if (error instanceof ScanRefused) throw error
    if (error instanceof PrivateAddressError) throw new ScanRefused(400, `${error.host} can't be scanned: it is a private or reserved address`)
    const code = (error as { code?: string }).code
    if (code === 'ENOTFOUND' || code === 'ENODATA') throw new ScanRefused(400, `${typed} wasn't found: check the address`)
    throw new ScanRefused(400, (error as Error).message)
  }
}

export interface StartedScan {
  /** The link's token: given to the person who asked, never stored. */
  token: string
  /** The scan's id in the database, for its workflow. */
  id: string
}

/**
 * Starts a scan of `url` for the client whose request carried `headers`: refused (ScanRefused) when the deployment
 * isn't set up for scans, the URL can't be scanned, a limit is reached or the database can't be read or written. In
 * one transaction it takes one scan from the host's, the client's and the day's limits, reserves its AI budget and
 * records it, queued: all of it or none.
 */
export async function startScan(
  db: Db,
  { url: typed, headers }: { url: unknown; headers: Headers },
  e: Env,
  now = new Date(),
  guard: Guard = ENGINE_GUARD,
): Promise<StartedScan> {
  if (!e.SCAN_LIMIT_SECRET) throw new ScanRefused(503, 'scans are not set up on this deployment (SCAN_LIMIT_SECRET)')
  if (!mayMigrate(e)) throw new ScanRefused(503, "this preview shares production's database: scans run on production, or a preview with its own database")
  // STANDARDS_PRIVATE_HOSTS is for local tests: no deployment scans without the guard
  if (!guarding() && (isProduction(e) || e.VERCEL_ENV))
    throw new ScanRefused(503, 'the private-address guard is off (STANDARDS_PRIVATE_HOSTS): a deployment scans nothing without it')
  if (typeof typed !== 'string' || !typed.trim() || typed.length > MAX_URL) throw new ScanRefused(400, 'give the URL to scan, like https://example.com')
  const client = clientKey(headers, e)
  if (!client) throw new ScanRefused(503, "this request doesn't say who is asking (x-real-ip), so no limit can count it")

  const url = await guarded(typed.trim(), guard)
  const host = hostKey(url)
  const token = randomBytes(24).toString('base64url')
  const id = idOf(token)
  const day = now.toISOString().slice(0, 10)
  const hostWindow = windowOf(now, e.SCAN_HOST_WINDOW_MIN)
  const clientWindow = windowOf(now, e.SCAN_CLIENT_WINDOW_MIN)
  const dayWindow = windowOf(now, 24 * 60)
  // limits near or reached by this scan: logged once it is stored, since a refused scan takes nothing back
  const warnings: LimitWarning[] = []
  try {
    await stopStale(db, now)
    await db.transaction(async tx => {
      if (!(await take(tx, 'host', host, hostWindow.start, e.SCAN_PER_HOST)))
        throw new ScanRefused(
          429,
          `${host} was scanned a moment ago: to go easy on it, scan it again in ${minutes(hostWindow.secondsLeft)}`,
          'host',
          hostWindow.secondsLeft,
        )
      const clientCount = await taken(tx, 'ip', client, clientWindow.start, e.SCAN_PER_CLIENT)
      if (clientCount === undefined)
        throw new ScanRefused(
          429,
          `you have started your ${e.SCAN_PER_CLIENT} free scans for now: start the next one in ${minutes(clientWindow.secondsLeft)}`,
          'client',
          clientWindow.secondsLeft,
        )
      const dayCount = await taken(tx, 'all', 'all', dayWindow.start, e.SCAN_DAILY_CAP)
      if (dayCount === undefined) throw new ScanRefused(429, "today's free scans are used up: scan again tomorrow (UTC)", 'daily', dayWindow.secondsLeft)
      // The per-host limit warns of nothing: one scan a window, so every scan reaches it, and it spares the site, not us.
      const clientLevel = crossed(clientCount, e.SCAN_PER_CLIENT)
      if (clientLevel)
        warnings.push({
          limit: 'client',
          level: clientLevel,
          window_min: e.SCAN_CLIENT_WINDOW_MIN,
          window_start: clientWindow.start.toISOString(),
          used: clientCount,
          of: e.SCAN_PER_CLIENT,
        })
      const dayLevel = crossed(dayCount, e.SCAN_DAILY_CAP)
      if (dayLevel)
        warnings.push({
          limit: 'daily',
          level: dayLevel,
          window_min: 24 * 60,
          window_start: dayWindow.start.toISOString(),
          used: dayCount,
          of: e.SCAN_DAILY_CAP,
        })
      const aiReserved = await reserveAi(tx, day, e, warnings)
      await tx.insert(schema.anonymousScan).values({
        id,
        url,
        host,
        state: 'queued',
        aiDay: day,
        aiReserved,
        createdAt: now,
        expiresAt: new Date(now.getTime() + RETENTION_DAYS * DAY_MS),
      })
    })
  } catch (error) {
    if (error instanceof ScanRefused) throw error
    // The limits and the budget hold only while they can be read and written: without them, no scan. Logged by its
    // code alone: a database error can quote the values it was given, the URL among them.
    console.error(
      `anonymous scan refused: the limits or the AI budget could not be read or written (${(error as { code?: string }).code ?? (error as Error).name})`,
    )
    throw new ScanRefused(503, "scans can't start right now: try again in a few minutes")
  }
  for (const warning of warnings) warnLimit(warning)
  return { token, id }
}

/** A wait, said plainly: in minutes up to two hours, in hours past that. */
const minutes = (seconds: number) => {
  const m = Math.max(1, Math.ceil(seconds / 60))
  if (m >= 120) return `${Math.ceil(m / 60)} hours`
  return m === 1 ? 'a minute' : `${m} minutes`
}

export type ScanState = (typeof schema.anonymousScan.$inferSelect)['state']

/** A scan as its link shows it while it runs: where it is, and each result as it landed. */
export interface ScanView {
  state: ScanState
  url: string
  created_at: string
  expires_at: string
  /** Results so far: the item, and its state in the contract's words (`na` for not applicable). */
  landed: { item: string; state: string }[]
  error?: string
}

/** The scan a link's token opens, with its result once done; undefined for an unknown, malformed or expired one. */
export async function scanOf(db: Db, token: string, now = new Date()): Promise<{ view: ScanView; result?: ScanResult } | undefined> {
  if (!TOKEN.test(token)) return undefined
  const { anonymousScan } = schema
  const [row] = await db
    .select()
    .from(anonymousScan)
    .where(and(eq(anonymousScan.id, idOf(token)), gt(anonymousScan.expiresAt, now)))
  if (!row) return undefined
  // a scan whose workflow is gone reads as failed before the cleanup records it
  const stale = (row.state === 'queued' || row.state === 'running') && now.getTime() - (row.startedAt ?? row.createdAt).getTime() > SCAN_STALE_MS
  const state = stale ? 'failed' : row.state
  const error = stale ? STOPPED : row.error
  return {
    view: {
      state,
      url: row.url,
      created_at: row.createdAt.toISOString(),
      expires_at: row.expiresAt.toISOString(),
      landed: row.landed,
      ...(error ? { error } : {}),
    },
    // parsed again on the way out: jsonb keeps keys in its own order, the contract's comes back from its schema
    ...(state === 'done' && row.result ? { result: ScanResult.parse(row.result) } : {}),
  }
}

const STOPPED = 'the scan stopped before it finished'

/** Moves a queued scan to running; what to scan and what it may spend, or undefined when it isn't queued (already run). */
export async function claimScan(db: Db, id: string, now = new Date()) {
  const { anonymousScan } = schema
  const [claimed] = await db
    .update(anonymousScan)
    .set({ state: 'running', startedAt: now })
    .where(and(eq(anonymousScan.id, id), eq(anonymousScan.state, 'queued')))
    .returning({ url: anonymousScan.url, aiReserved: anonymousScan.aiReserved })
  return claimed
}

/**
 * One line the engine printed: a result is added to the scan's progress and its AI cost to its spend; the v1 contract
 * is checked and returned. Anything else is ignored.
 */
export async function recordLine(db: Db, id: string, line: string): Promise<{ result: ScanResult } | { invalid: string } | undefined> {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== 'object') return undefined
  const object = parsed as Record<string, unknown>
  if (object.type === 'result' && typeof object.item === 'string' && typeof object.state === 'string') {
    const cost = typeof object.cost_usd === 'number' && object.cost_usd > 0 ? Math.ceil(object.cost_usd * MICRO) : 0
    const { anonymousScan } = schema
    await db
      .update(anonymousScan)
      .set({
        landed: sql`${anonymousScan.landed} || ${JSON.stringify([{ item: object.item, state: contractState(object.state) }])}::jsonb`,
        aiSpent: sql`${anonymousScan.aiSpent} + ${cost}`,
      })
      .where(eq(anonymousScan.id, id))
    return undefined
  }
  if ('contract' in object) {
    const checked = ScanResult.safeParse(object)
    if (checked.success) return { result: checked.data }
    return { invalid: checked.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ') }
  }
  return undefined
}

/** How a scan ended: see `anonymous_scan.outcome`. */
export type ScanOutcome = NonNullable<(typeof schema.anonymousScan.$inferSelect)['outcome']>

/** How a scan ended: done with its result, or failed, how and why (a sentence the page shows), with the engine's exit code if it exited. */
export type Ended = { result: ScanResult; exitCode?: number } | { outcome: Exclude<ScanOutcome, 'done'>; error: string; exitCode?: number }

/** What the line logged for a finished scan is made of. */
const FINISHED = {
  id: schema.anonymousScan.id,
  outcome: schema.anonymousScan.outcome,
  exitCode: schema.anonymousScan.exitCode,
  startedAt: schema.anonymousScan.startedAt,
  finishedAt: schema.anonymousScan.finishedAt,
}

/**
 * The one line logged for each finished scan, to count how scans end and how long they run: the first 12 characters
 * of its id (a hash of its token, which opens nothing), its outcome, its run time in ms (from its claim; null when it
 * never started, or was lost: its end is only when the loss was noticed) and the engine's exit code. Never its URL,
 * the engine's output or who asked.
 */
function logFinished(scan: { id: string; outcome: ScanOutcome | null; exitCode: number | null; startedAt: Date | null; finishedAt: Date | null }) {
  const ms = scan.outcome !== 'lost' && scan.startedAt && scan.finishedAt ? scan.finishedAt.getTime() - scan.startedAt.getTime() : null
  console.info(JSON.stringify({ event: 'anonymous_scan.finished', scan: scan.id.slice(0, 12), outcome: scan.outcome, ms, exit: scan.exitCode }))
}

/** Ends a scan still queued or running, as `ended` says, and logs its line: once. */
export async function finishScan(db: Db, id: string, ended: Ended, now = new Date()) {
  const { anonymousScan } = schema
  const [finished] = await db
    .update(anonymousScan)
    .set(
      'result' in ended
        ? { state: 'done', outcome: 'done', result: ended.result, exitCode: ended.exitCode ?? null, finishedAt: now }
        : { state: 'failed', outcome: ended.outcome, error: ended.error, exitCode: ended.exitCode ?? null, finishedAt: now },
    )
    .where(and(eq(anonymousScan.id, id), inArray(anonymousScan.state, ['queued', 'running'])))
    .returning(FINISHED)
  if (finished) logFinished(finished)
}

/** Whether `signal` stopped the scan because its step's time ran out (AbortSignal.timeout). */
const timedOut = (signal?: AbortSignal) => signal?.aborted === true && signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'

/**
 * Runs a claimed scan with `executor` and records it as the lines come: the step a scan's workflow runs. `signal` is
 * the step's time: a scan it stops is `timed_out`. The engine's own output goes to no log and not to the scan: a
 * failed scan keeps a sentence.
 */
export async function runScan(db: Db, id: string, executor: Executor, signal?: AbortSignal): Promise<void> {
  const claimed = await claimScan(db, id)
  if (!claimed) return
  if (!executor.scan) throw new Error('this executor runs no scans')
  let result: ScanResult | undefined
  let invalid: string | undefined
  let exitCode: number | undefined
  try {
    const exited = await executor.scan(
      { runId: `scan-${id.slice(0, 12)}`, url: claimed.url, aiUsd: claimed.aiReserved / MICRO },
      async line => {
        const recorded = await recordLine(db, id, line)
        if (recorded && 'result' in recorded) result = recorded.result
        if (recorded && 'invalid' in recorded) invalid = recorded.invalid
      },
      signal,
    )
    exitCode = exited.exitCode
  } catch (error) {
    // stopped by its time: recorded below; anything else is the workflow's to record (`stopped`)
    if (!timedOut(signal)) throw error
  }
  if (result) return finishScan(db, id, { result, exitCode })
  if (timedOut(signal)) return finishScan(db, id, { outcome: 'timed_out', error: 'the scan ran out of time before it finished', exitCode })
  // the engine's own output stays out of the logs: it quotes the site (its URL, page text, names on it)
  if (invalid) console.error(`anonymous scan ${id.slice(0, 12)}: the result broke the contract: ${invalid}`)
  await finishScan(
    db,
    id,
    invalid
      ? { outcome: 'invalid', error: "the scan's result couldn't be read", exitCode }
      : { outcome: 'failed', error: "the scan couldn't finish", exitCode },
  )
}

/** Ends a scan whose run stopped (`stopped`), or whose workflow never started (`lost`), with why. */
export const failScan = (db: Db, id: string, why: string, outcome: 'stopped' | 'lost') => finishScan(db, id, { outcome, error: why })

/**
 * Gives a finished scan's AI reservation back to its day and counts what it spent: once. A scan that ran and didn't
 * finish may have spent more than it recorded, so it is charged at least its reservation; one that never started, what
 * it recorded (nothing).
 */
export async function settleAi(db: Db, id: string): Promise<void> {
  const { anonymousScan, scanAiDay } = schema
  await db.transaction(async tx => {
    const [scan] = await tx
      .select()
      .from(anonymousScan)
      .where(and(eq(anonymousScan.id, id), eq(anonymousScan.aiSettled, false), inArray(anonymousScan.state, ['done', 'failed'])))
      .for('update')
    if (!scan) return
    // a scan whose engine never started spent nothing; one that ran and failed may have spent more than it recorded
    const charged = scan.state === 'done' || !scan.startedAt ? scan.aiSpent : Math.max(scan.aiSpent, scan.aiReserved)
    if (scan.aiReserved || charged)
      await tx
        .update(scanAiDay)
        .set({ reserved: sql`greatest(${scanAiDay.reserved} - ${scan.aiReserved}, 0)`, spent: sql`${scanAiDay.spent} + ${charged}` })
        .where(eq(scanAiDay.day, scan.aiDay))
    await tx.update(anonymousScan).set({ aiSettled: true }).where(eq(anonymousScan.id, id))
  })
}

/**
 * Fails the scans whose workflow is gone (queued or running past SCAN_STALE_MS) and settles every finished scan's AI
 * reservation not yet settled: run when a scan starts, so a lost scan's share comes back at once, and by the cleanup.
 */
export async function stopStale(db: Db, now = new Date()) {
  const { anonymousScan } = schema
  const stale = await db
    .update(anonymousScan)
    .set({ state: 'failed', outcome: 'lost', error: STOPPED, finishedAt: now })
    .where(
      and(
        inArray(anonymousScan.state, ['queued', 'running']),
        or(
          and(isNotNull(anonymousScan.startedAt), lt(anonymousScan.startedAt, new Date(now.getTime() - SCAN_STALE_MS))),
          and(isNull(anonymousScan.startedAt), lt(anonymousScan.createdAt, new Date(now.getTime() - SCAN_STALE_MS))),
        ),
      ),
    )
    .returning(FINISHED)
  for (const scan of stale) logFinished(scan)
  const unsettled = await db
    .select({ id: anonymousScan.id })
    .from(anonymousScan)
    .where(and(eq(anonymousScan.aiSettled, false), inArray(anonymousScan.state, ['done', 'failed'])))
  for (const { id } of unsettled) await settleAi(db, id)
  return { stopped: stale.length, settled: unsettled.length }
}

/** Days counted again by each cleanup: every scan asked for on them is still kept (30 days), so the count is whole. */
const SUMMARY_DAYS = 28

/** One day's scans as `scan_day` keeps them and the cleanup logs them. */
export type ScanDay = Omit<typeof schema.scanDay.$inferSelect, 'updatedAt'>

const sameDay = (a: ScanDay, b: ScanDay) => (Object.keys(a) as (keyof ScanDay)[]).every(key => a[key] === b[key])

/**
 * Counts the finished scans of each of the last SUMMARY_DAYS whole days (UTC, by when they were asked for) into
 * `scan_day`: how many ended each way, how many without an outcome (ended before outcomes were kept: the day is
 * partial), and the run time's median, 95th percentile and longest, `lost` scans left out. Counted again each day, so
 * a missed cleanup or a scan finished late is still counted; yesterday gets a row even without scans. Returns the days
 * counted, oldest first, and those whose row was written for the first time or changed.
 */
export async function summarizeScans(db: Db, now = new Date()): Promise<{ days: ScanDay[]; changed: ScanDay[] }> {
  const { anonymousScan, scanDay } = schema
  const today = windowOf(now, 24 * 60).start
  const from = new Date(today.getTime() - SUMMARY_DAYS * DAY_MS)
  const ms = sql`case when ${anonymousScan.outcome} <> 'lost' then extract(epoch from (${anonymousScan.finishedAt} - ${anonymousScan.startedAt})) * 1000 end`
  const of = (outcome: ScanOutcome) => sql<number>`(count(*) filter (where ${anonymousScan.outcome} = ${outcome}))::int`
  const day = sql<string>`to_char(${anonymousScan.createdAt}, 'YYYY-MM-DD')`
  const counted = await db
    .select({
      day,
      done: of('done'),
      failed: of('failed'),
      invalid: of('invalid'),
      timedOut: of('timed_out'),
      stopped: of('stopped'),
      lost: of('lost'),
      unrecorded: sql<number>`(count(*) filter (where ${anonymousScan.outcome} is null))::int`,
      p50Ms: sql<number | null>`round(percentile_cont(0.5) within group (order by ${ms}))::int`,
      p95Ms: sql<number | null>`round(percentile_cont(0.95) within group (order by ${ms}))::int`,
      maxMs: sql<number | null>`round(max(${ms}))::int`,
    })
    .from(anonymousScan)
    .where(and(inArray(anonymousScan.state, ['done', 'failed']), gte(anonymousScan.createdAt, from), lt(anonymousScan.createdAt, today)))
    .groupBy(day)
    .orderBy(day)
  const yesterday = new Date(today.getTime() - DAY_MS).toISOString().slice(0, 10)
  const none = { done: 0, failed: 0, invalid: 0, timedOut: 0, stopped: 0, lost: 0, unrecorded: 0, p50Ms: null, p95Ms: null, maxMs: null }
  const days = counted.some(row => row.day === yesterday) ? counted : [...counted, { day: yesterday, ...none }]
  const stored = new Map(
    (
      await db
        .select()
        .from(scanDay)
        .where(gte(scanDay.day, from.toISOString().slice(0, 10)))
    ).map(({ updatedAt: _, ...row }) => [row.day, row]),
  )
  const changed = days.filter(row => {
    const before = stored.get(row.day)
    return !before || !sameDay(before, row)
  })
  for (const row of changed) {
    const written = { ...row, updatedAt: now }
    await db.insert(scanDay).values(written).onConflictDoUpdate({ target: scanDay.day, set: written })
  }
  return { days, changed }
}

/**
 * The daily cleanup: scans whose workflow is gone are failed and their AI reservation settled; the last days' scans
 * are counted into `scan_day`, and yesterday's logged in one line when its row is new or changed (`scan_day` is what
 * to count from; the line is a notice); then scans past their 30 days are deleted, with their results, and limit
 * windows and budget days past use.
 */
export async function expireScans(db: Db, now = new Date(), e: Env = env()) {
  const { anonymousScan, scanLimit, scanAiDay } = schema
  const { stopped, settled } = await stopStale(db, now)
  const { days, changed } = await summarizeScans(db, now)
  const yesterday = new Date(windowOf(now, 24 * 60).start.getTime() - DAY_MS).toISOString().slice(0, 10)
  const logged = changed.find(row => row.day === yesterday)
  if (logged) {
    const { timedOut, p50Ms, p95Ms, maxMs, ...counts } = logged
    console.info(JSON.stringify({ event: 'anonymous_scan.day', ...counts, timed_out: timedOut, p50_ms: p50Ms, p95_ms: p95Ms, max_ms: maxMs }))
  }
  const deleted = await db.delete(anonymousScan).where(lte(anonymousScan.expiresAt, now)).returning({ id: anonymousScan.id })
  await db.delete(scanLimit).where(lt(scanLimit.windowStart, new Date(now.getTime() - limitKeepMs(e))))
  const oldDay = new Date(now.getTime() - RETENTION_DAYS * DAY_MS).toISOString().slice(0, 10)
  await db.delete(scanAiDay).where(lt(scanAiDay.day, oldDay))
  return { deleted: deleted.length, stopped, settled, summarized: days.length }
}
