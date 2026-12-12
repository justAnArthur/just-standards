import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/image-alternatives')

const met =
  '<main><h1>Fleet</h1><img src="/car.png" alt="A red \u0160koda Octavia estate" width="40" height="40"><img src="/swirl.png" alt="" width="40" height="40"><svg role="img" aria-label="Five stars" width="16" height="16"></svg></main>'
const notMet = '<main><h1>Fleet</h1><img src="/car.png" width="40" height="40"></main>'
// the cheap fix: role="img" on an SVG without giving it a name
const junk = '<main><h1>Fleet</h1><svg role="img" width="16" height="16"><circle r="4"></circle></svg></main>'
const good = fivePages(met)
const bad = fivePages(clean, notMet)
const cheap = fivePages(clean, junk)
afterAll(async () => {
  for (const site of [good, bad, cheap]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('image-alternatives', () => {
  test('passes described images, a decorative one and a named SVG', async () => {
    expect(await checkItem('accessibility/image-alternatives', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no ') })
  })
  test('fails an image with no alt, on a page behind the home page', async () => {
    const outcome = await checkItem('accessibility/image-alternatives', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: image-alt (critical)')
  })
  test('junk: an SVG called an image but given no name', async () => {
    expect(await checkItem('accessibility/image-alternatives', cheap.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('svg-img-alt'),
    })
  })
})

describe('manual', () => {
  test('a met result still lists that the alt text says what the image shows for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('says what the image shows')]))
  })
})
