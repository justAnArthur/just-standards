// The free anonymous scan's guards, each failing closed: the private-address guard, the per-client, per-host and daily
// limits, the shared AI budget, a store that can't be read; the 30-day deletion; and the v1 contract it returns.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { eq, sql } from 'drizzle-orm'
import sample from 'just-standards/contract/sample-result.json' with { type: 'json' }
import { type Db, memoryDb, schema } from '../db/index.ts'
import { env, withEnv } from '../env/index.ts'
import { type Executor, FakeExecutor, type ScanRequest, scanEnv } from '../execution/index.ts'
import {
  claimScan,
  clientKey,
  expireScans,
  failScan,
  finishScan,
  idOf,
  recordLine,
  runScan,
  ScanRefused,
  ScanResult,
  scanOf,
  settleAi,
  startScan,
  windowOf,
} from './index.ts'

const SECRET = 'a-test-secret-that-is-long-enough-1234'
const T0 = new Date('2026-12-14T10:00:00.000Z')
const MIN = 60_000
const DAY = 86_400_000

let db: Db
let restore: () => void
beforeEach(async () => {
  db = await memoryDb()
  // the guard is on, whatever a preload says: no test here lets a private host through
  restore = withEnv({ STANDARDS_PRIVATE_HOSTS: undefined })
})
afterEach(() => restore())

/** The web app's environment for scans, with `vars` over it. */
const scanEnvOf = (vars: Record<string, string | undefined> = {}) => env({ NODE_ENV: 'test', SCAN_LIMIT_SECRET: SECRET, ...vars })
/** A request's headers from the client at `ip`. */
const from = (ip: string) => new Headers({ 'x-real-ip': ip })

/** Public addresses as literals: the guard accepts them without a DNS lookup, so the tests need no network. */
const PUBLIC = ['93.184.215.14', '1.1.1.1', '8.8.8.8', '9.9.9.9', '208.67.222.222']
const site = (i: number) => `https://${PUBLIC[i]}/`

async function refusal(promise: Promise<unknown>): Promise<ScanRefused> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  if (!(error instanceof ScanRefused)) throw new Error(`expected a refusal, got ${String(error)}`)
  return error
}

const count = async (table: typeof schema.scanLimit | typeof schema.anonymousScan) => (await db.select().from(table)).length

/** Every line `run` logs (info, warn and error), as written. */
async function logsOf(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = []
  const { info, warn, error } = console
  const keep = (...args: unknown[]) =>
    void lines.push(args.map(arg => (arg instanceof Error ? `${arg.message} ${JSON.stringify(arg)}` : String(arg))).join(' '))
  console.info = keep
  console.warn = keep
  console.error = keep
  try {
    await run()
  } finally {
    Object.assign(console, { info, warn, error })
  }
  return lines
}

/** The structured lines among `lines` for `event`, without it. */
const events = (lines: string[], event: string) =>
  lines
    .filter(line => line.startsWith('{'))
    .map(line => JSON.parse(line) as Record<string, unknown>)
    .filter(line => line.event === event)
    .map(({ event: _, ...rest }) => rest)

/** Names taken as they are, without a network. */
const NAMES = { scannable: async (url: string) => new URL(url).href }

describe('the private-address guard', () => {
  test.each([
    'http://127.0.0.1/',
    'http://localhost:3000/',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/',
    'http://192.168.1.1/admin',
    'http://[::1]/',
    'http://0.0.0.0/',
    'http://100.64.0.1/',
  ])('refuses %s before anything is taken or stored', async url => {
    const refused = await refusal(startScan(db, { url, headers: from('203.0.113.9') }, scanEnvOf(), T0))
    expect(refused.status).toBe(400)
    expect(refused.message).toContain("can't be scanned")
    expect(await count(schema.scanLimit)).toBe(0)
    expect(await count(schema.anonymousScan)).toBe(0)
  })

  test('refuses what isn’t an http(s) URL, and a URL with a user name', async () => {
    for (const url of ['file:///etc/passwd', 'ftp://93.184.215.14/', 'https://user:pass@93.184.215.14/', '', 42]) {
      expect((await refusal(startScan(db, { url, headers: from('203.0.113.9') }, scanEnvOf(), T0))).status).toBe(400)
    }
    expect(await count(schema.anonymousScan)).toBe(0)
  })

  test('takes a URL without a scheme as https', async () => {
    const { id } = await startScan(db, { url: PUBLIC[0], headers: from('203.0.113.9') }, scanEnvOf(), T0)
    const [row] = await db.select().from(schema.anonymousScan)
    expect(row).toMatchObject({ id, url: `https://${PUBLIC[0]}/`, host: PUBLIC[0], state: 'queued' })
  })

  test('production, and any Vercel deployment, refuses every scan while the guard is switched off', async () => {
    const off = withEnv({ STANDARDS_PRIVATE_HOSTS: '*' })
    try {
      for (const vars of [{ NODE_ENV: 'production' }, { VERCEL_ENV: 'preview', PREVIEW_DB_BRANCHED: '1' }, { VERCEL_ENV: 'development' }]) {
        const refused = await refusal(startScan(db, { url: site(0), headers: from('203.0.113.9') }, scanEnvOf(vars), T0))
        expect(refused.status).toBe(503)
        expect(refused.message).toContain('private-address guard is off')
      }
    } finally {
      off()
    }
  })
})

