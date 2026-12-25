import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

setDefaultTimeout(60_000)
const available = await browserAvailable('lawful-eu/cookie-consent')

// `/g/collect?tid=G-…` is a Google Analytics hit on any host (gcs=G111: storage granted); the fixture answers it
const ga = "new Image().src = '/g/collect?v=2&tid=G-Q7RX2PL9KD&gcs=G111&en=page_view'"
const gif = () => new Response(new Uint8Array([71, 73, 70]), { headers: { 'content-type': 'image/gif' } })
const banner = (onAccept: string) =>
  `<div id="cmp" style="position:fixed;bottom:0;left:0;right:0;background:#fff"><p>We use cookies to measure visits.</p>
   <button onclick="localStorage.consent='all'; cmp.remove(); ${onAccept}">Accept all</button>
   <button onclick="localStorage.consent='none'; cmp.remove()">Reject all</button></div>
   <script>if (localStorage.consent) cmp.remove()</script>`

// the cheap way past the old check: no banner, and the tag waits for the first scroll
const scrollTracker = serve({
  '/': html(`<main><h1>Hi</h1><div style="height:3000px"></div></main><script>addEventListener('scroll', () => { ${ga} }, { once: true })</script>`),
  '/g/collect': gif,
})
// the banner works on the home page; the next page tracks whatever was chosen
const innerLeak = serve({
  '/': html(`<main><h1>Hi</h1><a href="/fleet">Fleet</a></main>${banner(ga)}`),
  '/fleet': html(`<main><h1>Fleet</h1></main><script>${ga}</script>`),
  '/g/collect': gif,
})
// the banner guards the tag on every page
const good = serve({
  '/': html(`<main><h1>Hi</h1><a href="/fleet">Fleet</a></main>${banner(ga)}`),
  '/fleet': html(`<main><h1>Fleet</h1></main><script>if (localStorage.consent === 'all') { ${ga} }</script>`),
  '/g/collect': gif,
})
// the next page is one the host's firewall keeps from the checker
const innerWalled = serve({
  '/': html(`<main><h1>Hi</h1><a href="/fleet">Fleet</a></main>${banner(ga)}`),
  '/fleet': () => new Response(html('<h1>Checking your browser</h1>'), { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } }),
  '/g/collect': gif,
})
afterAll(async () => {
  for (const site of [innerWalled, scrollTracker, innerLeak, good]) site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('cookie-consent', () => {
  test('junk: no banner, and a tracker that waits for the first scroll, fails', async () => {
    expect(await checkItem('lawful-eu/cookie-consent', scrollTracker.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('no cookie banner, while Google Analytics'),
    })
  })
  test('junk: a reject that holds on the home page only fails on the next page', async () => {
    expect(await checkItem('lawful-eu/cookie-consent', innerLeak.url('/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('after "Reject all", requests to Google Analytics'),
    })
  })
  test("a next page the host refuses the checker is couldn't measure, never a reject that holds", async () => {
    expect(await checkItem('lawful-eu/cookie-consent', innerWalled.url('/'))).toMatchObject({ state: 'error', reason: 'refused' })
  })
  test('a banner whose reject holds on every page passes, naming what accept starts', async () => {
    expect(await checkItem('lawful-eu/cookie-consent', good.url('/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('after "Reject all" nothing tracks, on the home page nor /fleet; after "Accept all", Google Analytics'),
    })
  })
})
