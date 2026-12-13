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
/** Links whose ring is drawn by a wrapper two levels up, which only the pixels show. */
const ringed = (style: string, links: number) =>
  html(
    `<style>a{outline:none}.ring{display:inline-block;padding:3px}.ring:focus-within{box-shadow:0 0 0 3px #1a5fb4}${style}</style>
     <header><nav><span class="ring"><span><a href="/fleet">Fleet</a></span></span></nav></header><main><h1>Cars</h1>${Array.from({ length: links }, (_, i) => `<p><span class="ring"><span><a href="/car/${i}">Car ${i}</a></span></span></p>`).join('')}</main>`,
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
  // a page that scrolls smoothly: each focused link scrolls into view over a moment, its ring drawn by a wrapper
  '/smooth/': ringed('html{scroll-behavior:smooth}p{margin:0 0 700px}', 6),
  // a carousel that slides the focused card into view with a script, a moment after focus lands on it
  '/carousel/': html(
    `<style>a,button{outline:none}a:focus-visible{outline:3px solid #1a5fb4;outline-offset:-3px}.frame{overflow:clip;width:300px}.track{display:flex}.track a{flex:0 0 280px;margin:10px;height:120px;background:#eee}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Offers</h1><div class="frame"><div class="track">${Array.from({ length: 5 }, (_, i) => `<a href="/offer/${i}">Offer ${i}</a>`).join('')}</div></div></main>
     <script>
       const track = document.querySelector('.track')
       let at = 0
       track.addEventListener('focusin', event => {
         const from = at, to = event.target.offsetLeft - track.offsetLeft - 10, start = performance.now()
         const step = now => { const t = Math.min(1, (now - start) / 300); at = from + (to - from) * t; track.style.transform = 'translateX(' + -at + 'px)'; if (t < 1) requestAnimationFrame(step) }
         requestAnimationFrame(step)
       })
     </script>`,
  ),
  // a consent banner's buttons in a web component: the host draws the ring, the button inside keeps a transparent outline
  '/shadow/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}</style><header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Rent a car</h1>
     <x-button>Accept</x-button> <x-button>Decline</x-button></main>
     <script>
       customElements.define('x-button', class extends HTMLElement {
         connectedCallback() {
           this.attachShadow({ mode: 'open' }).innerHTML =
             '<style>:host{display:inline-block;padding:4px;border-radius:24px}:host(:focus-within){box-shadow:0 0 0 3px #111}button{outline:2px solid transparent;border:0;border-radius:20px;background:#111;color:#fff;padding:8px 16px}</style><button><slot></slot></button>'
         }
       })
     </script>`,
  ),
  // a header that folds its utility links away once the page scrolls, and brings them back a moment after it is at the top
  '/folding/': html(
    `<style>a:focus-visible,button:focus-visible{outline:3px solid #1a5fb4}header{position:sticky;top:0;background:#fff}.folded .utility{display:none}p{margin:0 0 400px}</style>
     <header><nav class="utility"><a href="/login">Sign in</a> <a href="/partners">Find a partner</a></nav><nav><a href="/fleet">Fleet</a></nav></header>
     <main><h1>Cars</h1>${Array.from({ length: 12 }, (_, i) => `<p><a href="/car/${i}">Car ${i}</a></p>`).join('')}</main>
     <script>
       let timer
       addEventListener('scroll', () => { clearTimeout(timer); timer = setTimeout(() => document.body.classList.toggle('folded', scrollY > 100), 200) })
     </script>`,
  ),
  // a recommendations block rendered again each time focus comes back to the header: its links are new elements
  '/rerender/': html(
    `<style>a{outline:none}.ring{display:inline-block;padding:3px}.ring:focus-within{box-shadow:0 0 0 3px #1a5fb4}</style>
     <header><nav><span class="ring"><span><a id="fleet" href="/fleet">Fleet</a></span></span></nav></header><main><h1>Cars</h1><div id="picks"></div></main>
     <script>
       const picks = document.getElementById('picks')
       const render = () => (picks.innerHTML = [0, 1, 2].map(i => '<p><span class="ring"><span><a href="/car/' + i + '">Car ' + i + '</a></span></span></p>').join(''))
       render()
       document.getElementById('fleet').addEventListener('focus', render)
     </script>`,
  ),
  // focus shown by the button's icon alone, which turns yellow and flips, deeper than its first child
  '/icon/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}button{outline:none;border:0;background:#036;color:#fff;padding:8px}button svg{fill:#fff}button:focus-visible svg{fill:#fc0;transform:rotate(180deg)}</style>
     <header><nav><a href="/fleet">Fleet</a> <button><span>SK</span><svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 5l6 6 6-6z"/></svg></button></nav></header><main><h1>Rent a car</h1></main>`,
  ),
  // keyboard-shortcut helper links parked beside the page out of the Tab order, and a theme switch with a roving tabindex
  '/helpers/': html(
    `<style>a:focus-visible,button:focus-visible{outline:3px solid #1a5fb4}.shortcuts{position:absolute;left:-2000px}</style>
     <header><div class="shortcuts"><a href="#search" tabindex="-1">Search, Alt, Shift, S</a></div>
     <div role="radiogroup" aria-label="Theme"><button role="radio" aria-checked="true">System</button><button role="radio" aria-checked="false" tabindex="-1">Light</button><button role="radio" aria-checked="false" tabindex="-1">Dark</button></div>
     <nav><a href="/fleet">Fleet</a></nav></header>
     <main><h1>Books</h1><a href="/new">New</a></main>`,
  ),
  // a visible header link taken out of the Tab order
  '/untabbable/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}</style><header><nav><a href="/login" tabindex="-1">Sign in</a> <a href="/fleet">Fleet</a></nav></header><main><h1>Cars</h1></main>`,
  ),
  // a "ring" a shade off the white page: a change nobody sees
  '/faint/': html(
    `<style>a{outline:none}.ring{display:inline-block;padding:3px}.ring:focus-within{box-shadow:0 0 0 3px #f2f2f2}</style>
     <header><nav><span class="ring"><span><a href="/fleet">Fleet</a></span></span></nav></header><main><h1>Cars</h1></main>`,
  ),
  // links that never stop moving (a news ticker), ringed by their wrappers: nothing the pixels can settle, and too many to wait on
  '/ticker/': html(
    `<style>a{outline:none}.ring{display:inline-block;padding:3px}.ring:focus-within{box-shadow:0 0 0 3px #1a5fb4}.tick{position:relative}</style>
     <header><nav><span class="ring"><span><a href="/fleet">Fleet</a></span></span></nav></header><main><h1>News</h1>${Array.from({ length: 80 }, (_, i) => `<p class="tick"><span class="ring"><span><a href="/news/${i}">News ${i}</a></span></span></p>`).join('')}</main>
     <script>
       const ticks = [...document.querySelectorAll('.tick')]
       const step = now => { for (const tick of ticks) tick.style.left = 20 + 20 * Math.sin(now / 90) + 'px'; requestAnimationFrame(step) }
       requestAnimationFrame(step)
     </script>`,
  ),
  // a booking field: the input sits inside a padded box, and the box draws the ring 16 px out from the input
  '/field/': html(
    `<style>a:focus-visible{outline:3px solid #fff}body{background:#073590}.field{display:inline-block;padding:16px 18px;background:#fff;border:2px solid #fff;border-radius:4px}.field:focus-within{border-color:#073590;box-shadow:0 0 0 2px #fff}.field input{border:0;outline:none;font:16px sans-serif}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Book</h1><form><label class="field">From <span><input name="from" value="Bratislava"></span></label></form></main>`,
  ),
  // a custom radio: a transparent input over its circle, its label laid out by its children (no box of its own), the pill
  // around both drawing the ring
  '/pill/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}.pill{display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border:2px solid transparent;border-radius:20px}.pill:focus-within{border-color:#1a5fb4}.pill span{position:relative;width:24px;height:24px}.pill input{position:absolute;inset:0;margin:0;opacity:0}.pill i{display:block;width:20px;height:20px;border:2px solid #333;border-radius:50%}.pill label{display:contents}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Book</h1><form><div class="pill"><span><input type="radio" name="trip" id="return" checked><i></i></span><label for="return">Return trip</label></div></form></main>`,
  ),
  // a thin ring a wrapper draws close around the link: shorter than the band, which reaches 24 px past each corner
  '/thin/': html(
    `<style>a{outline:none}.ring{display:inline-block}.ring:focus-within{outline:1px solid #1a5fb4;outline-offset:3px}</style>
     <header><nav><span class="ring"><span><a href="/fleet">Fleet</a></span></span></nav></header><main><h1>Cars</h1></main>`,
  ),
  // the link's own outline, a shade off the white page: the styles change, nobody sees it
  '/faint-own/': html(
    `<style>a{outline:none}a:focus-visible{outline:2px solid #f2f2f2;outline-offset:2px}</style><header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Cars</h1></main>`,
  ),
  // a pill button inside a pill wrapper whose 1 px ring follows the rounded ends: only the straight run of the top and
  // bottom is a line as long as a side
  '/rounded/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}.ring{display:inline-block;padding:3px;border-radius:999px}.ring:focus-within{box-shadow:0 0 0 1px #1a5fb4}.pill{width:200px;height:40px;border:0;border-radius:999px;background:#eee;outline:none;font:16px sans-serif}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Book</h1><form><span class="ring"><button class="pill">Search</button></span></form></main>`,
  ),
  // a link as wide as the page: its outline outside the box falls off the left and right edges of the viewport
  '/wide/': html(
    `<style>body{margin:0}h1{margin:16px}.wide{display:block;padding:12px;outline:none}.wide:focus-visible{outline:3px solid #1a5fb4;outline-offset:2px}</style>
     <h1>Notice</h1><header><nav><a class="wide" href="/offer">See this week's offer</a></nav></header><main><p>Cars</p></main>`,
  ),
  // yellow on white: far apart in colour, near in lightness, nearly invisible; the link's own outline and a wrapper's ring
  '/yellow/': html(
    `<style>a{outline:none}.own:focus-visible{outline:3px solid #ffff00;outline-offset:2px}.ring{display:inline-block;padding:3px}.ring:focus-within{box-shadow:0 0 0 3px #ffeb3b}</style>
     <header><nav><a class="own" href="/fleet">Fleet</a> <span class="ring"><span><a href="/places">Places</a></span></span></nav></header><main><h1>Cars</h1></main>`,
  ),
  // nhs.uk's search button: pale blue turning yellow (near in lightness), with dark text and a dark bar under it
  '/nhs/': html(
    `<style>a:focus-visible{outline:3px solid #fff}header{background:#005eb8;padding:16px}button{border:0;background:#edf4fa;color:#005eb8;padding:8px 12px;font:16px sans-serif;outline:none}button:focus-visible{background:#ffeb3b;color:#212b32;box-shadow:0 4px 0 0 #212b32}</style>
     <header><nav><a href="/fleet" style="color:#fff">Fleet</a></nav><form><button>Search</button></form></header><main><h1>Health</h1></main>`,
  ),
  // a translucent black outline: over white it paints a light grey, not black
  '/translucent/': html(
    `<style>a{outline:none}a:focus-visible{outline:2px solid rgba(0,0,0,.15);outline-offset:2px}</style><header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Cars</h1></main>`,
  ),
  // a dark blue outline over a dark blue background image: the colours alone say white is behind it, the pixels say not
  '/image/': html(
    `<style>header{background-image:linear-gradient(#073590,#073590);padding:16px}a{color:#fff;outline:none}a:focus-visible{outline:2px solid #0a3a9a;outline-offset:2px}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Cars</h1></main>`,
  ),
  // a round button that shows no ring, only a badge at its corner and a tooltip below it: stray marks, not a ring
  '/badge/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}.round{position:relative;width:40px;height:40px;border:0;border-radius:50%;background:#ddd;outline:none}.round:focus-visible::after{content:'';position:absolute;top:-6px;right:-14px;width:12px;height:14px;border-radius:6px;background:#c00}.round:focus-visible::before{content:'Cart';position:absolute;top:46px;left:-20px;width:80px;background:#222;color:#fff;font:12px sans-serif}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Shop</h1><button class="round" aria-label="Cart"></button></main>`,
  ),
  // a round button whose ring a round wrapper draws: no straight run at all, a ring all the same
  '/round/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}.ring{display:inline-block;padding:3px;border-radius:50%}.ring:focus-within{box-shadow:0 0 0 2px #1a5fb4}.round{width:40px;height:40px;border:0;border-radius:50%;background:#ddd;outline:none}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Shop</h1><span class="ring"><button class="round" aria-label="Cart"></button></span></main>`,
  ),
  // GOV.UK's feedback buttons: a grey-bordered button filling with yellow (near the panel in lightness) and its bottom bar
  // thickening from 3 to 5 px
  '/fill/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}main{background:#f4f8fb;padding:16px}button{border:1px solid #0b0c0c;background:transparent;color:#0b0c0c;padding:8px 12px;font:16px sans-serif;box-shadow:0 3px 0 #0b0c0c;outline:none}button:focus-visible{background:#fd0;box-shadow:0 5px 0 #0b0c0c}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Was this useful?</h1><button>Yes</button></main>`,
  ),
  // a red button turning blue at the same lightness: a whole-control fill no lightness floor sees
  '/hue/': html(
    `<style>a:focus-visible{outline:3px solid #1a5fb4}button{border:0;background:#e0115f;color:#e0115f;padding:12px 24px;font:16px sans-serif;outline:none}button:focus-visible{background:#4f6cf5;color:#4f6cf5}</style>
     <header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Book</h1><button>Go</button></main>`,
  ),
  // nothing changes at all on focus
  '/none/': html(`<style>a,button{outline:none}</style><header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Cars</h1></main>`),
  // more stops than the first half of the Tab budget, every one ringed by its wrapper
  '/many/': ringed('p{margin:4px}', 60),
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
  test('a ring on a page that scrolls smoothly is looked at once the element is in view', async () => {
    expect((await checkItem('accessibility/keyboard', site.url('/smooth/'))).state).toBe('pass')
  })
  test('a card a carousel slides into view after focus is looked at once it is there', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/carousel/'))).toMatchObject({ state: 'pass' })
  })
  test("a ring drawn by a web component's host around the button inside it shows focus", async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/shadow/'))).toMatchObject({ state: 'pass' })
  })
  test('a header that folds its links away while scrolled is read once it shows them again at the top', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/folding/'))).toMatchObject({ state: 'pass' })
  })
  test('links the page rendered again after the check looked at them are an error, never "no visible focus"', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/rerender/'))).toMatchObject({
      state: 'error',
      evidence: expect.stringContaining('the page put them in after the check looked'),
    })
  })
  test("focus shown by a change inside the control (its icon's colour) is visible focus", async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/icon/'))).toMatchObject({ state: 'pass' })
  })
  test("a shortcut link parked beside the page and a radio group's other options are no controls Tab must reach", async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/helpers/'))).toMatchObject({ state: 'pass' })
  })
  test('junk: a visible header link taken out of the Tab order is never reached', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/untabbable/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('never reach "Sign in" (a)'),
    })
  })
  test('junk: a ring a shade off the background is never a pass: a person decides', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/faint/'))).toMatchObject({
      state: 'manual',
      evidence: expect.stringContaining('falls short of what counts as visible focus'),
    })
  })
  test('stops that never hold still, more than the time to look at them, are an error, and the visit still finishes', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/ticker/'))).toMatchObject({
      state: 'error',
      evidence: expect.stringContaining("couldn't be judged by their pixels"),
    })
  }, 150_000)
  test('a ring the field around an input draws, beyond the input itself, is visible focus', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/field/'))).toMatchObject({ state: 'pass' })
  })
  test('a custom radio whose pill draws the ring, its label without a box of its own, shows focus', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/pill/'))).toMatchObject({ state: 'pass' })
  })
  test('a 1 px ring drawn close around the control is visible focus: a line as long as its side', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/thin/'))).toMatchObject({ state: 'pass' })
  })
  test("junk: the control's own outline a shade off the page is never a pass, as a wrapper's isn't", async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/faint-own/'))).toMatchObject({
      state: 'manual',
      evidence: expect.stringContaining('falls short of what counts as visible focus'),
    })
  })
  test('a 1 px ring around a pill shows on the straight run of its sides, its rounded ends left out', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/rounded/'))).toMatchObject({ state: 'pass' })
  })
  test("a page-wide link's outline, cut off at the viewport's left and right edges, shows on the two sides left", async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/wide/'))).toMatchObject({ state: 'pass' })
  })
  test("junk: a yellow ring on white, the control's own or a wrapper's, is never a pass", async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/yellow/'))).toMatchObject({
      state: 'manual',
      evidence: expect.stringContaining('falls short of what counts as visible focus'),
    })
  })
  test("nhs.uk's search button, pale blue turning yellow with dark text and a dark bar, shows focus", async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/nhs/'))).toMatchObject({ state: 'pass' })
  })
  test('junk: a translucent black outline is the light grey it paints, never a pass', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/translucent/'))).toMatchObject({
      state: 'manual',
      evidence: expect.stringContaining('falls short of what counts as visible focus'),
    })
  })
  test('over a background image the styles are not trusted: the dark outline on dark blue is never a pass', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/image/'))).toMatchObject({
      state: 'manual',
      evidence: expect.stringContaining('falls short of what counts as visible focus'),
    })
  })
  test('junk: a badge at the corner and a tooltip below a round button are no ring: never a pass', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/badge/'))).toMatchObject({
      state: 'manual',
      evidence: expect.stringContaining('falls short of what counts as visible focus'),
    })
  })
  test('a ring around a round button, which has no straight run, shows focus', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/round/'))).toMatchObject({ state: 'pass' })
  })
  test("GOV.UK's grey-to-yellow fill with a thicker bottom bar shows focus", async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/fill/'))).toMatchObject({ state: 'pass' })
  })
  test('a whole-control fill from red to blue at the same lightness shows focus', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/hue/'))).toMatchObject({ state: 'pass' })
  })
  test('junk: no change at all on focus fails', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/none/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('no visible focus on "Fleet" (a)'),
    })
  })
  test('every stop the engine records has its ring looked for, not only the first 40', async () => {
    expect((await checkItem('accessibility/keyboard', site.url('/many/'))).state).toBe('pass')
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
  test('junk: a menu opening below a link is not a focus ring on it: never a pass', async () => {
    expect(await checkItem('accessibility/keyboard', site.url('/dropdown/'))).toMatchObject({
      state: 'manual',
      evidence: expect.stringContaining('falls short of what counts as visible focus'),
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
