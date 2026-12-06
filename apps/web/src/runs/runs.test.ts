import { describe, expect, test } from 'bun:test'
import type { CellStatus } from '@justanarthur/modo-ui-standards'
import type { Status } from '../grid/index.ts'
import { allRuns, endRun, fixArgs, foldRun, LOST, overlayRuns, parseRecords, type Run, type RunRecord, recorded, starting } from './runs.ts'

const started: RunRecord = {
  id: '20261119-101500-acadsys-og-video',
  business: 'acadsys',
  asset: 'site',
  items: ['website/og-video'],
  worker: 'sonnet-fixer',
  model: 'sonnet',
  branch: 'standards/og-video',
  worktree: '/Users/you/Projects/acadsys-www/.worktrees/std-og-video',
  started_at: '2026-11-19T10:15:00.000Z',
  state: 'running',
}
const finished = (patch: Partial<RunRecord>): RunRecord => ({ ...started, finished_at: '2026-11-19T10:20:00.000Z', ...patch })
const cli = (event: 'started' | 'finished', run: RunRecord) => JSON.stringify({ type: 'run', event, run })
const claude = (line: string) => JSON.stringify({ type: 'claude', line })

const fresh = () => starting('key-1', 'acadsys', 'site', ['website/og-video'], 'sonnet-fixer', 'sonnet')

describe('foldRun', () => {
  test('the started record replaces the provisional one, the finished one ends it', () => {
    const pr = { url: 'https://github.com/utegsk/acadsys-www/pull/42', number: 42, state: 'open' as const }
    const run = [cli('started', started), claude('{}'), cli('finished', finished({ state: 'done', pr }))].reduce(foldRun, fresh())
    expect(run.record).toMatchObject({ id: started.id, state: 'done', pr })
    expect(run.live).toBe(true)
  })

  test('anything else on stdout is skipped', () => {
    const run = fresh()
    expect(foldRun(run, 'not json')).toBe(run)
    expect(foldRun(run, claude('{}'))).toBe(run)
    expect(foldRun(run, JSON.stringify({ type: 'result', state: 'pass' }))).toBe(run)
  })
})

describe('endRun', () => {
  test('a run the CLI refused takes its stderr as the failure', () => {
    const ended = endRun(fresh(), 1, 'acadsys/site has no path: no local checkout\n')
    expect(ended.live).toBe(false)
    expect(ended.record).toMatchObject({ state: 'failed', error: 'acadsys/site has no path: no local checkout' })
  })

  test('a killed run that never printed its end is stopped', () => {
    expect(endRun(fresh(), null, '').record.state).toBe('stopped')
  })

  test('a run that printed its end keeps that record', () => {
    const done = foldRun(fresh(), cli('finished', finished({ state: 'done' })))
    expect(endRun(done, 0, '').record).toEqual(done.record)
  })
})

test('parseRecords: bare records from runs and runs sync, and fix lines', () => {
  const ndjson = [JSON.stringify(started), cli('finished', finished({ state: 'done' })), claude('{}'), 'Syncing…'].join('\n')
  expect(parseRecords(ndjson).map(r => r.state)).toEqual(['running', 'done'])
})

describe('runs and cells', () => {
  const record = (id: string, at: string, extra: Partial<RunRecord> = {}): RunRecord => ({
    id,
    business: 'acme',
    asset: 'site',
    items: ['website/og-video'],
    worker: 'sonnet-fixer',
    model: 'sonnet',
    branch: 'standards/og-video',
    worktree: '/w',
    started_at: at,
    state: 'done',
    ...extra,
  })
  const cell = (item: string, state: CellStatus['state']): CellStatus => ({ asset: 'site', item, title: item, state })
  const status: Status = { acme: [cell('website/og-video', 'fail'), cell('website/icons', 'fail')] }
  const runOf = (status: Status, item = 'website/og-video') => status.acme!.find(c => c.item === item)?.run
  const pr = (number: number, state: 'open' | 'merged' | 'closed' = 'open') => ({ url: `https://github.com/acme/site/pull/${number}`, number, state })

  test('a live run shows its worker on every cell it covers', () => {
    const live: Run = { ...recorded(record('r1', '2026-11-19T10:00:00Z', { items: ['website/og-video', 'website/icons'] })), live: true }
    const shown = overlayRuns(status, [live])
    expect(runOf(shown)).toEqual({ state: 'running', worker: 'sonnet-fixer' })
    expect(runOf(shown, 'website/icons')).toEqual({ state: 'running', worker: 'sonnet-fixer' })
  })

  test('the latest run’s open PR shows until the cell passes', () => {
    const older = recorded(record('r1', '2026-11-18T10:00:00Z', { pr: pr(11) }))
    expect(runOf(overlayRuns(status, [older]))).toEqual({ state: 'pr-open', url: pr(11).url, number: 11 })
    const passing: Status = { acme: [cell('website/og-video', 'pass')] }
    expect(runOf(overlayRuns(passing, [older]))).toBeUndefined()
    // A newer run without a PR (or with a merged one) hides the older PR.
    const newer = recorded(record('r2', '2026-11-19T10:00:00Z', { state: 'failed', error: 'no pull request' }))
    expect(runOf(overlayRuns(status, [older, newer]))).toBeUndefined()
    expect(runOf(overlayRuns(status, [recorded(record('r3', '2026-11-19T10:00:00Z', { pr: pr(12, 'merged') }))]))).toBeUndefined()
  })

  test('a running record with no live process is stale: stopped, never running', () => {
    const stale = recorded(record('r1', '2026-11-19T10:00:00Z', { state: 'running' }))
    expect(stale.record).toMatchObject({ state: 'stopped', error: LOST })
    expect(runOf(overlayRuns(status, [stale]))).toBeUndefined()
  })

  test('allRuns: one per id, this window’s first, newest first', () => {
    const mine: Run = { record: record('r2', '2026-11-19T10:00:00Z', { state: 'running' }), live: true }
    const all = allRuns(
      [record('r1', '2026-11-18T10:00:00Z'), record('r2', '2026-11-19T10:00:00Z', { state: 'running' }), record('r3', '2026-11-19T11:00:00Z')],
      [mine],
    )
    expect(all.map(r => [r.record.id, r.live])).toEqual([
      ['r3', false],
      ['r2', true],
      ['r1', false],
    ])
  })
})

test('fixArgs: the CLI call', () => {
  expect(fixArgs('acme', 'site', ['website/og-video', 'website/icons'], 'opus-fixer')).toEqual([
    'fix',
    'acme',
    'site',
    'website/og-video',
    'website/icons',
    '--worker',
    'opus-fixer',
    '--interactive',
  ])
})
