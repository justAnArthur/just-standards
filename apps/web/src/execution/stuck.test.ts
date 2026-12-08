// A run always ends, and one slow asset doesn't keep the others from being checked: the cause of a run left
// `running` for good was one Function checking every asset until the platform killed it at 300 s.
import { expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { syncMemberships, upsertInstallation } from '../businesses/index.ts'
import { memoryDb, schema } from '../db/index.ts'
import type { CheckRequest } from './executor.ts'
import {
  type AssetOutcome,
  beginCheckRun,
  checkRunAsset,
  checkRunOf,
  failStale,
  FakeExecutor,
  finishCheckRun,
  RunInProgress,
  STALE_MS,
  startCheckRun,
  stepBudgetMs,
} from './index.ts'

const setUp = async (sites = ['one', 'two', 'three']) => {
  const db = await memoryDb()
  await db.insert(schema.user).values({ id: 'u', name: 'u', email: 'u@example.com' })
  const account = await upsertInstallation(db, { id: 1, account: { id: 1, login: 'acme', type: 'Organization' }, suspended_at: null }, true)
  await syncMemberships(db, 'u', new Map([[1, 'owner']]))
  await db.insert(schema.adoption).values([
    { accountId: account, pack: 'brand' },
    { accountId: account, pack: 'seo' },
  ])
  const id = 'biz'
  await db.insert(schema.business).values({ id, accountId: account, slug: 'acme', name: 'acme' })
  await db
    .insert(schema.asset)
    .values(sites.map(slug => ({ id: slug, businessId: id, slug, kind: 'website' as const, name: slug, url: `https://${slug}.example.com` })))
  return { db, businessId: id }
}

/** The fake, except that the asset `slow` stores one result and then hangs until its step's time is up. */
const withSlow = (calls: CheckRequest[]) => {
  const fake = new FakeExecutor()
  return {
    async run(request: CheckRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal) {
      calls.push(request)
      if (request.onlyAssets?.[0] !== 'slow') return fake.run(request, onLine, signal)
      const [first] = request.expected!
      await fake.run({ ...request, expected: [first!] }, onLine, signal)
      await new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('stopped')), { once: true }))
      return { exitCode: 0, stderr: '' }
    },
  }
}

/** What the workflow does, in steps: begin, one asset at a time with a budget of its own, finish. */
const runInSteps = async (db: Awaited<ReturnType<typeof setUp>>['db'], runId: string, executor: ReturnType<typeof withSlow>, budgetMs = 50) => {
  const outcomes: AssetOutcome[] = []
  for (const { asset, batches } of await beginCheckRun(db, runId))
    for (const items of batches)
      outcomes.push(await checkRunAsset(db, runId, asset, executor, undefined, AbortSignal.timeout(budgetMs), batches.length > 1 ? { items } : {}))
  await finishCheckRun(db, runId, outcomes)
  return outcomes
}

test('each asset is checked on its own, with only its cells', async () => {
  const { db, businessId } = await setUp()
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  const calls: CheckRequest[] = []
  await runInSteps(db, runId, withSlow(calls), 1000)
  expect(calls.map(call => call.onlyAssets)).toEqual([['one'], ['two'], ['three']])
  for (const call of calls) expect(call.expected?.every(cell => cell.asset === call.onlyAssets?.[0])).toBe(true)
  const run = await checkRunOf(db, businessId, runId)
  expect(run).toMatchObject({ state: 'done', error: null })
  expect((await db.select().from(schema.cell)).length).toBe(calls.reduce((n, call) => n + call.expected!.length, 0))
})

