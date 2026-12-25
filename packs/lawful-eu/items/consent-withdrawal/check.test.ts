import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

// a real browser: accepting, coming back and looking for the control takes seconds
setDefaultTimeout(60_000)
const available = await browserAvailable('lawful-eu/consent-withdrawal')

/** A banner that remembers the choice in localStorage and stays away once it is made. */
const banner = `<div id="cmp" style="position:fixed;bottom:0;left:0;right:0;background:#fff"><p>We use cookies to measure visits.</p>
  <button onclick="localStorage.consent='all'; cmp.remove()">Accept all</button>
  <button onclick="localStorage.consent='none'; cmp.remove()">Reject all</button></div>
  <script>if (localStorage.consent) cmp.remove()</script>`
const page = (footer: string, after = '') =>
  html(`<main><h1>Hi</h1></main><footer>${footer}</footer>${banner}<script>if (localStorage.consent) { ${after} }</script>`)

const site = serve({
  // a footer button that reopens the banner
  '/settings/': page('<button onclick="localStorage.clear(); location.reload()">Cookie-Einstellungen</button>'),
  // a consent manager's floating widget, shown once a choice is stored
  '/widget/': page(
    '',
    'document.body.insertAdjacentHTML(\'beforeend\', \'<div id="CookiebotWidget"><button aria-label="Cookie preferences"></button></div>\')',
  ),
  // the control lives on the cookie policy the footer links
  // the cookie policy holds the control, and the privacy policy linked before it doesn't
  '/linked/': page('<a href="/linked/privacy">Privacy policy</a> <a href="/linked/cookie-policy">Cookie policy</a>'),
  '/linked/privacy': html('<main><h1>Privacy policy</h1></main>'),
  '/linked/cookie-policy': html('<main><h1>Cookie policy</h1><a href="javascript:Cookiebot.renew()">Change your consent</a></main>'),
  // nothing to consent to
  '/plain/': html('<main><h1>Hi</h1></main><footer><a href="/about">About</a></footer>'),
  // the cheap way: the banner is gone for good once accepted, and the policy page has no control either
  '/gone/': page('<a href="/gone/privacy">Privacy policy</a>'),
  '/gone/privacy': html('<main><h1>Privacy policy</h1><p>We use cookies. Contact us to change your mind.</p></main>'),
  // controls left in the markup but not shown: a footer button and a manager's floating button, both hidden
  '/hidden/': page(
    '<button style="display:none" onclick="localStorage.clear(); location.reload()">Cookie settings</button>',
    'document.body.insertAdjacentHTML(\'beforeend\', \'<button id="ot-sdk-btn-floating" style="visibility:hidden">Cookie preferences</button>\')',
  ),
  // the banner is only hidden once accepted, and its "Cookie settings" button with it
  '/dismissed/': html(`<main><h1>Hi</h1></main><div id="cmp" style="position:fixed;bottom:0;left:0;right:0;background:#fff">
    <p>We use cookies to measure visits.</p>
    <button onclick="localStorage.consent='all'; cmp.style.display='none'">Accept all</button>
    <button onclick="localStorage.consent='none'; cmp.style.display='none'">Reject all</button>
    <button>Cookie settings</button></div>
    <script>if (localStorage.consent) cmp.style.display='none'</script>`),
})
// the policy that may hold the control is one the host's firewall keeps from the checker
const walled = serve({
  '/': page('<a href="/cookie-policy">Cookie policy</a>'),
  '/cookie-policy': () => new Response(html('<h1>Checking your browser</h1>'), { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } }),
})
afterAll(() => walled.stop())
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('consent-withdrawal', () => {
  test('passes a cookie-settings button in the footer', async () => {
    expect(await checkItem('lawful-eu/consent-withdrawal', site.url('/settings/'))).toEqual({
      state: 'pass',
      evidence: expect.stringContaining('after "Accept all", "Cookie-Einstellungen" reopens the choice on the page'),
    })
  })
  test("passes a consent manager's floating widget", async () => {
    expect(await checkItem('lawful-eu/consent-withdrawal', site.url('/widget/'))).toMatchObject({ state: 'pass' })
  })
  test('passes a control on the cookie policy the page links', async () => {
    expect(await checkItem('lawful-eu/consent-withdrawal', site.url('/linked/'))).toEqual({
      state: 'pass',
      evidence: expect.stringContaining('after "Accept all", "Change your consent" reopens the choice on /linked/cookie-policy, which the page links'),
    })
  })
  test('a site without a banner asked for no consent: not applicable', async () => {
    expect(await checkItem('lawful-eu/consent-withdrawal', site.url('/plain/'))).toMatchObject({ state: 'na' })
  })
  test('junk: a cookie-settings button and a floating button that are hidden', async () => {
    expect(await checkItem('lawful-eu/consent-withdrawal', site.url('/hidden/'))).toEqual({
      state: 'fail',
      evidence: expect.stringContaining('after "Accept all", no way to change or withdraw the choice'),
    })
  })
  test("junk: the dismissed banner's own settings button, hidden with it", async () => {
    expect(await checkItem('lawful-eu/consent-withdrawal', site.url('/dismissed/'))).toEqual({
      state: 'fail',
      evidence: expect.stringContaining('after "Accept all", no way to change or withdraw the choice'),
    })
  })
  test('junk: a banner gone for good once accepted, and a privacy policy that says to write in', async () => {
    expect(await checkItem('lawful-eu/consent-withdrawal', site.url('/gone/'))).toEqual({
      state: 'fail',
      evidence: expect.stringContaining('after "Accept all", no way to change or withdraw the choice'),
    })
  })
  test("a policy page the host refuses the checker is couldn't measure, never no way to withdraw", async () => {
    expect(await checkItem('lawful-eu/consent-withdrawal', walled.url('/'))).toMatchObject({ state: 'error', reason: 'refused' })
  })
})
