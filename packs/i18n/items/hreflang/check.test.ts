import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import hreflang, { headerAlternates, sitemapAlternates } from './check.ts'

const alt = (code: string, href: string) => `<link rel="alternate" hrefLang="${code}" href="${href}">`

const single = site({ '/': html('<title>Home</title>'), '/a': html('<title>A</title>') })
const good = site({
  '/': o => html(alt('en', `${o}/`) + alt('sk', `${o}/sk`) + alt('x-default', `${o}/`)),
  '/sk': o => html(alt('sk', `${o}/sk`) + alt('en', `${o}/`) + alt('x-default', `${o}/`), '', 'sk'),
})
const bad = site(
  {
    '/': html('<title>Home</title>', '<a href="/sk">Slovensky</a>'),
    // no x-default, an underscore code, and a German page that doesn't link back
    '/b': o => html(alt('en', `${o}/b`) + alt('en_GB', `${o}/b`) + alt('de', `${o}/b-de`)),
    '/b-de': html('', '', 'de'),
    // an alternate that's gone
    '/c': o => html(alt('en', `${o}/c`) + alt('fr', `${o}/gone`) + alt('x-default', `${o}/c`)),
    // calls itself English in a Slovak page, and doesn't list itself
    '/d': o => html(alt('en', `${o}/d`) + alt('x-default', `${o}/`), '', 'sk'),
    '/e': o => html(alt('sk', `${o}/sk-e`) + alt('x-default', `${o}/`)),
  },
  ['/', '/b', '/c', '/d', '/e'],
)
// two languages, by the switcher, and not one hreflang tag
const switcherOnly = site({
  '/': html('<title>Domov</title>', '<a href="/en">English</a><h1>Požičovňa</h1>', 'sk'),
  '/en': html('<title>Home</title>', '<a href="/">Slovensky</a><h1>Rental</h1>'),
})
// alternates in the sitemap alone, as Google allows: pages with no tag in their HTML
const viaSitemap = Bun.serve({
  port: 0,
  fetch(request) {
    const { origin, pathname } = new URL(request.url)
    const set = `<xhtml:link rel="alternate" hreflang="sk" href="${origin}/"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en"/>`
    if (pathname === '/robots.txt') return new Response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml`)
    if (pathname === '/sitemap.xml')
      return new Response(
        `<?xml version="1.0"?><urlset xmlns:xhtml="http://www.w3.org/1999/xhtml"><url><loc>${origin}/</loc>${set}</url><url><loc>${origin}/en</loc>${set}</url></urlset>`,
        { headers: { 'content-type': 'application/xml' } },
      )
    if (pathname === '/')
      return new Response(html('<title>Domov</title>', '<a href="/en" hreflang="en">English</a><h1>Požičovňa</h1>', 'sk'), {
        headers: { 'content-type': 'text/html' },
      })
    if (pathname === '/en')
      return new Response(html('<title>Home</title>', '<a href="/" hreflang="sk">Slovensky</a><h1>Rental</h1>'), { headers: { 'content-type': 'text/html' } })
    return new Response('nope', { status: 404 })
  },
})
// relative hrefs, which Google asks to be fully qualified
const relative = site({
  '/': html(alt('en', '/') + alt('sk', '/sk') + alt('x-default', '/')),
  '/sk': html(alt('sk', '/sk') + alt('en', '/') + alt('x-default', '/'), '', 'sk'),
})
afterAll(() => {
  for (const s of [single, good, bad, switcherOnly, relative]) s.server.stop(true)
  viaSitemap.stop(true)
})

test('a single-language site is not applicable', async () => {
  expect(await hreflang(single.ctx())).toEqual({ state: 'na', evidence: 'one language (en, from <html lang>)' })
})

test('junk: a site in two languages without any hreflang fails', async () => {
  expect(await hreflang(switcherOnly.ctx())).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('the site is in sk (<html lang>), en (switcher), but none of 2 pages carries hreflang alternates'),
  })
})

test('reciprocal alternates with x-default pass', async () => {
  const outcome = await hreflang(good.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('en, sk, x-default: valid, reciprocal')
})

test('names each way alternates break', async () => {
  const outcome = await hreflang(bad.ctx())
  expect(outcome.state).toBe('fail')
  const evidence = outcome.evidence
  expect(evidence).toContain('/b: hreflang "en_GB" uses _ (write en-GB)')
  expect(evidence).toContain("/b: hreflang de → /b-de, which doesn't link back")
  expect(evidence).toContain(`/c: hreflang fr → ${bad.url}/gone answered 404`)
  expect(evidence).toContain("/e: its alternates don't include the page itself")
  expect(evidence).toContain('/: its alternates leave out en (<html lang>), sk (switcher)')
  // recommended or unread by Google: reported, not failed
  expect(evidence).toContain('to improve: ')
  expect(evidence).toContain('/b: no x-default')
  expect(evidence).toContain('/d: lists itself as en but <html lang="sk">')
})

test('alternates in the sitemap alone count: the three ways are equivalent to Google', async () => {
  const outcome = await hreflang({ ...good.ctx(), asset: { id: 'site', kind: 'website', url: `http://localhost:${viaSitemap.port}` } })
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('2 of 2 pages carry alternates (sitemap)')
  expect(outcome.evidence).toContain('to improve: /: no x-default')
})

test('junk: relative alternate URLs fail', async () => {
  const outcome = await hreflang(relative.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/: hreflang sk → "/sk" is not a fully-qualified URL')
})

test('reads Link headers and sitemap entries', () => {
  expect(headerAlternates('<https://a.sk/en>; rel="alternate"; hreflang="en", <https://a.sk/>; rel="alternate"; hreflang="sk"', 'https://a.sk/')).toEqual([
    { code: 'en', href: 'https://a.sk/en', written: 'https://a.sk/en', via: 'header' },
    { code: 'sk', href: 'https://a.sk/', written: 'https://a.sk/', via: 'header' },
  ])
  const map = sitemapAlternates('<urlset><url><loc>https://a.sk/</loc><xhtml:link rel="alternate" hreflang="en" href="https://a.sk/en" /></url></urlset>')
  expect(map.get('https://a.sk/')).toEqual([{ code: 'en', href: 'https://a.sk/en', written: 'https://a.sk/en', via: 'sitemap' }])
})

test("an alternate that redirects isn't claimed to answer 200", async () => {
  const geo = site({
    '/': o => html(alt('en', `${o}/`) + alt('sk', `${o}/sk`) + alt('x-default', `${o}/`)),
    '/sk': () => new Response(null, { status: 302, headers: { location: '/' } }),
  })
  const outcome = await hreflang(geo.ctx())
  geo.server.stop(true)
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).not.toContain('every alternate answers 200')
  expect(outcome.evidence).toContain('hreflang sk → /sk redirects (302)')
})

test("an alternate a firewall challenges under a 200 is couldn't measure, never one that doesn't link back", async () => {
  const walled = () => new Response('<h1>Just a moment...</h1>', { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } })
  const shut = site({ '/': o => html(alt('en', `${o}/`) + alt('sk', `${o}/sk`)), '/sk': walled }, ['/'])
  try {
    expect(await hreflang(shut.ctx())).toMatchObject({ state: 'error', reason: 'refused', evidence: expect.stringContaining('firewall answered 200') })
  } finally {
    shut.server.stop(true)
  }
})