test('a slow asset runs out of its own time; the others finish and its stored result stays', async () => {
  const { db, businessId } = await setUp(['one', 'slow', 'three'])
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  const calls: CheckRequest[] = []
  const outcomes = await runInSteps(db, runId, withSlow(calls))
  expect(outcomes.map(o => [o.asset, o.error])).toEqual([
    ['one', undefined],
    ['slow', expect.stringContaining('ran out of time')],
    ['three', undefined],
  ])
  const run = await checkRunOf(db, businessId, runId)
  expect(run?.state).toBe('done')
  expect(run?.error).toMatch(/^slow: it ran out of time/)
  const cells = await db.select().from(schema.cell)
  expect(cells.filter(cell => cell.assetId === 'slow').length).toBe(1)
  expect(cells.filter(cell => cell.assetId === 'three').length).toBe(calls.find(call => call.onlyAssets?.[0] === 'three')!.expected!.length)
})

test('a step that was stopped is its asset’s outcome; with nothing stored the run fails, saying why', async () => {
  const { db, businessId } = await setUp(['one'])
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  expect((await beginCheckRun(db, runId)).map(plan => plan.asset)).toEqual(['one'])
  await finishCheckRun(db, runId, [{ asset: 'one', exitCode: 1, error: 'its step stopped: Step "checkAsset" exceeded max retries', stderr: '' }])
  expect(await checkRunOf(db, businessId, runId)).toMatchObject({ state: 'failed', error: 'its step stopped: Step "checkAsset" exceeded max retries' })
})

test('a run that stopped reporting is failed, with why in its log; a live one is left alone', async () => {
  const { db, businessId } = await setUp(['one'])
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  await beginCheckRun(db, runId)
  // It stored a result, then its process was killed: nothing ends it.
  await checkRunAsset(db, runId, 'one', new FakeExecutor())
  const [{ at } = { at: new Date() }] = await db.select({ at: schema.result.checkedAt }).from(schema.result).limit(1)

  await failStale(db, businessId, at.getTime() + STALE_MS - 60_000)
  expect((await checkRunOf(db, businessId, runId))?.state).toBe('running')

  // The cron sweeps every business.
  await failStale(db, undefined, at.getTime() + STALE_MS + 60_000)
  const run = await checkRunOf(db, businessId, runId)
  expect(run?.state).toBe('failed')
  expect(run?.error).toStartWith('it stopped reporting: nothing new for 16 min')
  expect(run?.log).toBe(run!.error!)
  expect(Object.values(run!.counts).reduce((a, b) => a + b)).toBeGreaterThan(0)

  // A late step neither brings it back nor stores more.
  const stored = (await db.select().from(schema.result)).length
  expect(await checkRunAsset(db, runId, 'one', new FakeExecutor())).toMatchObject({ error: 'the run had already ended' })
  await finishCheckRun(db, runId, [])
  expect((await checkRunOf(db, businessId, runId))?.state).toBe('failed')
  expect((await db.select().from(schema.result)).length).toBe(stored)
})

test('a run stuck in queued or running no longer blocks the next one', async () => {
  const { db, businessId } = await setUp(['one'])
  const stuck = await startCheckRun(db, 'u', 'acme', 'fake')
  await beginCheckRun(db, stuck)
  await expect(startCheckRun(db, 'u', 'acme', 'fake')).rejects.toBeInstanceOf(RunInProgress)
  const long = new Date(Date.now() - STALE_MS - 60_000)
  await db.update(schema.checkRun).set({ createdAt: long, startedAt: long }).where(eq(schema.checkRun.id, stuck))
  expect(await startCheckRun(db, 'u', 'acme', 'fake')).toBeString()
  expect((await checkRunOf(db, businessId, stuck))?.state).toBe('failed')
})

test('a step checks an asset only until just before its Function’s deadline', () => {
  const now = Date.parse('2026-12-08T10:02:00Z')
  // Hobby: 300 s, less the margin to stop the sandbox and record the outcome.
  expect(stepBudgetMs(new Date(now + 300_000), now)).toBe(255_000)
  // A step started late in its invocation still ends before the deadline.
  expect(stepBudgetMs(new Date(now + 120_000), now)).toBe(75_000)
  // Pro's 800 s, or no deadline at all (local): the per-asset cap.
  expect(stepBudgetMs(new Date(now + 800_000), now)).toBe(12 * 60_000)
  expect(stepBudgetMs(undefined, now)).toBe(12 * 60_000)
})
