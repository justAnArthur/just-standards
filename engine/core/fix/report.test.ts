import { expect, test } from 'bun:test'
import { detectJurisdiction, type ScanSummary } from '../checks/index.ts'
import { scanReport } from './report.ts'

const summaryFor = async (url: string, html: string): Promise<ScanSummary> => ({
  url,
  started_at: '2026-12-13T00:00:00.000Z',
  implied_by: {},
  tally: { met: 0, of: 0, manual: 0, error: 0, unchecked: 0 },
  manual: [],
  paused: [],
  jurisdiction: await detectJurisdiction(url, html),
  results: [],
})

test("the scan's jurisdiction says a site outside the EU beyond doubt is, and reads another country's domain", async () => {
  const report = await scanReport(await summaryFor('https://www.digital.go.jp/', '<html lang="ja"><body>デジタル庁</body></html>'), new Map())
  expect(report.jurisdiction.note).toBe(
    'outside the EU: EU-wide checks applied, except those that bind only operators established in the EU; national checks are not switched on',
  )
  expect(report.jurisdiction.detected_from[0]).toEqual({ signal: 'domain', value: 'www.digital.go.jp', reading: 'a Japan domain (.jp), outside the EU' })
})

test('unsure, or an EU country named on the page, the note says only EU-wide checks applied', async () => {
  for (const [url, html] of [
    ['https://www.canva.com/', '<html lang="en"><body>Design anything</body></html>'],
    ['https://brand.co.uk/', '<html lang="en-GB"><body>Brand Ltd, registered in Ireland</body></html>'],
  ]) {
    const report = await scanReport(await summaryFor(url!, html!), new Map())
    expect([url, report.jurisdiction.note]).toEqual([url, 'jurisdiction unclear: only EU-wide checks applied; national checks are not switched on'])
  }
})
