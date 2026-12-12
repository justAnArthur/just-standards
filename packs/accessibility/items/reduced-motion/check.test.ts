import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { manualOf } from '../../manual.ts'

setDefaultTimeout(60_000)
const available = await browserAvailable('accessibility/reduced-motion')

const spin = '@keyframes spin{to{transform:rotate(1turn)}}.spin{width:60px;height:60px;background:red}'
const site = serve({
  // the cheap fix: the first screen is still, the carousel further down keeps looping
  '/below/': html(
    `<style>${spin}.spin{animation:spin 2s linear infinite}</style><main><h1>Cars</h1><div style="height:2400px"></div><div class="spin"></div></main>`,
  ),
  '/respects/': html(
    `<style>${spin}@media (prefers-reduced-motion: no-preference){.spin{animation:spin 2s linear infinite}}</style><main><h1>Cars</h1><div style="height:2400px"></div><div class="spin"></div></main>`,
  ),
})
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('reduced-motion', () => {
  test('junk: a still first screen does not hide a looping animation below the fold', async () => {
    expect(await checkItem('accessibility/reduced-motion', site.url('/below/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('div.spin (spin): CSS animation, looping'),
    })
  })
  test('motion behind prefers-reduced-motion passes, all the way down', async () => {
    expect(await checkItem('accessibility/reduced-motion', site.url('/respects/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('nor as the page scrolls into view'),
    })
  })
})

describe('manual', () => {
  test('a met result still lists what a person checks: started by an interaction', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('started by an interaction')]))
  })
})
