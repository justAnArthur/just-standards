import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { clean, fivePages, manualOf } from '../../fixtures.ts'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/target-size')

const met =
  '<main><h1>Follow us</h1><a href="/ig" style="display:inline-block;width:32px;height:32px;margin:4px">IG</a><a href="/fb" style="display:inline-block;width:32px;height:32px;margin:4px">FB</a></main>'
const notMet =
  '<main><h1>Follow us</h1><div><a href="/ig" style="display:inline-block;width:10px;height:10px;font-size:6px">I</a><a href="/fb" style="display:inline-block;width:10px;height:10px;font-size:6px">F</a><a href="/x" style="display:inline-block;width:10px;height:10px;font-size:6px">X</a></div></main>'
// the cheap fix: 23 px targets, a pixel short, packed together
const junk =
  '<main><h1>Follow us</h1><div><button style="width:23px;height:23px;padding:0;border:0;margin:0">a</button><button style="width:23px;height:23px;padding:0;border:0;margin:0">b</button></div></main>'
const good = fivePages(met)
const bad = fivePages(clean, notMet)
const cheap = fivePages(clean, junk)
afterAll(async () => {
  for (const site of [good, bad, cheap]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('target-size', () => {
  test('passes 32 px targets with room around them', async () => {
    expect(await checkItem('accessibility/target-size', good.url('/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('no ') })
  })
  test('fails 10 px targets packed together, on a page behind the home page', async () => {
    const outcome = await checkItem('accessibility/target-size', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: target-size (serious)')
  })
  test('junk: targets a pixel short of 24 with no room fail', async () => {
    expect(await checkItem('accessibility/target-size', cheap.url('/'))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('target-size') })
  })
})

describe('manual', () => {
  test('a met result still lists the phone layout for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('phone layout')]))
  })
})
