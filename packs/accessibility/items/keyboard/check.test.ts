import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { manualOf } from '../../manual.ts'

setDefaultTimeout(60_000)
const available = await browserAvailable('accessibility/keyboard')

const page = (style: string) =>
  html(
    `<style>${style}</style><header><nav><a href="/fleet">Fleet</a> <a href="/places">Locations</a></nav></header><main id="main"><h1>Rent a car</h1><form><label>Pick-up <input name="from"></label> <button>Search</button></form></main>`,
  )
const site = serve({
  // the cheap fix for "no visible focus": an outline that is there, in a colour nobody sees
  '/transparent/': page('a,button,input{outline:none}a:focus,button:focus,input:focus{outline:2px solid transparent;outline-offset:2px}'),
  '/ring/': page('a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid #1a5fb4;outline-offset:2px}'),
  // Tab stops once per radio group, and skips a spam honeypot kept off the page and out of the Tab order
  '/radios/': html(
    `<style>a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid #1a5fb4;outline-offset:2px}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Rent a car</h1><form>
     <fieldset><legend>Size</legend><label><input type="radio" name="size" value="s"> Small</label> <label><input type="radio" name="size" value="m" checked> Medium</label> <label><input type="radio" name="size" value="l"> Large</label></fieldset>
     <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px">
     <button>Search</button></form></main>`,
  ),
})
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('keyboard', () => {
  test('junk: a transparent focus outline counts as no visible focus', async () => {
    const outcome = await checkItem('accessibility/keyboard', site.url('/transparent/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('focus is drawn in a transparent colour, so nobody sees it, on "Fleet" (a)')
  })
  test('a real focus ring passes', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/ring/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('Tab reaches all 4 header and form controls'),
    })
  })
  test('a radio group is one Tab stop, and a honeypot out of the Tab order is not a target', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/radios/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('Tab reaches all 3 header and form controls'),
    })
  })
})

describe('manual', () => {
  test('a met result still lists what a person checks: focus order', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('focus order')]))
  })
})
