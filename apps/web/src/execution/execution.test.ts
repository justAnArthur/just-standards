import { expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { syncMemberships, upsertInstallation } from '../businesses/index.ts'
import { memoryDb, schema } from '../db/index.ts'
import { env } from '../env/index.ts'
import { gridOf } from '../results/index.ts'
import { executeCheckRun, executorFor, executorKind, FakeExecutor, fakeState, RunInProgress, startCheckRun } from './index.ts'

const setUp = async () => {
  const db = await memoryDb()
  await db.insert(schema.user).values({ id: 'u', name: 'u', email: 'u@example.com' })
  const id = await upsertInstallation(db, { id: 1, account: { id: 1, login: 'acme', type: 'Organization' }, suspended_at: null }, true)
  await syncMemberships(db, 'u', new Map([[1, 'owner']]))
  await db.insert(schema.adoption).values({ businessId: id, pack: 'website' })
  await db.insert(schema.asset).values({ id: 'a', businessId: id, slug: 'acme-site', kind: 'website', name: 'acme.com', url: 'https://acme.com' })
  return { db, business: { id, slug: 'acme', name: 'acme' } }
}

test('a run with the fake executor fills every website cell, the same way every time', async () => {
  const { db, business } = await setUp()
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  expect(startCheckRun(db, 'u', 'acme', 'fake')).rejects.toBeInstanceOf(RunInProgress)
  await executeCheckRun(db, runId, new FakeExecutor())
  const grid = await gridOf(db, business, ['website'])
  expect(grid.run?.state).toBe('done')
  expect(grid.cells.length).toBeGreaterThan(10)
  for (const cell of grid.cells) {
    expect(cell.checking).toBeUndefined()
    expect(cell.state).toBe(fakeState('acme-site', cell.item))
  }
  // The next run may start once this one is done.
  expect(await startCheckRun(db, 'u', 'acme', 'fake')).toBeString()
})

test('an executor that throws fails the run with its message', async () => {
  const { db, business } = await setUp()
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  const broken = { run: async () => Promise.reject(new Error('sandbox quota exceeded')) }
  expect(executeCheckRun(db, runId, broken)).rejects.toThrow('sandbox quota')
  await Bun.sleep(10)
  expect((await gridOf(db, business, ['website'])).run).toMatchObject({ state: 'failed', error: 'sandbox quota exceeded' })
})

test('production never makes results up', () => {
  const production = env({ VERCEL_ENV: 'production', BETTER_AUTH_SECRET: 'x'.repeat(40) })
  expect(executorKind(production)).toBe('sandbox')
  expect(() => executorFor('fake', production)).toThrow('never makes results up')
  expect(() => executorFor('sandbox', production)).toThrow('SANDBOX_SNAPSHOT_ID')
  expect(executorKind(env({}))).toBe('fake')
  expect(executorKind(env({ SANDBOX_SNAPSHOT_ID: 'snap_1' }))).toBe('sandbox')
})

test('two Run presses at once start one run', async () => {
  const { db } = await setUp()
  const tries = await Promise.allSettled([startCheckRun(db, 'u', 'acme', 'fake'), startCheckRun(db, 'u', 'acme', 'fake')])
  expect(tries.filter(t => t.status === 'fulfilled').length).toBe(1)
  expect((await db.select().from(schema.checkRun)).length).toBe(1)
})

test('a removed asset drops its late results instead of failing the run', async () => {
  const { db, business } = await setUp()
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  const removing = {
    run: async (_: unknown, onLine: (line: string) => Promise<void> | void) => {
      await db.delete(schema.asset).where(eq(schema.asset.id, 'a'))
      await onLine(
        JSON.stringify({ type: 'result', asset: 'acme-site', item: 'website/icons', state: 'pass', evidence: '', checked_at: new Date().toISOString(), ms: 1 }),
      )
      return { exitCode: 0, stderr: '' }
    },
  }
  await executeCheckRun(db, runId, removing)
  expect((await gridOf(db, business, ['website'])).run?.state).toBe('done')
})
