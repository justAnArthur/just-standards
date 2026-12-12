import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/control-names')

const met =
  '<main><h1>Fleet</h1><button aria-label="Open menu"><svg aria-hidden="true" width="16" height="16"></svg></button> <a href="/">Acme Rentals</a> <iframe title="Map of the office" srcdoc="<p>map</p>"></iframe></main>'
const notMet = '<main><h1>Fleet</h1><button><svg width="16" height="16"></svg></button></main>'
// the cheap fix: an aria-label of a space, which names nothing
const junk = '<main><h1>Fleet</h1><a href="/cart" aria-label=" "><svg width="16" height="16"></svg></a></main>'
const good = fivePages(met)
const bad = fivePages(clean, notMet)
const cheap = fivePages(clean, junk)
afterAll(async () => {
  for (const site of [good, bad, cheap]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('control-names', () => {
  test('passes icon buttons, links and frames that are named', async () => {
    expect(await checkItem('accessibility/control-names', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no ') })
  })
  test('fails an icon button with no name, on a page behind the home page', async () => {
    const outcome = await checkItem('accessibility/control-names', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: button-name (critical)')
  })
  test('junk: an aria-label of a space does not name a link', async () => {
    expect(await checkItem('accessibility/control-names', cheap.url('/'))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('link-name') })
  })
})

describe('manual', () => {
  test('a met result still lists that each name says what the control does for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('says what the control does')]))
  })
})
