// The free anonymous scan of a URL: anyone may start one, within the limits; the execution layer's executor runs the
// engine's scan in a Workflow; its result is read by its link alone, and deleted after 30 days. Every guard fails
// closed: a URL the private-address guard refuses, a limit reached, or a database that can't be read refuses the scan.
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { and, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm'
import { getDomain } from 'tldts'
import { guarding, PrivateAddressError, scannable } from '../../../../engine/core/guard/index.ts'
import { type Db, schema } from '../db/index.ts'
import { type Env, isProduction, mayMigrate } from '../env/index.ts'
import type { Executor } from '../execution/index.ts'
import { contractState, ScanResult } from './contract.ts'

/** How long a result is kept, and readable by its link: the promise made on the checker page (trust.md). */
export const RETENTION_DAYS = 30
/** A scan still queued or running this long after it was asked for has stopped: its workflow is gone. */
export const SCAN_STALE_MS = 20 * 60_000
/** Limit windows are kept this long after they start, then deleted: none is longer than a day. */
const LIMIT_KEEP_MS = 2 * 86_400_000
const DAY_MS = 86_400_000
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
  return taken.length > 0
}

/**
 * What this scan's AI-judged items may spend, in millionths of a USD, reserved from the day's budget under a row lock:
 * a whole SCAN_AI_PER_SCAN_USD, or nothing when less than that is left or no budget is set (they pause; the rest runs).
 */
async function reserveAi(tx: Tx, day: string, e: Env): Promise<number> {
  if (e.SCAN_AI_DAILY_USD === undefined) return 0
  const { scanAiDay } = schema
  await tx.insert(scanAiDay).values({ day }).onConflictDoNothing()
  const [row] = await tx.select().from(scanAiDay).where(eq(scanAiDay.day, day)).for('update')
  if (!row) throw new Error(`the AI budget's day ${day} has no row`)
  const perScan = Math.round(e.SCAN_AI_PER_SCAN_USD * MICRO)
  if (Math.round(e.SCAN_AI_DAILY_USD * MICRO) - row.spent - row.reserved < perScan) return 0
  await tx
    .update(scanAiDay)
    .set({ reserved: sql`${scanAiDay.reserved} + ${perScan}` })
    .where(eq(scanAiDay.day, day))
  return perScan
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
      if (!(await take(tx, 'ip', client, clientWindow.start, e.SCAN_PER_CLIENT)))
        throw new ScanRefused(
          429,
          `you have started ${e.SCAN_PER_CLIENT} scans in a short while: start the next one in ${minutes(clientWindow.secondsLeft)}`,
          'client',
          clientWindow.secondsLeft,
        )
      if (!(await take(tx, 'all', 'all', dayWindow.start, e.SCAN_DAILY_CAP)))
        throw new ScanRefused(429, "today's free scans are used up: scan again tomorrow (UTC)", 'daily', dayWindow.secondsLeft)
      const aiReserved = await reserveAi(tx, day, e)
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
  return { token, id }
}

const minutes = (seconds: number) => {
  const m = Math.max(1, Math.ceil(seconds / 60))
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

/** Ends a running scan: done with its result, or failed with why. */
export async function finishScan(db: Db, id: string, ended: { result?: ScanResult; error?: string }, now = new Date()) {
  const { anonymousScan } = schema
  await db
    .update(anonymousScan)
    .set(ended.result ? { state: 'done', result: ended.result, finishedAt: now } : { state: 'failed', error: ended.error ?? STOPPED, finishedAt: now })
    .where(and(eq(anonymousScan.id, id), inArray(anonymousScan.state, ['queued', 'running'])))
}

/**
 * Runs a claimed scan with `executor` and records it as the lines come: the step a scan's workflow runs. The engine's
 * own output goes to the log, never to the scan: a failed scan keeps a sentence.
 */
export async function runScan(db: Db, id: string, executor: Executor, signal?: AbortSignal): Promise<void> {
  const claimed = await claimScan(db, id)
  if (!claimed) return
  if (!executor.scan) throw new Error('this executor runs no scans')
  let result: ScanResult | undefined
  let invalid: string | undefined
  const outcome = await executor.scan(
    { runId: `scan-${id.slice(0, 12)}`, url: claimed.url, aiUsd: claimed.aiReserved / MICRO },
    async line => {
      const recorded = await recordLine(db, id, line)
      if (recorded && 'result' in recorded) result = recorded.result
      if (recorded && 'invalid' in recorded) invalid = recorded.invalid
    },
    signal,
  )
  if (result) return finishScan(db, id, { result })
  // the engine's own output stays out of the logs: it quotes the site (its URL, page text, names on it)
  console.error(`anonymous scan ${id.slice(0, 12)} failed (exit ${outcome.exitCode})${invalid ? `: the result broke the contract: ${invalid}` : ''}`)
  await finishScan(db, id, { error: invalid ? "the scan's result couldn't be read" : "the scan couldn't finish" })
}

/** Ends a scan whose run stopped, with why. */
export const failScan = (db: Db, id: string, why: string) => finishScan(db, id, { error: why })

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
    .set({ state: 'failed', error: STOPPED, finishedAt: now })
    .where(
      and(
        inArray(anonymousScan.state, ['queued', 'running']),
        or(
          and(isNotNull(anonymousScan.startedAt), lt(anonymousScan.startedAt, new Date(now.getTime() - SCAN_STALE_MS))),
          and(isNull(anonymousScan.startedAt), lt(anonymousScan.createdAt, new Date(now.getTime() - SCAN_STALE_MS))),
        ),
      ),
    )
    .returning({ id: anonymousScan.id })
  const unsettled = await db
    .select({ id: anonymousScan.id })
    .from(anonymousScan)
    .where(and(eq(anonymousScan.aiSettled, false), inArray(anonymousScan.state, ['done', 'failed'])))
  for (const { id } of unsettled) await settleAi(db, id)
  return { stopped: stale.length, settled: unsettled.length }
}

/**
 * The daily cleanup: scans past their 30 days are deleted, with their results; scans whose workflow is gone are failed
 * and their AI reservation settled; limit windows and budget days past use are deleted.
 */
export async function expireScans(db: Db, now = new Date()) {
  const { anonymousScan, scanLimit, scanAiDay } = schema
  const { stopped, settled } = await stopStale(db, now)
  const deleted = await db.delete(anonymousScan).where(lte(anonymousScan.expiresAt, now)).returning({ id: anonymousScan.id })
  await db.delete(scanLimit).where(lt(scanLimit.windowStart, new Date(now.getTime() - LIMIT_KEEP_MS)))
  const oldDay = new Date(now.getTime() - RETENTION_DAYS * DAY_MS).toISOString().slice(0, 10)
  await db.delete(scanAiDay).where(lt(scanAiDay.day, oldDay))
  return { deleted: deleted.length, stopped, settled }
}