describe('the limits', () => {
  test('per client: the next scan in the window is refused with when to try again; another client may scan', async () => {
    const e = scanEnvOf({ SCAN_PER_CLIENT: '2', SCAN_CLIENT_WINDOW_MIN: '60' })
    await startScan(db, { url: site(0), headers: from('203.0.113.1') }, e, T0)
    await startScan(db, { url: site(1), headers: from('203.0.113.1') }, e, T0)
    const refused = await refusal(startScan(db, { url: site(2), headers: from('203.0.113.1') }, e, T0))
    expect(refused).toMatchObject({ status: 429, limit: 'client', retryAfter: 3600 })
    await startScan(db, { url: site(2), headers: from('203.0.113.2') }, e, T0)
    // the next window lets the first client scan again
    await startScan(db, { url: site(3), headers: from('203.0.113.1') }, e, new Date(T0.getTime() + 61 * MIN))
  })

  test('the client is counted by an HMAC of its address, never the address', async () => {
    await startScan(db, { url: site(0), headers: from('203.0.113.77') }, scanEnvOf(), T0)
    const keys = (await db.select().from(schema.scanLimit)).map(row => row.key)
    expect(keys.join(' ')).not.toContain('203.0.113.77')
  })

  test('an IPv6 client is counted by its /64, which it can rotate within; an IPv4-mapped address as the IPv4 one', () => {
    const e = scanEnvOf()
    const key = (ip: string) => clientKey(from(ip), e)
    expect(key('2001:db8:1:2::1')).toBe(key('2001:db8:1:2:ffff:abcd:0:9')!)
    expect(key('2001:0db8:0001:0002:0000:0000:0000:0001')).toBe(key('2001:db8:1:2::1')!)
    expect(key('2001:db8:1:3::1')).not.toBe(key('2001:db8:1:2::1')!)
    expect(key('::ffff:203.0.113.1')).toBe(key('203.0.113.1')!)
    // the mapped address in every form it is written: compressed, written out, in hex, in capitals
    for (const mapped of ['0:0:0:0:0:ffff:203.0.113.1', '0000:0000:0000:0000:0000:FFFF:203.0.113.1', '::ffff:cb00:7101', '::FFFF:CB00:7101'])
      expect(key(mapped)).toBe(key('203.0.113.1')!)
    expect(key('203.0.113.1')).not.toBe(key('203.0.113.2')!)
  })

  test('per host: one scan of a site in its window, whoever asks, www. or not', async () => {
    const e = scanEnvOf({ SCAN_PER_HOST: '1', SCAN_HOST_WINDOW_MIN: '15' })
    await startScan(db, { url: 'https://93.184.215.14/a', headers: from('203.0.113.1') }, e, T0)
    const refused = await refusal(startScan(db, { url: 'https://93.184.215.14/b', headers: from('203.0.113.2') }, e, new Date(T0.getTime() + 5 * MIN)))
    expect(refused).toMatchObject({ status: 429, limit: 'host', retryAfter: 600 })
    expect(refused.message).toContain('scan it again in 10 minutes')
    await startScan(db, { url: 'https://93.184.215.14/c', headers: from('203.0.113.2') }, e, new Date(T0.getTime() + 15 * MIN))
  })

  test('per target domain: subdomains share one limit, a platform’s sites (github.io) don’t, nor do sites behind one shared address', async () => {
    const e = scanEnvOf({ SCAN_PER_HOST: '1' })
    // names taken as they are, without a network: what is counted is the name, not the address it resolves to
    const guard = { scannable: async (url: string) => new URL(url).href }
    const start = (url: string, ip: string) => startScan(db, { url, headers: from(ip) }, e, T0, guard)
    await start('https://shop.example.co.uk/', '203.0.113.1')
    expect(await refusal(start('https://blog.example.co.uk/', '203.0.113.2'))).toMatchObject({ status: 429, limit: 'host' })
    await start('https://alice.github.io/', '203.0.113.3')
    await start('https://bob.github.io/', '203.0.113.4')
    // a dozen sites on one anycast address (a CDN): scanning them all can't block the next one
    for (let i = 0; i < 12; i++) await start(`https://site-${i}.test/`, `203.0.113.${10 + i}`)
  })

  test('an IP literal target is counted by its address: an IPv6 one by its /64', async () => {
    const e = scanEnvOf({ SCAN_PER_HOST: '1' })
    await startScan(db, { url: 'https://[2606:4700:1:2::1]/', headers: from('203.0.113.1') }, e, T0)
    expect(await refusal(startScan(db, { url: 'https://[2606:4700:1:2::99]/', headers: from('203.0.113.2') }, e, T0))).toMatchObject({ limit: 'host' })
  })

  test('the daily cap: refused once reached, and a refusal takes nothing from the other limits', async () => {
    const e = scanEnvOf({ SCAN_DAILY_CAP: '2' })
    await startScan(db, { url: site(0), headers: from('203.0.113.1') }, e, T0)
    await startScan(db, { url: site(1), headers: from('203.0.113.2') }, e, T0)
    const refused = await refusal(startScan(db, { url: site(2), headers: from('203.0.113.3') }, e, T0))
    expect(refused).toMatchObject({ status: 429, limit: 'daily' })
    // the refused scan's host and client windows were rolled back with it
    const rows = await db.select().from(schema.scanLimit)
    expect(rows.find(row => row.kind === 'host' && row.key === PUBLIC[2])).toBeUndefined()
    expect(rows.filter(row => row.kind === 'ip')).toHaveLength(2)
    // tomorrow (UTC) it scans
    await startScan(db, { url: site(2), headers: from('203.0.113.3') }, e, new Date('2026-12-15T00:00:01.000Z'))
  })

  test('by default a client may start 5 scans a UTC day, hours apart or not, and the day 1000 in all', async () => {
    const e = scanEnvOf()
    expect(e.SCAN_DAILY_CAP).toBe(1000)
    const at = (hours: number) => new Date(T0.getTime() + hours * 60 * MIN)
    for (let i = 0; i < 5; i++) await startScan(db, { url: `https://site-${i}.test/`, headers: from('203.0.113.1') }, e, at(i * 2), NAMES)
    // 18:00: six hours to UTC midnight
    const refused = await refusal(startScan(db, { url: 'https://site-5.test/', headers: from('203.0.113.1') }, e, at(8), NAMES))
    expect(refused).toMatchObject({ status: 429, limit: 'client', retryAfter: 6 * 3600 })
    expect(refused.message).toContain('in 6 hours')
    await startScan(db, { url: 'https://site-5.test/', headers: from('203.0.113.1') }, e, new Date('2026-12-15T00:00:01.000Z'), NAMES)
  })

  test('a warning is logged as the per-client limit and the daily cap cross 80% and as they are reached: once each, never naming the client', async () => {
    const e = scanEnvOf({ SCAN_DAILY_CAP: '10' })
    let n = 0
    const start = (ip: string) => startScan(db, { url: `https://site-${n++}.test/`, headers: from(ip) }, e, T0, NAMES)
    const lines = await logsOf(async () => {
      for (let i = 0; i < 5; i++) await start('203.0.113.1')
      // refused: nothing more is crossed
      await refusal(start('203.0.113.1'))
      for (let i = 0; i < 5; i++) await start(`203.0.113.${10 + i}`)
      await refusal(start('203.0.113.20'))
    })
    const client = { limit: 'client', window_min: 1440, window_start: '2026-12-14T00:00:00.000Z', of: 5 }
    const daily = { limit: 'daily', window_min: 1440, window_start: '2026-12-14T00:00:00.000Z', of: 10 }
    expect(events(lines, 'anonymous_scan.limit')).toEqual([
      { ...client, level: 'near', used: 4 },
      { ...client, level: 'reached', used: 5 },
      { ...daily, level: 'near', used: 8 },
      { ...daily, level: 'reached', used: 10 },
    ])
    const hmac = clientKey(from('203.0.113.1'), e)!
    for (const line of lines) {
      expect(line).not.toContain('203.0.113')
      expect(line).not.toContain(hmac)
    }
  })

  test('a limit crossed by a scan refused later in its transaction warns of nothing: the scan took nothing', async () => {
    const e = scanEnvOf({ SCAN_DAILY_CAP: '4' })
    let n = 0
    const start = (ip: string) => startScan(db, { url: `https://site-${n++}.test/`, headers: from(ip) }, e, T0, NAMES)
    for (let i = 0; i < 3; i++) await start('203.0.113.1')
    await start('203.0.113.2')
    // the client's 4th would cross its 80%, but the day is used up: rolled back, so not logged
    const lines = await logsOf(() => refusal(start('203.0.113.1')))
    expect(events(lines, 'anonymous_scan.limit')).toEqual([])
  })

  test('a limit store that can’t be read or written refuses the scan', async () => {
    await db.execute(sql`drop table scan_limit`)
    const refused = await refusal(startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf(), T0))
    expect(refused.status).toBe(503)
    expect(await count(schema.anonymousScan)).toBe(0)
  })

  test('without SCAN_LIMIT_SECRET, or in production without the client address, no scan starts', async () => {
    expect((await refusal(startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf({ SCAN_LIMIT_SECRET: undefined }), T0))).status).toBe(503)
    const production = scanEnvOf({ VERCEL_ENV: 'production' })
    const headers = new Headers({ 'x-forwarded-for': '203.0.113.1' })
    expect((await refusal(startScan(db, { url: site(0), headers }, production, T0))).status).toBe(503)
  })

  test('self-hosted production trusts no client-sent address: only the header its configured proxy sets', async () => {
    const selfHosted = scanEnvOf({ NODE_ENV: 'production' })
    expect((await refusal(startScan(db, { url: site(0), headers: from('203.0.113.1') }, selfHosted, T0))).status).toBe(503)
    const proxied = scanEnvOf({ NODE_ENV: 'production', SCAN_CLIENT_IP_HEADER: 'x-client-ip' })
    expect((await refusal(startScan(db, { url: site(0), headers: from('203.0.113.1') }, proxied, T0))).status).toBe(503)
    await startScan(db, { url: site(0), headers: new Headers({ 'x-client-ip': '203.0.113.1', 'x-real-ip': '198.51.100.1' }) }, proxied, T0)
    expect(clientKey(new Headers({ 'x-client-ip': '203.0.113.1', 'x-real-ip': '198.51.100.1' }), proxied)).toBe(
      clientKey(new Headers({ 'x-client-ip': '203.0.113.1' }), proxied)!,
    )
  })

  test('the trusted header must carry one address, and x-forwarded-for (which a client can prepend to) is never trusted', async () => {
    const proxied = scanEnvOf({ NODE_ENV: 'production', SCAN_CLIENT_IP_HEADER: 'x-client-ip' })
    for (const value of ['not-an-ip', '203.0.113.1, 10.0.0.1', '', 'local'])
      expect((await refusal(startScan(db, { url: site(0), headers: new Headers({ 'x-client-ip': value }) }, proxied, T0))).status).toBe(503)
    for (const name of ['x-forwarded-for', 'X-Forwarded-For', 'forwarded']) expect(() => scanEnvOf({ SCAN_CLIENT_IP_HEADER: name })).toThrow()
  })

  test("a preview sharing production's database starts no scan", async () => {
    expect((await refusal(startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf({ VERCEL_ENV: 'preview' }), T0))).status).toBe(503)
  })
})

