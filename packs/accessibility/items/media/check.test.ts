import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/media')

const met = '<main><h1>Tour</h1><video controls muted width="160" src="/tour.mp4"></video><p>Our office is open daily.</p></main>'
const notMet = '<main><h1>Sale</h1><marquee>Ten per cent off every estate car</marquee></main>'
// the cheap redirect: a timed meta refresh in place of a server redirect
const junk = '<main><h1>Moved</h1><meta http-equiv="refresh" content="30;url=/places"><p>This page has moved.</p></main>'
const good = fivePages(met)
const bad = fivePages(clean, notMet)
const cheap = fivePages(clean, junk)
afterAll(async () => {
  for (const site of [good, bad, cheap]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('media', () => {
  test('passes a muted video with controls and still text', async () => {
    expect(await checkItem('accessibility/media', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no ') })
  })
  test('fails scrolling marquee text, on a page behind the home page', async () => {
    const outcome = await checkItem('accessibility/media', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: marquee (serious)')
  })
  test('junk: a timed meta refresh fails', async () => {
    expect(await checkItem('accessibility/media', cheap.url('/'))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('meta-refresh') })
  })
})

describe('manual', () => {
  test('a met result still lists video captions for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('has captions, accurate and in sync')]))
  })
})
