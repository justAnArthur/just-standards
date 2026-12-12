import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/contrast')

const readable =
  '<main><h1>Rent a car</h1><p style="color:#222;background:#fff">Cars for every trip. <a href="/fleet" style="color:#0645ad;text-decoration:underline">See the fleet</a></p></main>'
const faint = '<main><h1>Fleet</h1><p style="color:#bbb;background:#fff">Every car is cleaned before your trip.</p></main>'
// a link told apart from its sentence by a shade of colour alone
const hidden =
  '<main><h1>Fleet</h1><p style="color:#333">Read the <a href="/terms" style="color:#444;text-decoration:none">rental terms</a> before you book.</p></main>'
// another item's violation (an unnamed button) is not this item's to report
const unnamed = `${readable}<button></button>`
const good = fivePages(readable)
const bad = fivePages(clean, faint)
const link = fivePages(clean, hidden)
const other = fivePages(unnamed)
afterAll(async () => {
  for (const site of [good, bad, link, other]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('contrast', () => {
  test('passes five pages of dark text and underlined links', async () => {
    expect(await checkItem('accessibility/contrast', good.url('/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('no serious or critical axe violations of color-contrast, link-in-text-block'),
    })
  })
  test('junk: a fixed home page does not hide light grey text on the pages behind it', async () => {
    const outcome = await checkItem('accessibility/contrast', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: color-contrast (serious)')
  })
  test('fails a link told apart by colour alone', async () => {
    expect(await checkItem('accessibility/contrast', link.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('link-in-text-block'),
    })
  })
  test("keeps to its rules: another item's violation passes here", async () => {
    expect((await checkItem('accessibility/contrast', other.url('/'))).state).toBe('pass')
  })
})

describe('manual', () => {
  test('a met result still lists text over images and non-text contrast for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(
      expect.arrayContaining([expect.stringContaining('text over images'), expect.stringContaining('WCAG 1.4.11')]),
    )
  })
})
