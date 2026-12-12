import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { manualOf } from '../../manual.ts'

setDefaultTimeout(60_000)
const available = await browserAvailable('accessibility/skip-link')

const style = '<style>.skip{position:absolute;top:-100px;left:0}.skip:focus{top:0}</style>'
const header = '<header><nav><a href="/fleet">Fleet</a> <a href="/places">Locations</a></nav></header>'
const main = '<main id="main"><h1>Rent a car</h1><p>Cars for every trip.</p><a href="/book">Book</a></main>'
const layout = (body: string) => html(`${style}${body}`)
/** a site whose pages share one layout */
const siteOf = (body: string) => serve({ '/': layout(body), '/fleet': layout(body), '/places': layout(body) })

const good = siteOf(`<a class="skip" href="#main">Skip to content</a>${header}${main}`)
// the cheap version: a link named "skip" to an empty anchor at the top, which takes focus nowhere
const empty = siteOf(`<a class="skip" href="#main">Skip to content</a><div id="main"></div>${header}<div><h1>Rent a car</h1><a href="/book">Book</a></div>`)
const broken = siteOf(`<a href="#content">Skip to content</a>${header}${main}`)
const none = siteOf(`${header}${main}`)
// the home page has one, the other pages' layout doesn't
const homeOnly = serve({ '/': layout(`<a class="skip" href="#main">Skip to content</a>${header}${main}`), '/fleet': layout(`${header}${main}`) })
afterAll(async () => {
  for (const site of [good, empty, broken, none, homeOnly]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('skip-link', () => {
  test('passes a hidden link that shows on focus and moves focus into main, on every page', async () => {
    expect(await checkItem('accessibility/skip-link', good.url('/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('skip link "Skip to content" → #main, visible when focused, moves focus to the content on 3 pages'),
    })
  })
  test('junk: a skip link to an empty anchor fails', async () => {
    expect(await checkItem('accessibility/skip-link', empty.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('points at #main, an element with no content'),
    })
  })
  test('junk: a skip link on the home page only fails on the others', async () => {
    expect(await checkItem('accessibility/skip-link', homeOnly.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('/fleet: no skip link'),
    })
  })
  test('fails a skip link to nothing, and a page without one', async () => {
    expect(await checkItem('accessibility/skip-link', broken.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('points at #content, which no element'),
    })
    expect(await checkItem('accessibility/skip-link', none.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('no skip link: the first Tab stop is "Fleet" (a → /fleet)'),
    })
  })
})

describe('manual', () => {
  test('a met result still lists what a person checks: the link text in the page language', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining("page's language")]))
  })
})
