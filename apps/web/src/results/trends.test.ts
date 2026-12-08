import { expect, test } from 'bun:test'
import { memoryDb, schema } from '../db/index.ts'
import { daysBetween, failingLongest, flips, ingestLine, latestOf, passRateByRun, trendsByAsset } from './index.ts'

const day = (n: number, hour = 12) => new Date(Date.UTC(2026, 11, n, hour))
const now = day(20)

type State = 'pass' | 'fail' | 'error'
type Run = { id: string; on: number; trigger?: 'manual' | 'recheck' | 'nightly'; items?: string[]; state?: 'done' | 'failed' | 'running' }

/**
 * Acme with a site and a repo, and its runs: each with the states of its cells (`asset:item`), checked on its day.
 * Item `a` regresses on the site on the 12th and is fixed on the 16th; `b` fails from the 10th; `c` errors between
 * fails; the repo is only checked from the 12th.
 */
async function history(runs: (Run & { cells: Record<string, State> })[]) {
  const db = await memoryDb()
  await db.insert(schema.githubAccount).values({ id: 'acct', slug: 'acme', name: 'Acme' })
  await db.insert(schema.business).values([
    { id: 'b', accountId: 'acct', slug: 'acme', name: 'Acme' },
    { id: 'other', accountId: 'acct', slug: 'other', name: 'Other' },
  ])
  await db.insert(schema.asset).values([
    { id: 'site', businessId: 'b', slug: 'acme-site', kind: 'website', name: 'acme.com', url: 'https://acme.com' },
    { id: 'repo', businessId: 'b', slug: 'acme-www', kind: 'repo', name: 'acme-www', repo: 'acme/acme-www' },
    { id: 'theirs', businessId: 'other', slug: 'other-site', kind: 'website', name: 'other.com' },
  ])
  const assets = new Map([
    ['acme-site', 'site'],
    ['acme-www', 'repo'],
    ['other-site', 'theirs'],
  ])
  for (const run of runs) {
    const businessId = Object.keys(run.cells).some(key => key.startsWith('other-site')) ? 'other' : 'b'
    await db.insert(schema.checkRun).values({
      id: run.id,
      businessId,
      executor: 'fake',
      state: run.state ?? 'done',
      trigger: run.trigger ?? 'manual',
      items: run.items ?? [],
      createdAt: day(run.on, 11),
    })
    for (const [key, state] of Object.entries(run.cells)) {
      const [assetSlug, item] = key.split(':') as [string, string]
      const line = { type: 'result', asset: assetSlug, item, state, evidence: state, checked_at: day(run.on).toISOString(), ms: 1 }
      await ingestLine(db, run.id, assets, JSON.stringify(line))
    }
  }
  return db
}

const acme = () =>
  history([
    { id: 'r10', on: 10, cells: { 'acme-site:a': 'pass', 'acme-site:b': 'fail', 'acme-site:c': 'fail' } },
    { id: 'r12', on: 12, cells: { 'acme-site:a': 'fail', 'acme-site:b': 'fail', 'acme-site:c': 'error', 'acme-www:a': 'pass' } },
    // A re-check of one item, and a run that broke: not in the trend, but their results are history.
    { id: 'r13', on: 13, trigger: 'recheck', items: ['a'], cells: { 'acme-site:a': 'fail' } },
    { id: 'r14', on: 14, state: 'failed', cells: {} },
    { id: 'r16', on: 16, trigger: 'nightly', cells: { 'acme-site:a': 'pass', 'acme-site:b': 'fail', 'acme-site:c': 'fail', 'acme-www:a': 'pass' } },
    { id: 'theirs', on: 16, cells: { 'other-site:a': 'fail' } },
  ])

test('the pass rate of every full run, oldest first, without re-checks, broken runs or other businesses', async () => {
  const db = await acme()
  const series = await passRateByRun(db, 'b')
  expect(series.map(p => [p.runId, p.pass, p.fail, p.error])).toEqual([
    ['r10', 1, 2, 0],
    ['r12', 1, 2, 1],
    ['r16', 2, 2, 0],
  ])
  expect(series.map(p => Math.round(p.rate * 100))).toEqual([33, 25, 50])
  expect(series[0]!.at).toEqual(day(10, 11))
  // The last ones only.
  expect((await passRateByRun(db, 'b', 2)).map(p => p.runId)).toEqual(['r12', 'r16'])
  expect(latestOf(series)).toEqual({ rate: 0.5, change: 25 })
  expect(latestOf(series.slice(0, 1))).toEqual({ rate: 1 / 3 })
  expect(latestOf([])).toBeUndefined()
})

test('the pass rate per asset, by name, in the runs that checked it', async () => {
  const trends = await trendsByAsset(await acme(), 'b')
  expect(trends.map(t => [t.name, t.series.map(p => `${p.runId}:${p.pass}/${p.pass + p.fail + p.error}`)])).toEqual([
    ['acme-www', ['r12:1/1', 'r16:1/1']],
    ['acme.com', ['r10:1/3', 'r12:0/3', 'r16:1/3']],
  ])
})

test('the cells failing longest, with their fails in a row, but the waived ones', async () => {
  const db = await acme()
  const failing = await failingLongest(db, 'b')
  expect(failing).toEqual([
    { assetSlug: 'acme-site', assetName: 'acme.com', item: 'b', since: day(10), streak: 3 },
    // The error on the 12th didn't break it, and doesn't count.
    { assetSlug: 'acme-site', assetName: 'acme.com', item: 'c', since: day(10), streak: 2 },
  ])
  expect((await failingLongest(db, 'b', [{ item: 'b', asset: 'acme-site' }])).map(f => f.item)).toEqual(['c'])
  expect(await failingLongest(db, 'b', [{ item: 'b' }, { item: 'c' }])).toEqual([])
  expect((await failingLongest(db, 'b', [], 1)).map(f => f.item)).toEqual(['b'])
  expect(daysBetween(failing[0]!.since, now)).toBe(10)
  expect(daysBetween(day(20, 1), now)).toBe(0)
})

test('regressions and fixes in the window, newest first; errors in between are not changes', async () => {
  const db = await acme()
  const changes = await flips(db, 'b', [], 14, now)
  expect(changes.map(f => [f.item, f.kind, f.at.getUTCDate(), f.runId])).toEqual([
    ['a', 'fix', 16, 'r16'],
    ['a', 'regression', 12, 'r12'],
  ])
  // A short window keeps the fix only; a waiver drops both.
  expect((await flips(db, 'b', [], 5, now)).map(f => f.kind)).toEqual(['fix'])
  expect(await flips(db, 'b', [{ item: 'a', asset: 'acme-site' }], 14, now)).toEqual([])
})

test('a business without runs has no history', async () => {
  const db = await history([])
  expect(await passRateByRun(db, 'b')).toEqual([])
  expect((await trendsByAsset(db, 'b')).map(t => t.series)).toEqual([[], []])
  expect(await failingLongest(db, 'b')).toEqual([])
  expect(await flips(db, 'b')).toEqual([])
})
