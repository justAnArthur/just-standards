import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

// a real browser: loading a page, letting it settle and probing it takes seconds
setDefaultTimeout(60_000)
const available = await browserAvailable('packs/lawful-eu (browser items)')

// 127.0.0.1 on the same port is another site; `/g/collect?tid=G-…` is a Google Analytics hit on any host.
const banner = (buttons: string) =>
  `<div id="cmp" style="position:fixed;bottom:0;left:0;right:0;background:#fff"><p>We use cookies to measure visits.</p>${buttons}</div>`
let port = 0
const site = serve({
  '/g/collect': () => new Response(new Uint8Array([71, 73, 70]), { headers: { 'content-type': 'image/gif' } }),
  // nothing to consent to; a footer's cookie-policy link beside a newsletter's OK is no banner
  '/plain/': html('<main><h1>Hi</h1></main><footer><a href="/cookies">Cookie policy</a><form><input aria-label="E-mail"><button>OK</button></form></footer>'),
  // tracks on load
  '/eager/': html(
    `<main><h1>Hi</h1></main>${banner('<button>Accept all</button><button>Reject all</button>')}<script>document.cookie = '_ga=GA1.1.1; path=/'</script>`,
  ),
  // accept on the first layer, reject behind settings
  '/no-reject/': html(`<main><h1>Hi</h1></main>${banner('<button>Prijať všetko</button><button>Nastavenia</button>')}`),
  // reject that doesn't stop the pixel
  '/leaky-reject/': req =>
    new Response(
      html(
        `<main><h1>Hi</h1></main>${banner(`<button onclick="cmp.remove()">Prijať všetko</button><button onclick="cmp.remove(); new Image().src='http://127.0.0.1:${new URL(req.url).port}/g/collect?v=2&tid=G-TEST&gcs=G111'">Odmietnuť všetko</button>`)}`,
      ),
      { headers: { 'content-type': 'text/html' } },
    ),
  // manufactum.de: Exactag served from the site's own host (a first-party CNAME) before any choice and after reject
  '/js/exactag.js': () =>
    new Response("document.cookie = 'exactag_new_user=1; path=/'; new Image().src = '/pi.aspx?ref=' + encodeURIComponent(location.href)", {
      headers: { 'content-type': 'text/javascript' },
    }),
  '/first-party/': html(
    `<main><h1>Hi</h1></main>${banner('<button onclick="cmp.remove()">Alle akzeptieren</button><button onclick="cmp.remove()">Cookies ablehnen</button>')}<script src="/js/exactag.js"></script>`,
  ),
  // Consent Mode with both storages denied still sends its cookieless ping before any choice
  '/cookieless/': req =>
    new Response(
      html(
        `<main><h1>Hi</h1></main>${banner('<button onclick="cmp.remove()">Accept all</button><button onclick="cmp.remove()">Reject all</button>')}<script>new Image().src='http://127.0.0.1:${new URL(req.url).port}/g/collect?v=2&tid=G-TEST&gcs=G100'</script>`,
      ),
      { headers: { 'content-type': 'text/html' } },
    ),
  '/good/': html(
    `<main><h1>Hi</h1></main>${banner('<button onclick="cmp.remove()">Alle akzeptieren</button><button onclick="cmp.remove()">Nur notwendige</button>')}`,
  ),
})
port = site.port
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('cookie-consent', () => {
  test('a site that tracks nothing needs no banner', async () => {
    expect(await checkItem('lawful-eu/cookie-consent', site.url('/plain/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('no cookie banner, and nothing tracks, before or after scrolling the page'),
    })
  })
  test('fails a tracker cookie set before any choice', async () => {
    expect(await checkItem('lawful-eu/cookie-consent', site.url('/eager/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('before any choice, cookies _ga (Google Analytics)'),
    })
  })
  test('fails a banner without reject on its first layer', async () => {
    expect(await checkItem('lawful-eu/cookie-consent', site.url('/no-reject/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('offers "Prijať všetko" but no reject on its first layer, only "Nastavenia"'),
    })
  })
  test('fails a reject that still sends a hit', async () => {
    expect(await checkItem('lawful-eu/cookie-consent', site.url('/leaky-reject/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining(`after "Odmietnuť všetko", requests to Google Analytics (127.0.0.1:${port})`),
    })
  })
  test("fails a tracker served from the site's own host before any choice", async () => {
    expect(await checkItem('lawful-eu/cookie-consent', site.url('/first-party/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('Exactag'),
    })
  })
  test("fails Consent Mode's cookieless ping before any choice (EDPB Guidelines 2/2023)", async () => {
    expect(await checkItem('lawful-eu/cookie-consent', site.url('/cookieless/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining('cookieless ping, gcs=G100'),
    })
  })
  test('passes a banner with reject beside accept', async () => {
    expect(await checkItem('lawful-eu/cookie-consent', site.url('/good/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('the banner offers "Nur notwendige" beside "Alle akzeptieren"; after "Nur notwendige" nothing tracks'),
    })
  })
})
