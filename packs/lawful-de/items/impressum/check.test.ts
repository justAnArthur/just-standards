import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import impressum, { imprintGaps } from './check.ts'

const page = (main: string, footer = '<a href="/impressum">Impressum</a> <a href="/datenschutz">Datenschutz</a>') =>
  html('<title>Acme</title>', `<main>${main}</main><footer>${footer}</footer>`, 'de')
const IMPRINT = `<h1>Impressum</h1><p>Angaben gemäß § 5 DDG</p>
  <p>Acme Software GmbH<br>Hauptstraße 12<br>10115 Berlin</p>
  <p>Vertreten durch die Geschäftsführerin Anna Muster</p>
  <p>Registergericht: Amtsgericht Charlottenburg, HRB 123456 B</p>
  <p>Kontakt: Telefon +49 30 1234567, E-Mail: <a href="mailto:info@acme.de">info@acme.de</a></p>
  <p>USt-IdNr.: DE123456789</p>`

const servers: ReturnType<typeof site>[] = []
const serve = (routes: Parameters<typeof site>[0], sitemap = ['/']) => {
  const fixture = site(routes, sitemap)
  servers.push(fixture)
  return fixture
}
afterAll(() => servers.forEach(fixture => fixture.server.stop(true)))

test('passes a GmbH whose every page links an imprint with its address, e-mail, representative and register', async () => {
  const good = serve({ '/': page('Software aus Berlin <a href="/leistungen">Leistungen</a>'), '/leistungen': page('Beratung'), '/impressum': page(IMPRINT) })
  expect(await impressum(good.ctx())).toEqual({
    state: 'pass',
    evidence: '/impressum names Acme Software GmbH, an address, an e-mail address and what its form asks, reached from all 3 pages checked',
  })
})

test('an imprint reached through the contact page is within two clicks; a sole trader needs no register or representative', async () => {
  const trader = serve({
    '/': page('Fotografie', '<a href="/kontakt">Kontakt</a>'),
    '/kontakt': page('Schreiben Sie mir', '<a href="/kontakt">Kontakt</a> <a href="/impressum">Impressum</a>'),
    '/impressum': page('<h1>Impressum</h1><p>Max Mustermann Fotografie, Lindenweg 3, 80331 München. E-Mail: max (at) muster-foto (dot) de</p>'),
  })
  expect(await impressum(trader.ctx())).toMatchObject({ state: 'pass', evidence: expect.stringContaining('/impressum names the operator') })
})

test('an imprint section on a one-pager, linked as /#impressum, is read from the page itself', async () => {
  const onePager = serve({ '/': page(`<p>Willkommen</p><section id="impressum">${IMPRINT}</section>`, '<a href="/#impressum">Impressum</a>') })
  expect(await impressum(onePager.ctx())).toMatchObject({ state: 'pass' })
})

test('junk: an "Impressum" link to a page with the brand and a contact form only', async () => {
  const junk = serve({ '/': page('Software'), '/impressum': page('<h1>Impressum</h1><p>Acme Software GmbH</p><form><input name="msg"></form>') })
  const outcome = await impressum(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('no address with a postcode')
  expect(outcome.evidence).toContain('no e-mail address')
  expect(outcome.evidence).toContain('names no representative of Acme Software GmbH')
  expect(outcome.evidence).toContain('gives no register number for Acme Software GmbH')
})

test('junk: no page links an imprint, and an imprint linked from the home page only', async () => {
  const none = serve({ '/': page('Software', '<a href="/datenschutz">Datenschutz</a>') })
  expect(await impressum(none.ctx())).toEqual({ state: 'fail', evidence: 'none of 1 pages links an imprint (Impressum)' })
  const homeOnly = serve(
    { '/': page('Software <a href="/shop">Shop</a>'), '/shop': page('Produkte', '<a href="/datenschutz">Datenschutz</a>'), '/impressum': page(IMPRINT) },
    ['/', '/shop'],
  )
  expect(await impressum(homeOnly.ctx())).toEqual({
    state: 'fail',
    evidence: expect.stringContaining("/impressum is a full imprint, but 1 of 3 pages don't reach it within two clicks (/shop)"),
  })
})

test('junk: an imprint link that answers 404, and a made-up VAT number', async () => {
  const broken = serve({ '/': page('Software') })
  expect((await impressum(broken.ctx())).evidence).toContain('/impressum answered 404')
  expect(imprintGaps(`${IMPRINT.replace('DE123456789', 'DE12345')}`, IMPRINT).gaps).toEqual(['USt-IdNr. DE12345 is not in its format'])
})

test('an app shell that renders in the browser is "couldn\'t check", never a finding', async () => {
  const shell = serve({ '/': '<!doctype html><html lang="de"><body><div id="app"></div><script src="/app.js"></script></body></html>' })
  expect(await impressum(shell.ctx())).toEqual({ state: 'error', evidence: expect.stringContaining('serves no links and almost no text') })
})

test('the operator is the first company with a German legal form, not a processor named before it, and headings are left out', () => {
  const text =
    'Hilfe Impressum Angaben gemäß § 5 DDG Wir nutzen Dienste der Google Inc. für Analysen. Acme Versand GmbH Lindenweg 3 80331 München E-Mail: info@acme.de'
  expect(imprintGaps(text, '').company).toBe('Acme Versand GmbH')
  expect(imprintGaps(text, '').gaps).toEqual([
    'names no representative of Acme Versand GmbH (Geschäftsführer, Vorstand)',
    'gives no register number for Acme Versand GmbH (HRB …, HRA …)',
  ])
})

test("an imprint a firewall challenges under a 200 is couldn't measure, never not met", async () => {
  const walled = () => new Response('<h1>Just a moment...</h1>', { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } })
  const shut = serve({ '/': page('Software'), '/impressum': walled })
  expect(await impressum(shut.ctx())).toMatchObject({ state: 'error', reason: 'refused', evidence: expect.stringContaining('firewall answered 200') })
})
