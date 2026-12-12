import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/focusable-content')

const met =
  '<main><h1>Terms</h1><div role="region" aria-label="Rental terms" tabindex="0" style="height:40px;overflow:auto"><p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p></div></main>'
const notMet = '<main><h1>Terms</h1><div style="height:40px;overflow:auto"><p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p></div></main>'
// the cheap fix: hiding a menu from screen readers while its links stay in the Tab order
const junk = '<main><h1>Fleet</h1><nav aria-hidden="true"><a href="/fleet">Fleet</a></nav></main>'
const good = fivePages(met)
const bad = fivePages(clean, notMet)
const cheap = fivePages(clean, junk)
afterAll(async () => {
  for (const site of [good, bad, cheap]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('focusable-content', () => {
  test('passes a scrolling box the keyboard can focus', async () => {
    expect(await checkItem('accessibility/focusable-content', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no ') })
  })
  test('fails a scrolling box nothing can focus, on a page behind the home page', async () => {
    const outcome = await checkItem('accessibility/focusable-content', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: scrollable-region-focusable')
  })
  test('junk: aria-hidden over a focusable link', async () => {
    expect(await checkItem('accessibility/focusable-content', cheap.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('aria-hidden-focus'),
    })
  })
})

describe('manual', () => {
  test('a met result still lists the focus order for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('focus order')]))
  })
})
