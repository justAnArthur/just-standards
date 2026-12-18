// The v1 scan result's `reason` (additive): on a couldn't-measure finding only, and only when the engine knows why.
import { expect, test } from 'bun:test'
import { scanReport } from './report.ts'
import { tally, type ScanSummary } from '../checks/index.ts'
import { BUNDLED_PACKS, loadPacks, type Result } from '../workspace/index.ts'

const result = (item: string, state: Result['state'], extra: Partial<Result> = {}): Result => ({
  business: 'scan',
  asset: 'site',
  item,
  item_version: 1,
  state,
  evidence: `${item} ${state}`,
  checked_at: '2026-12-14T00:00:00.000Z',
  ms: 1,
  ...extra,
})

const TIMING = { requests: { answered: 40, median_ms: 2600, timed_out: 2, dropped: 3 }, page_loads: { loaded: 6, median_ms: 14000, timed_out: 1, dropped: 0 } }

test("a couldn't-measure finding carries the engine's reason; met, manual and an unknown cause carry none", async () => {
  const packs = await loadPacks([BUNDLED_PACKS])
  const results = [
    result('ai-visibility/reachable', 'error', { reason: 'refused' }),
    result('ai-visibility/answers', 'error', { reason: 'budget', evidence: 'AI checks paused today: the daily AI budget of $1.00 is spent ($1.0000)' }),
    result('ai-visibility/server-rendered', 'error'),
    result('ai-visibility/llms-txt', 'pass'),
    result('ai-visibility/markdown', 'manual'),
    result('ai-visibility/ai-crawlers', 'na', { reason: 'jurisdiction' }),
  ]
  const summary: ScanSummary = {
    url: 'https://example.com/',
    started_at: '2026-12-14T00:00:00.000Z',
    implied_by: {},
    tally: tally(['error', 'error', 'error', 'pass', 'manual', 'na']),
    manual: [],
    paused: ['ai-visibility/answers'],
    unfinished: [],
    site_timing: TIMING,
    results,
  }
  const report = await scanReport(summary, packs)
  // how the site answered is carried over as the scan timed it
  expect(report.site_timing).toEqual(TIMING)
  const byItem = Object.fromEntries(report.findings.map(finding => [finding.item, finding]))
  expect(byItem['ai-visibility/reachable']).toMatchObject({ state: 'couldnt_measure', reason: 'refused' })
  expect(byItem['ai-visibility/answers']).toMatchObject({ state: 'couldnt_measure', reason: 'budget' })
  // the cause unknown: the key is left out, never guessed
  expect(byItem['ai-visibility/server-rendered']).not.toHaveProperty('reason')
  expect(byItem['ai-visibility/llms-txt']).not.toHaveProperty('reason')
  expect(byItem['ai-visibility/markdown']).not.toHaveProperty('reason')
  // `jurisdiction` is an `na` reason, never a finding's
  expect(report.not_applicable.map(entry => entry.item)).toEqual(['ai-visibility/ai-crawlers'])
  // it sits after the evidence; the other keys keep their order
  expect(Object.keys(byItem['ai-visibility/reachable']!)).toEqual(['item', 'title', 'area', 'severity', 'state', 'evidence', 'reason', 'basis', 'checked_at'])
})
