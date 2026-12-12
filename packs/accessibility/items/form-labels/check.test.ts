import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/form-labels')

const met =
  '<main><h1>Book</h1><form><label for="from">Pick-up date</label> <input id="from" name="from"> <label>Car class <select name="class"><option>Estate</option></select></label> <button>Search</button></form></main>'
const notMet = '<main><h1>Book</h1><form><input name="from"> <button>Search</button></form></main>'
// the cheap fix: a label element that holds no text
const junk = '<main><h1>Book</h1><form><label for="q"> </label><select id="q"><option>Estate</option></select> <button>Search</button></form></main>'
const good = fivePages(met)
const bad = fivePages(clean, notMet)
const cheap = fivePages(clean, junk)
afterAll(async () => {
  for (const site of [good, bad, cheap]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('form-labels', () => {
  test('passes fields with labels', async () => {
    expect(await checkItem('accessibility/form-labels', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no ') })
  })
  test('fails a field with no label, on a page behind the home page', async () => {
    const outcome = await checkItem('accessibility/form-labels', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: label (critical)')
  })
  test('junk: an empty label names nothing', async () => {
    expect(await checkItem('accessibility/form-labels', cheap.url('/'))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('select-name') })
  })
})

describe('manual', () => {
  test('a met result still lists that errors are named in text for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('errors are named in text')]))
  })
})