/** An executor that keeps the requests it got and answers as the fake does. */
function recording(lines?: string[]): { executor: Executor; requests: ScanRequest[] } {
  const fake = new FakeExecutor(0)
  const requests: ScanRequest[] = []
  return {
    requests,
    executor: {
      run: fake.run.bind(fake),
      async scan(request, onLine, signal) {
        requests.push(request)
        if (!lines) return fake.scan(request, onLine, signal)
        for (const line of lines) await onLine(line)
        return { exitCode: 0, stderr: '' }
      },
    },
  }
}

const aiDay = async () => (await db.select().from(schema.scanAiDay))[0]

describe('the daily AI budget, shared through the database', () => {
  test('each scan reserves its share; once less than a share is left, the scan runs with AI paused', async () => {
    const e = scanEnvOf({ SCAN_AI_DAILY_USD: '0.25', SCAN_AI_PER_SCAN_USD: '0.1' })
    const { executor, requests } = recording()
    // three scans running at once
    const ids: string[] = []
    for (const i of [0, 1, 2]) ids.push((await startScan(db, { url: site(i), headers: from(`203.0.113.${i}`) }, e, T0)).id)
    expect(await aiDay()).toMatchObject({ day: '2026-12-14', reserved: 200_000, spent: 0 })
    for (const id of ids) await runScan(db, id, executor)
    expect(requests.map(request => request.aiUsd)).toEqual([0.1, 0.1, 0])
  })

  test('a warning is logged as the day’s AI budget crosses 80% and as its last share is reserved: once each', async () => {
    const e = scanEnvOf({ SCAN_AI_DAILY_USD: '0.5', SCAN_AI_PER_SCAN_USD: '0.1' })
    const lines = await logsOf(async () => {
      for (const i of [0, 1, 2, 3, 4, 5]) await startScan(db, { url: `https://site-${i}.test/`, headers: from(`203.0.113.${i}`) }, e, T0, NAMES)
    })
    const ai = { limit: 'ai_budget', window_min: 1440, window_start: '2026-12-14T00:00:00.000Z', of: 0.5 }
    expect(events(lines, 'anonymous_scan.limit')).toEqual([
      { ...ai, level: 'near', used: 0.4 },
      { ...ai, level: 'reached', used: 0.5 },
    ])
  })

  test('the AI budget warns once a day of each, though settled scans give their shares back and it is crossed again', async () => {
    const e = scanEnvOf({ SCAN_AI_DAILY_USD: '0.5', SCAN_AI_PER_SCAN_USD: '0.1' })
    let n = 0
    /** Starts `count` scans, then runs and settles them: they spend nothing, so their shares come back. */
    async function round(count: number) {
      const ids: string[] = []
      for (let i = 0; i < count; i++) ids.push((await startScan(db, { url: `https://site-${n}.test/`, headers: from(`203.0.113.${n++}`) }, e, T0, NAMES)).id)
      for (const id of ids) {
        await runScan(db, id, new FakeExecutor(0))
        await settleAi(db, id)
      }
    }
    const lines = await logsOf(async () => {
      await round(4) // crosses 80%, then gives it all back
      await round(5) // crosses 80% again and takes the last share
      await round(6) // crosses both again
    })
    expect(await aiDay()).toMatchObject({ reserved: 0, spent: 0, warnedNear: true, warnedReached: true })
    expect(events(lines, 'anonymous_scan.limit').map(line => [line.level, line.used])).toEqual([
      ['near', 0.4],
      ['reached', 0.5],
    ])
  })

  test('with no budget set, every scan runs with AI paused', async () => {
    const { executor, requests } = recording()
    const { id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf(), T0)
    await runScan(db, id, executor)
    expect(requests[0]!.aiUsd).toBe(0)
  })

  test('a scan with nothing to spend gets a zero budget, so the engine pauses its AI-judged items, and the judge gets no key', () => {
    const zero = scanEnv({ runId: 'r', url: site(0), aiUsd: 0 }, { claude: { ANTHROPIC_API_KEY: 'sk-ant-test-0000000000' } })
    expect(zero).toMatchObject({ STANDARDS_AI_RUN_USD: '0' })
    expect(zero.STANDARDS_AI_DAILY_USD).toBeUndefined()
    expect(zero.ANTHROPIC_API_KEY).toBeUndefined()
    // with a run budget of 0 the engine lets no AI call through: its AI-judged items are `error` with the reason
    // `budget` (engine/core/checks/scan.test.ts, runBudget), "couldn't measure" in the contract
    // a subscription's token never goes to a hosted scan, only the API key, and only when it may spend
    const paid = scanEnv(
      { runId: 'r', url: site(0), aiUsd: 0.1 },
      { claude: { ANTHROPIC_API_KEY: 'sk-ant-test-0000000000', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-0000000000' } },
    )
    expect(paid).toMatchObject({ STANDARDS_AI_RUN_USD: '0.1', ANTHROPIC_API_KEY: 'sk-ant-test-0000000000' })
    expect(paid.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
  })

  test('what a finished scan spent is counted and its reservation given back, once', async () => {
    const e = scanEnvOf({ SCAN_AI_DAILY_USD: '1', SCAN_AI_PER_SCAN_USD: '0.1' })
    const result = JSON.stringify({ type: 'result', item: 'ai-visibility/answers', state: 'pass', evidence: 'x', checked_at: T0.toISOString(), cost_usd: 0.03 })
    const { executor } = recording([result, JSON.stringify({ ...sample, url: site(0) })])
    const { id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, e, T0)
    expect(await aiDay()).toMatchObject({ reserved: 100_000, spent: 0 })
    await runScan(db, id, executor)
    await settleAi(db, id)
    await settleAi(db, id)
    expect(await aiDay()).toMatchObject({ reserved: 0, spent: 30_000 })
  })

  test('a scan that failed is charged at least its reservation: what it spent unseen counts', async () => {
    const e = scanEnvOf({ SCAN_AI_DAILY_USD: '1', SCAN_AI_PER_SCAN_USD: '0.1' })
    const { executor } = recording(['not json'])
    const { id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, e, T0)
    await runScan(db, id, executor)
    await settleAi(db, id)
    expect(await aiDay()).toMatchObject({ reserved: 0, spent: 100_000 })
  })

  test('a scan whose workflow never ran gives its share back when the next scan starts, not hours later', async () => {
    const e = scanEnvOf({ SCAN_AI_DAILY_USD: '0.1', SCAN_AI_PER_SCAN_USD: '0.1' })
    const { executor, requests } = recording()
    // its workflow never starts: it stays queued with the whole day's budget reserved
    const { id: lost } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, e, T0)
    const later = new Date(T0.getTime() + 21 * MIN)
    const { id } = await startScan(db, { url: site(1), headers: from('203.0.113.2') }, e, later)
    await runScan(db, id, executor)
    expect(requests.map(request => request.aiUsd)).toEqual([0.1])
    const [row] = await db.select().from(schema.anonymousScan).where(eq(schema.anonymousScan.id, lost))
    expect(row).toMatchObject({ state: 'failed', aiSettled: true, aiSpent: 0 })
  })

  test('a ledger that can’t be read refuses the scan, never runs it unlimited', async () => {
    await db.execute(sql`drop table scan_ai_day`)
    const e = scanEnvOf({ SCAN_AI_DAILY_USD: '1' })
    const refused = await refusal(startScan(db, { url: site(0), headers: from('203.0.113.1') }, e, T0))
    expect(refused.status).toBe(503)
    expect(await count(schema.anonymousScan)).toBe(0)
  })
})

describe('a scan’s life', () => {
  test('done: its progress as results land, then exactly the v1 contract, readable by its link only', async () => {
    const { token, id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf(), T0)
    expect((await scanOf(db, token, T0))!.view).toMatchObject({ state: 'queued', url: site(0), landed: [] })
    await runScan(db, id, new FakeExecutor(0))
    const read = (await scanOf(db, token))!
    expect(read.view.state).toBe('done')
    expect(read.view.landed).toHaveLength(sample.findings.length + sample.not_applicable.length)
    expect(read.view.landed[0]).toEqual({ item: sample.findings[0]!.item, state: sample.findings[0]!.state })
    expect(ScanResult.parse(read.result)).toEqual(read.result!)
    expect(read.result).toMatchObject({ url: site(0), findings: sample.findings, summary: sample.summary })
    // the token isn't stored: the row is keyed by its hash
    const [row] = await db.select().from(schema.anonymousScan)
    expect(row!.id).toBe(idOf(token))
    expect(JSON.stringify(row)).not.toContain(token)
    // another link, a malformed one or the id itself opens nothing
    expect(await scanOf(db, 'A'.repeat(32))).toBeUndefined()
    expect(await scanOf(db, '../etc')).toBeUndefined()
    expect(await scanOf(db, id)).toBeUndefined()
  })

  test('a result that breaks the contract is not kept: the scan fails', async () => {
    const { token, id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf(), T0)
    const { executor } = recording([JSON.stringify({ ...sample, url: site(0), visitor_ip: '203.0.113.1' })])
    await runScan(db, id, executor)
    const read = (await scanOf(db, token))!
    expect(read.view).toMatchObject({ state: 'failed', error: "the scan's result couldn't be read" })
    expect(read.result).toBeUndefined()
    const [row] = await db.select().from(schema.anonymousScan)
    expect(row!.result).toBeNull()
  })

  test("what the logs get of a failed scan: its exit code, never the engine's output (page text, the URL) or a database error's values", async () => {
    const logged = await logsOf(async () => {
      const { id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf(), T0)
      const leaking: Executor = {
        run: new FakeExecutor(0).run,
        scan: async () => ({ exitCode: 1, stderr: `fetching ${site(0)}: Jane Doe, jane@example.com, Hauptstraße 1` }),
      }
      await runScan(db, id, leaking)
      await db.execute(sql`drop table anonymous_scan`)
      await refusal(startScan(db, { url: site(1), headers: from('203.0.113.1') }, scanEnvOf(), T0))
    })
    expect(logged.length).toBeGreaterThan(0)
    for (const line of logged) {
      expect(line).not.toContain('jane@example.com')
      expect(line).not.toContain(PUBLIC[0]!)
      expect(line).not.toContain(PUBLIC[1]!)
    }
  })

  test('a contract line is checked strictly; an unknown line is ignored', async () => {
    expect(await recordLine(db, 'x', JSON.stringify(sample))).toEqual({ result: ScanResult.parse(sample) })
    expect(await recordLine(db, 'x', JSON.stringify({ ...sample, extra: 1 }))).toHaveProperty('invalid')
    expect(await recordLine(db, 'x', '{"type":"note"}')).toBeUndefined()
  })

  test('a scan whose workflow is gone reads as failed, and the cleanup records it', async () => {
    const { token, id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf({ SCAN_AI_DAILY_USD: '1' }), T0)
    const later = new Date(T0.getTime() + 21 * MIN)
    expect((await scanOf(db, token, later))!.view.state).toBe('failed')
    expect(await expireScans(db, later)).toMatchObject({ stopped: 1, settled: 1 })
    const [row] = await db.select().from(schema.anonymousScan)
    expect(row).toMatchObject({ id, state: 'failed', aiSettled: true })
  })
})

/** An executor whose engine runs until its signal stops it: as a scan past its step's time. */
const hanging = (how: 'throws' | 'exits'): Executor => ({
  run: new FakeExecutor(0).run,
  scan: (_request, _onLine, signal) =>
    new Promise((resolve, reject) =>
      signal!.addEventListener('abort', () => (how === 'throws' ? reject(signal!.reason) : resolve({ exitCode: 143, stderr: 'stopped' })), { once: true }),
    ),
})

const rowOf = async (id: string) => (await db.select().from(schema.anonymousScan).where(eq(schema.anonymousScan.id, id)))[0]!

describe('how a scan ends, kept on its row and logged in one line', () => {
  /** Starts a scan of a new site, and runs it with `executor` while its lines are kept. */
  let n = 0
  async function ended(executor: Executor, signal?: AbortSignal) {
    const { id } = await startScan(db, { url: `https://site-${n++}.test/`, headers: from('203.0.113.1') }, scanEnvOf(), new Date(), NAMES)
    let thrown: unknown
    const lines = await logsOf(() => runScan(db, id, executor, signal).catch(error => void (thrown = error)))
    return { id, row: await rowOf(id), finished: events(lines, 'anonymous_scan.finished'), lines, thrown }
  }

  test('done: its outcome, exit code, start and end; its line has its id’s prefix, outcome and run time, never its URL', async () => {
    const { id, row, finished, lines } = await ended(new FakeExecutor(0))
    expect(row).toMatchObject({ state: 'done', outcome: 'done', exitCode: 0 })
    expect(row.finishedAt!.getTime()).toBeGreaterThanOrEqual(row.startedAt!.getTime())
    expect(finished).toEqual([{ scan: id.slice(0, 12), outcome: 'done', ms: row.finishedAt!.getTime() - row.startedAt!.getTime(), exit: 0 }])
    for (const line of lines) expect(line).not.toContain('.test')
  })

  test('failed: the engine exited without a result, with its exit code', async () => {
    const failing: Executor = { run: new FakeExecutor(0).run, scan: async () => ({ exitCode: 3, stderr: 'boom' }) }
    const { row, finished } = await ended(failing)
    expect(row).toMatchObject({ state: 'failed', outcome: 'failed', exitCode: 3, error: "the scan couldn't finish" })
    expect(finished).toMatchObject([{ outcome: 'failed', exit: 3 }])
  })

  test('invalid: its result broke the contract', async () => {
    const { row, finished } = await ended(recording([JSON.stringify({ ...sample, extra: 1 })]).executor)
    expect(row).toMatchObject({ state: 'failed', outcome: 'invalid', exitCode: 0 })
    expect(finished).toMatchObject([{ outcome: 'invalid' }])
  })

  test.each(['throws', 'exits'] as const)('timed out: its step’s time ran out and the engine was stopped (the executor %s)', async how => {
    const { row, finished, thrown } = await ended(hanging(how), AbortSignal.timeout(20))
    expect(thrown).toBeUndefined()
    expect(row).toMatchObject({
      state: 'failed',
      outcome: 'timed_out',
      exitCode: how === 'exits' ? 143 : null,
      error: 'the scan ran out of time before it finished',
    })
    expect(finished).toMatchObject([{ outcome: 'timed_out' }])
    expect(finished[0]!.ms).toBeGreaterThanOrEqual(0)
  })

  test('stopped: anything else its step threw is the workflow’s to record', async () => {
    const broken: Executor = { run: new FakeExecutor(0).run, scan: async () => Promise.reject(new Error('the sandbox did not start')) }
    const { id, row, finished, thrown } = await ended(broken, AbortSignal.timeout(60_000))
    expect(thrown).toBeInstanceOf(Error)
    expect(row.state).toBe('running')
    expect(finished).toEqual([])
    const lines = await logsOf(() => failScan(db, id, 'the scan stopped before it finished', 'stopped'))
    expect(await rowOf(id)).toMatchObject({ state: 'failed', outcome: 'stopped' })
    expect(events(lines, 'anonymous_scan.finished')).toMatchObject([{ outcome: 'stopped' }])
  })

  test('lost after it started: no run time either, since its end is only when the loss was noticed', async () => {
    const { id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf(), T0)
    await claimScan(db, id, new Date(T0.getTime() + MIN))
    const lines = await logsOf(() => expireScans(db, new Date(T0.getTime() + 3 * 60 * MIN)))
    expect(await rowOf(id)).toMatchObject({ state: 'failed', outcome: 'lost' })
    expect(events(lines, 'anonymous_scan.finished')).toEqual([{ scan: id.slice(0, 12), outcome: 'lost', ms: null, exit: null }])
  })

  test('lost: its workflow is gone; a scan that never started has no run time; a scan ends once', async () => {
    const { id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf(), T0)
    const lines = await logsOf(() => expireScans(db, new Date(T0.getTime() + 21 * MIN)))
    expect(await rowOf(id)).toMatchObject({ state: 'failed', outcome: 'lost', exitCode: null })
    expect(events(lines, 'anonymous_scan.finished')).toEqual([{ scan: id.slice(0, 12), outcome: 'lost', ms: null, exit: null }])
    // a late end changes nothing and logs nothing
    const late = await logsOf(() => finishScan(db, id, { result: ScanResult.parse(sample) }))
    expect(events(late, 'anonymous_scan.finished')).toEqual([])
    expect(await rowOf(id)).toMatchObject({ outcome: 'lost' })
  })
})

describe('the days’ counts', () => {
  test('the cleanup counts each day’s scans into scan_day and logs yesterday’s, and the counts outlive the 30 days', async () => {
    const e = scanEnvOf()
    let n = 0
    /** A scan asked for at T0, run for `seconds`, ended as `outcome`. */
    async function scan(seconds: number, end: (id: string, at: Date) => Promise<void>) {
      const { id } = await startScan(db, { url: `https://site-${n++}.test/`, headers: from(`203.0.113.${n}`) }, e, T0, NAMES)
      const started = new Date(T0.getTime() + MIN)
      await claimScan(db, id, started)
      await end(id, new Date(started.getTime() + seconds * 1000))
    }
    const result = ScanResult.parse(sample)
    await scan(10, (id, at) => finishScan(db, id, { result, exitCode: 0 }, at))
    await scan(30, (id, at) => finishScan(db, id, { result, exitCode: 0 }, at))
    await scan(255, (id, at) => finishScan(db, id, { outcome: 'timed_out', error: 'x' }, at))
    await scan(20, (id, at) => finishScan(db, id, { outcome: 'failed', error: 'x', exitCode: 1 }, at))
    // never started: lost by the cleanup, no run time
    await startScan(db, { url: 'https://site-lost.test/', headers: from('203.0.113.99') }, e, T0, NAMES)
    // started, then lost: its end is when the cleanup noticed, hours later, so it is left out of the run times
    const { id: lostRunning } = await startScan(db, { url: 'https://site-gone.test/', headers: from('203.0.113.97') }, e, T0, NAMES)
    await claimScan(db, lostRunning, new Date(T0.getTime() + MIN))
    // today's scan isn't counted until its day is over
    const cron = new Date('2026-12-15T04:30:00.000Z')
    await startScan(db, { url: 'https://site-today.test/', headers: from('203.0.113.98') }, e, new Date('2026-12-15T01:00:00.000Z'), NAMES)

    const lines = await logsOf(() => expireScans(db, cron))
    const day = {
      day: '2026-12-14',
      done: 2,
      failed: 1,
      invalid: 0,
      timed_out: 1,
      stopped: 0,
      lost: 2,
      unrecorded: 0,
      p50_ms: 25_000,
      p95_ms: 221_250,
      max_ms: 255_000,
    }
    expect(events(lines, 'anonymous_scan.day')).toEqual([day])
    const kept = {
      day: '2026-12-14',
      done: 2,
      failed: 1,
      invalid: 0,
      timedOut: 1,
      stopped: 0,
      lost: 2,
      unrecorded: 0,
      p50Ms: 25_000,
      p95Ms: 221_250,
      maxMs: 255_000,
    }
    expect(await db.select().from(schema.scanDay)).toMatchObject([kept])

    // run again the same day: the numbers haven't changed, so nothing is written or logged
    const updated = (await db.select().from(schema.scanDay))[0]!.updatedAt
    const again = await logsOf(() => expireScans(db, new Date(cron.getTime() + 60 * MIN)))
    expect(events(again, 'anonymous_scan.day')).toEqual([])
    expect((await db.select().from(schema.scanDay))[0]!.updatedAt).toEqual(updated)

    // counted again the next day: the same numbers, and that day's scan (lost) counted too
    const days = async () => (await db.select().from(schema.scanDay).orderBy(schema.scanDay.day)).filter(row => row.day <= '2026-12-15')
    await expireScans(db, new Date(cron.getTime() + DAY))
    const both = [kept, { day: '2026-12-15', done: 0, lost: 1, p50Ms: null }]
    expect(await days()).toMatchObject(both)
    // past the 30 days the scans are gone; their counts stay
    await expireScans(db, new Date(cron.getTime() + 31 * DAY))
    expect(await count(schema.anonymousScan)).toBe(0)
    expect(await days()).toMatchObject(both)
  })

  test('a day without scans is stored and logged as zeros, once', async () => {
    const lines = await logsOf(() => expireScans(db, T0))
    const zeros = { done: 0, failed: 0, invalid: 0, stopped: 0, lost: 0, unrecorded: 0 }
    expect(events(lines, 'anonymous_scan.day')).toEqual([{ day: '2026-12-13', ...zeros, timed_out: 0, p50_ms: null, p95_ms: null, max_ms: null }])
    expect(await db.select().from(schema.scanDay)).toMatchObject([{ day: '2026-12-13', ...zeros, timedOut: 0, p50Ms: null }])
    expect(events(await logsOf(() => expireScans(db, new Date(T0.getTime() + MIN))), 'anonymous_scan.day')).toEqual([])
  })

  test('a day with scans that ended before outcomes were kept says it is partial', async () => {
    const { id } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf(), T0)
    await runScan(db, id, new FakeExecutor(0))
    await startScan(db, { url: site(1), headers: from('203.0.113.2') }, scanEnvOf(), T0).then(({ id: other }) => runScan(db, other, new FakeExecutor(0)))
    // as a scan finished before the migration: no outcome
    await db.update(schema.anonymousScan).set({ outcome: null }).where(eq(schema.anonymousScan.id, id))
    await expireScans(db, new Date(T0.getTime() + DAY))
    expect(await db.select().from(schema.scanDay)).toMatchObject([{ day: '2026-12-14', done: 1, unrecorded: 1 }])
  })
})

describe('limit windows', () => {
  test('a window longer than two days is kept by the cleanup until it ends: its count still holds', async () => {
    const e = scanEnvOf({ SCAN_PER_CLIENT: '1', SCAN_CLIENT_WINDOW_MIN: String(3 * 24 * 60) })
    const { start } = windowOf(T0, 3 * 24 * 60)
    const at = (ms: number) => new Date(start.getTime() + ms)
    await startScan(db, { url: site(0), headers: from('203.0.113.1') }, e, at(60 * MIN))
    const late = at(2.9 * DAY)
    await expireScans(db, late, e)
    expect(await refusal(startScan(db, { url: site(1), headers: from('203.0.113.1') }, e, late))).toMatchObject({ status: 429, limit: 'client' })
  })
})

describe('30 days', () => {
  test('a result is readable for 30 days, then not, and the cleanup deletes it with old limit windows', async () => {
    const { token } = await startScan(db, { url: site(0), headers: from('203.0.113.1') }, scanEnvOf(), T0)
    const { id: other } = await startScan(db, { url: site(1), headers: from('203.0.113.1') }, scanEnvOf(), new Date(T0.getTime() + 10 * DAY))
    const day29 = new Date(T0.getTime() + 29 * DAY)
    expect(await scanOf(db, token, day29)).toBeDefined()
    expect((await expireScans(db, day29)).deleted).toBe(0)
    const day30 = new Date(T0.getTime() + 30 * DAY)
    // past its 30 days the link opens nothing, even before the cleanup runs
    expect(await scanOf(db, token, day30)).toBeUndefined()
    expect((await expireScans(db, day30)).deleted).toBe(1)
    expect((await db.select().from(schema.anonymousScan)).map(row => row.id)).toEqual([other])
    // limit windows older than two days are gone
    expect((await db.select().from(schema.scanLimit)).every(row => row.windowStart.getTime() >= day30.getTime() - 2 * DAY)).toBe(true)
  })
})

describe('the v1 contract', () => {
  test('the frozen sample is the contract, and the contract refuses a key it doesn’t have', () => {
    expect(ScanResult.safeParse(sample).success).toBe(true)
    expect(ScanResult.safeParse({ ...sample, extra: true }).success).toBe(false)
    expect(ScanResult.safeParse({ ...sample, findings: [{ ...sample.findings[0], ip: '1.2.3.4' }] }).success).toBe(false)
  })
})
