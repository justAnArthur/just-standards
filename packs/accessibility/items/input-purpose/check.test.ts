import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/input-purpose')

const met =
  '<main><h1>Contact</h1><form><label>E-mail <input type="email" autocomplete="email"></label> <label>Name <input autocomplete="name"></label> <button>Send</button></form></main>'
const notMet = '<main><h1>Contact</h1><form><label>E-mail <input type="email" autocomplete="emial"></label> <button>Send</button></form></main>'
// the cheap trick against autofill: a made-up token
const junk = '<main><h1>Contact</h1><form><label>Name <input autocomplete="name email"></label> <button>Send</button></form></main>'
const good = fivePages(met)
const bad = fivePages(clean, notMet)
const cheap = fivePages(clean, junk)
afterAll(async () => {
  for (const site of [good, bad, cheap]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('input-purpose', () => {
  test('passes fields with valid tokens', async () => {
    expect(await checkItem('accessibility/input-purpose', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no ') })
  })
  test('fails a misspelt token, on a page behind the home page', async () => {
    const outcome = await checkItem('accessibility/input-purpose', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: autocomplete-valid')
  })
  test('junk: two purposes in one token list fail', async () => {
    expect(await checkItem('accessibility/input-purpose', cheap.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('autocomplete-valid'),
    })
  })
})

describe('manual', () => {
  test('a met result still lists that every personal-data field has a token for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('has an autocomplete token at all')]))
  })
})
