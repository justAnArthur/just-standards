import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

setDefaultTimeout(60_000)
const available = await browserAvailable('ops/analytics')

// `/g/collect?tid=G-…&en=page_view` is a GA4 pageview on any host; the fixture answers it
const hit = (tid: string) => `new Image().src = '/g/collect?v=2&tid=${tid}&en=page_view&dl=' + encodeURIComponent(location.href)`
const banner = (onAccept: string) =>
  `<div id="cmp" style="position:fixed;bottom:0;left:0;right:0;background:#fff"><p>We use cookies to measure visits.</p>
   <button onclick="cmp.remove(); ${onAccept}">Accept all</button><button onclick="cmp.remove()">Reject all</button></div>`
const site = serve({
  '/g/collect': () => new Response(new Uint8Array([71, 73, 70]), { headers: { 'content-type': 'image/gif' } }),
  // the cheap pass of the old check: an ID in the HTML that loads nothing and sends nothing
  '/string/': html('<main><h1>Hi</h1></main><!-- GTM-XXXX --><script type="text/plain" data-category="analytics">gtag("config", "G-ABC1234")</script>'),
  // the snippet's example ID, sending
  '/placeholder/': html(`<main><h1>Hi</h1></main><script>${hit('G-XXXXXXX')}</script>`),
  // waits for consent, then sends a pageview
  '/consented/': html(`<main><h1>Hi</h1></main>${banner(hit('G-Q7RX2PL9KD'))}`),
  // a cookieless tool that counts at once
  '/umami/': html("<main><h1>Hi</h1></main><script>fetch('/api/send', { method: 'POST', body: '{}' })</script>"),
  '/api/send': () => new Response('{}', { headers: { 'content-type': 'application/json' } }),
})
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('analytics', () => {
  test('junk: a GTM ID in a comment and a script that never runs send no pageview', async () => {
    expect(await checkItem('ops/analytics', site.url('/string/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('/string/ sent no analytics pageview (no cookie banner to accept)'),
    })
  })
  test("junk: a pageview to the snippet's example ID fails", async () => {
    expect(await checkItem('ops/analytics', site.url('/placeholder/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('placeholder ID (G-XXXXXXX)'),
    })
  })
  test('a pageview after the visitor accepts passes', async () => {
    expect(await checkItem('ops/analytics', site.url('/consented/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('pageview sent to Google Analytics 4 after consent; banner accepted with "Accept all"'),
    })
  })
  test('a cookieless tool counting at once passes', async () => {
    expect(await checkItem('ops/analytics', site.url('/umami/'))).toMatchObject({ state: 'pass', evidence: expect.stringContaining('pageview sent to Umami') })
  })
})
