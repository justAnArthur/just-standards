import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { hitOf, PAGEVIEWS } from './check.ts'

setDefaultTimeout(60_000)
const available = await browserAvailable('measurement/analytics')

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
  '/umami/': html(
    `<main><h1>Hi</h1></main><script>fetch('/api/send', { method: 'POST', body: JSON.stringify({ type: 'event', payload: { website: '4fb7d3a2-91c0-4b1e-8d6f-2a9e5c7b1f03', hostname: location.hostname, url: location.pathname } }) })</script>`,
  ),
  '/api/send': () => new Response('{}', { headers: { 'content-type': 'application/json' } }),
  // gtag's batch: the shared parameters in the URL, the page_view in the POST body
  '/batched/': html(
    "<main><h1>Hi</h1></main><script>fetch('/g/collect?v=2&tid=G-Q7RX2PL9KD&gtm=45je4&_p=1', { method: 'POST', body: 'en=page_view&dl=' + encodeURIComponent(location.href) + '\\r\\nen=scroll&epn.percent_scrolled=90' })</script>",
  ),
  // the site's own event endpoint, answering 200: no analytics tool's protocol
  '/own-event/': html("<main><h1>Hi</h1></main><script>fetch('/api/event', { method: 'POST', body: JSON.stringify({ name: 'visit' }) })</script>"),
  '/api/event': () => new Response('ok'),
  // Vercel Web Analytics' loader, which sends nothing to an automated browser (navigator.webdriver)
  '/vercel/': html("<main><h1>Hi</h1></main><script defer src='/_vercel/insights/script.js'></script>"),
  '/_vercel/insights/script.js': () =>
    new Response('if (!navigator.webdriver) fetch("/_vercel/insights/view", { method: "POST" })', { headers: { 'content-type': 'text/javascript' } }),
  // @vercel/analytics 2 loads from a hashed path on the site's own host
  '/hashed/': html("<main><h1>Hi</h1></main><script defer src='/aa72891a6d43593b/script.js' data-sdkn='@vercel/analytics/next'></script>"),
  // Speed Insights alone loads from the same kind of hashed path, tagged with its own SDK: no analytics
  '/speed/': html("<main><h1>Hi</h1></main><script defer src='/1baaa6ca22643d18/script.js' data-sdkn='@vercel/speed-insights/next'></script>"),
  '/1baaa6ca22643d18/script.js': () => new Response('void 0', { headers: { 'content-type': 'application/javascript' } }),
  '/aa72891a6d43593b/script.js': () =>
    new Response('if (!navigator.webdriver) fetch("/aa72891a6d43593b/view", { method: "POST" })', { headers: { 'content-type': 'application/javascript' } }),
  // the same loader on a project with Web Analytics off, behind a catch-all page: 200 text/html, no script
  '/catch-all/': html("<main><h1>Hi</h1></main><script defer src='/spa/_vercel/insights/script.js'></script>"),
  '/spa/_vercel/insights/script.js': html('<main><h1>Not a script</h1></main>'),
})
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('analytics', () => {
  test('junk: a GTM ID in a comment and a script that never runs send no pageview', async () => {
    expect(await checkItem('measurement/analytics', site.url('/string/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('/string/ sent no analytics pageview (no cookie banner to accept)'),
    })
  })
  test("junk: a pageview to the snippet's example ID fails", async () => {
    expect(await checkItem('measurement/analytics', site.url('/placeholder/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('placeholder ID (G-XXXXXXX)'),
    })
  })
  test("a loader that sends nothing to an automated browser (Vercel Analytics) is couldn't measure, never a fail or a pass", async () => {
    expect(await checkItem('measurement/analytics', site.url('/vercel/'))).toMatchObject({
      state: 'error',
      evidence: expect.stringContaining('loads Vercel Analytics, which sends nothing to an automated browser'),
    })
  })
  test("@vercel/analytics 2's hashed loader is recognised too: couldn't measure", async () => {
    expect(await checkItem('measurement/analytics', site.url('/hashed/'))).toMatchObject({
      state: 'error',
      evidence: expect.stringContaining('loads Vercel Analytics'),
    })
  })
  test('junk: Speed Insights alone, at a hashed path like analytics, is no analytics: not met', async () => {
    expect(await checkItem('measurement/analytics', site.url('/speed/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('/speed/ sent no analytics pageview'),
    })
  })
  test('junk: the loader answered by a catch-all HTML page (Web Analytics off) sends nothing: not met', async () => {
    expect(await checkItem('measurement/analytics', site.url('/catch-all/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('/catch-all/ sent no analytics pageview'),
    })
  })
  test('a pageview after the visitor accepts passes', async () => {
    expect(await checkItem('measurement/analytics', site.url('/consented/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('pageview sent to Google Analytics 4 after consent; banner accepted with "Accept all"'),
    })
  })
  test('a cookieless tool counting at once passes', async () => {
    expect(await checkItem('measurement/analytics', site.url('/umami/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('pageview sent to Umami'),
    })
  })
  test('a GA4 page_view batched in the POST body passes', async () => {
    expect(await checkItem('measurement/analytics', site.url('/batched/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('pageview sent to Google Analytics 4'),
    })
  })
  test("junk: the site's own /api/event answering 200 is not a pageview", async () => {
    expect(await checkItem('measurement/analytics', site.url('/own-event/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('sent no analytics pageview'),
    })
  })
})

describe('pageview protocols', () => {
  const tool = (url: string, body?: string) => {
    const hit = hitOf(url, body)
    return hit && PAGEVIEWS.find(candidate => candidate.pageview(hit))?.name
  }
  test("each tool's collector, and a first-party proxy speaking its protocol", () => {
    expect(tool('https://region1.google-analytics.com/g/collect?v=2&tid=G-Q7RX2PL9KD&en=page_view')).toBe('Google Analytics 4')
    expect(tool('https://plausible.io/api/event', '{"n":"pageview","u":"https://acme.sk/","d":"acme.sk","r":null}')).toBe('Plausible')
    expect(tool('https://acme.sk/stats/api/event', '{"n":"pageview","u":"https://acme.sk/","d":"acme.sk"}')).toBe('Plausible')
    expect(tool('https://api-js.mixpanel.com/track/?verbose=1&ip=1', 'data=%7B%22event%22%3A%22%24mp_web_page_view%22%7D')).toBe('Mixpanel')
    expect(tool('https://api.segment.io/v1/p', '{"type":"page","writeKey":"abc"}')).toBe('Segment')
    expect(tool('https://acme.sk/seg/v1/p', '{"type":"page","writeKey":"abc","properties":{}}')).toBe('Segment')
    expect(tool('https://api.pirsch.io/api/v1/hit', '{"identification_code":"abc","url":"https://acme.sk/"}')).toBe('Pirsch')
    expect(tool('https://acme.matomo.cloud/matomo.php?idsite=1&rec=1&action_name=Home')).toBe('Matomo')
    expect(tool('https://cdn.usefathom.com/?h=https%3A%2F%2Facme.sk&p=%2F&sid=ABCDEFGH')).toBe('Fathom')
    expect(tool('https://queue.simpleanalyticscdn.com/events')).toBe('Simple Analytics')
    expect(tool('https://eu.i.posthog.com/e/?ip=1&_=1700000000&ver=1.200.0')).toBe('PostHog')
    expect(tool('https://acme.sk/_vercel/insights/view', '{"o":"https://acme.sk/","sv":"0.1.3","ts":1}')).toBe('Vercel Analytics')
    expect(tool('https://acme.sk/aa72891a6d43593b/view', '{"o":"https://acme.sk/","sv":"0.1.3","dp":"/","ts":1}')).toBe('Vercel Analytics')
    // a hashed path alone, without Vercel's body, is no pageview
    expect(tool('https://acme.sk/aa72891a6d43593b/view', '{"name":"visit"}')).toBeUndefined()
  })
  test('junk: a path that only looks like a collector is not a pageview', () => {
    expect(tool('https://acme.sk/api/event', '{"name":"signup"}')).toBeUndefined()
    expect(tool('https://acme.sk/api/send', '{}')).toBeUndefined()
    expect(tool('https://acme.sk/e/?id=4')).toBeUndefined()
  })
})
