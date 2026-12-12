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
  // the ring is drawn by a wrapper two levels up (:focus-within), which a style comparison of the element doesn't read
  '/within/': html(
    `<style>a,button,input{outline:none}.ring{display:inline-block;padding:3px}.ring:focus-within{box-shadow:0 0 0 3px #1a5fb4}</style>
     <header><nav><span class="ring"><span><a href="/fleet">Fleet</a></span></span></nav></header><main><h1>Rent a car</h1><form><span class="ring"><span><label>Pick-up <input name="from"></label></span></span> <span class="ring"><span><button>Search</button></span></span></form></main>`,
  ),
  // a skip link keeps a transparent outline (for Windows high contrast) and shows focus by coming into view
  '/skip/': html(
    `<style>a:focus-visible,button:focus-visible{outline:3px solid #1a5fb4}.skip{position:absolute;top:-80px;left:8px;padding:8px;background:#ffd;color:#000}.skip:focus{top:8px;outline:2px solid transparent}</style>
     <a class="skip" href="#main">Skip to content</a><header><nav><a href="/fleet">Fleet</a></nav></header><main id="main" tabindex="-1"><h1>Rent a car</h1><button>Search</button></main>`,
  ),
  // a video player in a frame takes several Tabs inside it, then focus comes back to the page
  '/frame/': html(
    `<style>a:focus-visible,button:focus-visible{outline:3px solid #1a5fb4}</style><header><nav><a href="/fleet">Fleet</a></nav></header>
     <main><h1>Tour</h1><iframe title="Video" srcdoc="<button>Play</button><button>Mute</button><button>Captions</button><button>Settings</button><button>Full screen</button>"></iframe><button>Book</button></main>`,
  ),
  // a long page whose footer has a nav too: the menu at the top is what Tab must reach, not links 90 Tabs down
  '/footer/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}</style><header><nav><a href="/fleet">Fleet</a></nav></header>
     <main><h1>Cars</h1>${Array.from({ length: 90 }, (_, i) => `<p><a href="/car/${i}">Car ${i}</a></p>`).join('')}</main><footer><nav><a href="/">Home</a></nav></footer>`,
  ),
  // a custom checkbox: the input is hidden, its label draws the ring
  '/checkbox/': html(
    `<style>a:focus-visible,button:focus-visible{outline:3px solid #1a5fb4}.box{position:relative}.box input{position:absolute;opacity:0}.box input:focus-visible+span{outline:3px solid #1a5fb4}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Book</h1><form><label class="box"><input type="checkbox" name="same"><span>Return to the same place</span></label> <button>Search</button></form></main>`,
  ),
  // two links with one name: the first draws a ring, the second none; the ring on one says nothing of the other
  '/twins/': html(
    `<style>a,button{outline:none}.ringed:focus-visible{outline:3px solid #1a5fb4;outline-offset:2px}</style>
     <header><nav><a class="ringed" href="/fleet">Fleet</a></nav></header><main><h1>News</h1><p>Winter tyres. <a class="ringed" href="/a">Read more</a></p><p>New vans. <a href="/b">Read more</a></p><button class="ringed">Book</button></main>`,
  ),
  // focus opens a menu below the link and draws nothing on the link itself: a change near it, not a focus ring
  '/dropdown/': html(
    `<style>a,button{outline:none}.menu{position:relative}.menu ul{display:none;position:absolute;top:100%;left:0;margin:0;padding:4px;background:#222;color:#fff;list-style:none}.menu:focus-within ul{display:block}</style>
     <header><nav class="menu"><a href="/fleet">Fleet</a><ul><li>Vans</li><li>Cars</li></ul></nav></header><main><h1>Rent a car</h1></main>`,
  ),
  // a consent message in a frame that holds focus: nothing past it is ever reached
  '/held/': html(
    `<iframe title="Consent" style="position:fixed;inset:0;width:100%;height:100%" srcdoc="${'<button>Option</button>'.repeat(90)}"></iframe><header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Rent a car</h1></main>`,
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
  test('a ring drawn by a wrapper shows in pixels, so it passes', async () => {
    expect((await checkItem('accessibility/keyboard', site.url('/within/'))).state).toBe('pass')
  })
  test('a skip link with a transparent outline that comes into view on focus passes', async () => {
    expect((await checkItem('accessibility/keyboard', site.url('/skip/'))).state).toBe('pass')
  })
  test('focus moving through a video player in a frame is not a trap', async () => {
    expect((await checkItem('accessibility/keyboard', site.url('/frame/'))).state).toBe('pass')
  })
  test('a nav in the footer, past the Tab budget, is not a missed target', async () => {
    expect((await checkItem('accessibility/keyboard', site.url('/footer/'))).state).toBe('pass')
  })
  test('a hidden custom checkbox whose label draws the ring shows focus', async () => {
    expect((await checkItem('accessibility/keyboard', site.url('/checkbox/'))).state).toBe('pass')
  })
  test('junk: a ring on one "Read more" does not vouch for another "Read more" without one', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/twins/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('no visible focus on "Read more" (a)'),
    })
  })
  test('junk: a menu opening below a link is not a focus ring on it', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/dropdown/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('no visible focus on "Fleet" (a)'),
    })
  })
  test('a frame that holds focus to the end is an error: nothing past it was checked', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/held/'))).toMatchObject({
      state: 'error',
      evidence: expect.stringContaining('focus stayed inside a frame'),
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
