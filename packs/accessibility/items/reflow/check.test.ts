import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { manualOf } from '../../fixtures.ts'

// a real browser: three pages, each laid out again at 320 px
setDefaultTimeout(60_000)
const available = await browserAvailable('accessibility/reflow')

const main = '<main><h1>Rent a car</h1><p>Cars for every trip.</p></main>'
const fluid = `<header><nav><a href="/fleet">Fleet</a></nav></header>${main}
  <div style="overflow-x:auto" role="region" aria-label="Prices" tabindex="0"><table style="width:900px"><tr><th>Car</th><th>Price</th></tr><tr><td>Octavia</td><td>40 €</td></tr></table></div>
  <aside style="position:fixed;top:0;left:100%;width:300px">Off-canvas menu</aside>`
const wide = `${main}<div class="hero" style="width:640px">Book a car today, collect it tomorrow</div>`
// the cheap fix: overflow hidden on the page, so it can't scroll, while the text is cut off
const clipped = `<style>html,body{overflow-x:hidden}</style>${main}<p class="promo" style="width:640px">Book a car today, collect it tomorrow, return it anywhere</p>`
// the same shortcut one level down: a wrapper around the page hides its overflow
const wrapped = `<div class="site" style="overflow-x:hidden">${main}<p class="promo" style="width:640px">Book a car today, collect it tomorrow, return it anywhere</p></div>`
// a carousel: slides that fit the track, the next one peeking in at the edge; none of its text is lost
const carousel = `${main}<div class="track" style="overflow-x:hidden;width:100%"><div style="display:flex;gap:16px;width:max-content"><p style="width:260px;margin:0">Škoda Octavia, an estate for five</p><p style="width:260px;margin:0">Ford Transit, a van for nine</p></div></div>`
const site = (body: string, inner = body) => serve({ '/': html(body), '/fleet': html(inner), '/places': html(body) })
const good = site(fluid)
const bad = site(main, wide)
const cheap = site(clipped)
const cheapWrapped = site(wrapped)
const slides = site(carousel)
const shrunk = serve({ '/': html(main).replace('width=device-width', 'width=1024'), '/fleet': html(main).replace('width=device-width', 'width=1024') })
afterAll(async () => {
  for (const s of [good, bad, cheap, cheapWrapped, slides, shrunk]) s.stop()
  await closeBrowser()
})

describe.skipIf(!available)('reflow', () => {
  test('passes fluid pages with a wide table in its own scrolling box and a closed off-canvas menu', async () => {
    expect(await checkItem('accessibility/reflow', good.url('/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('no page scrolls sideways'),
    })
  })
  test('fails a fixed-width block on a page behind the home page, naming it', async () => {
    const outcome = await checkItem('accessibility/reflow', bad.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: scrolls')
    expect(outcome.evidence).toContain('div.hero')
  })
  test('junk: overflow-x hidden on the page stops the scroll but cuts the text off', async () => {
    expect(await checkItem('accessibility/reflow', cheap.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('text is cut off at the right edge'),
    })
  })
  test('junk: overflow-x hidden on a wrapper one level down cuts the text off too', async () => {
    expect(await checkItem('accessibility/reflow', cheapWrapped.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('text is cut off at the right edge'),
    })
  })
  test("a carousel's next slide peeking in at the edge is not text cut off", async () => {
    expect((await checkItem('accessibility/reflow', slides.url('/'))).state).toBe('pass')
  })
  test('junk: a fixed-width viewport shrinks the page instead of reflowing it', async () => {
    expect(await checkItem('accessibility/reflow', shrunk.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('no width=device-width viewport'),
    })
  })
})

describe('manual', () => {
  test('a met result still lists the desktop at 400 % zoom for a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('400 % browser zoom')]))
  })
})
