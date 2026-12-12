import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/markup')

const met =
  '<main><h1>Fleet</h1><ul><li>Estate</li><li>Van</li></ul><p lang="de">Willkommen</p><button aria-expanded="false" aria-controls="m">Menu</button><div id="m" hidden></div></main>'
const notMet = '<main><h1>Fleet</h1><ul><div>Estate</div></ul></main>'
// the cheap fix: a made-up role on the wrapper so the list rule no longer applies
const junk = '<main><h1>Fleet</h1><div role="lisst"><div>Estate</div></div></main>'
const good = fivePages(met)
const bad = fivePages(clean, notMet)
const cheap = fivePages(clean, junk)
afterAll(async () => {
  for (const site of [good, bad, cheap]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('markup', () => {
  test('passes real lists, a marked language change and valid ARIA', async () => {
    expect(await checkItem('accessibility/markup', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no ') })
  })
  test('fails a list holding a div, on a page behind the home page', async () => {
    const outcome = await checkItem('accessibility/markup', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: list (serious)')
  })
  test('junk: a made-up role is invalid ARIA', async () => {
    expect(await checkItem('accessibility/markup', cheap.url('/'))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('aria-roles') })
  })
})

describe('manual', () => {
  test('a met result still lists headings and reading order for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('reading order')]))
  })
})
