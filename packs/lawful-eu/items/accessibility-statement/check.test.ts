import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import accessibilityStatement from './check.ts'

const filler = (sentence: string, times: number) => Array.from({ length: times }, () => sentence).join(' ')
const SELLS = 'Požičovňa áut od 29 € na deň'
const page = (footer: string, main = SELLS) => html('<title>Acme</title>', `<main>${main}</main><footer>${footer}</footer>`, 'sk')
const LINK = '<a href="/vyhlasenie-o-pristupnosti">Vyhlásenie o prístupnosti</a>'
const STATEMENT = page(
  LINK,
  `<h1>Vyhlásenie o prístupnosti</h1>
  <p>Acme Rent s.r.o. sa zaväzuje sprístupniť svoje webové sídlo podľa zákona č. 351/2022 Z. z. a smernice (EÚ) 2019/882.</p>
  <p>Stav súladu: toto webové sídlo je čiastočne v súlade s WCAG 2.1 úrovne AA (EN 301 549), pre nedostatky uvedené nižšie.</p>
  <p>${filler('Rezervačný formulár tretej strany nemá popisy všetkých polí a pracujeme na náprave s jeho dodávateľom.', 8)}</p>
  <p>Nedostatky nám nahláste na <a href="mailto:pristupnost@acme.sk">pristupnost@acme.sk</a>. Vyhlásenie bolo pripravené 12. 3. 2026.</p>`,
)

const servers: ReturnType<typeof site>[] = []
const serve = (routes: Parameters<typeof site>[0]) => {
  const fixture = site(
    routes,
    Object.keys(routes).filter(path => path.startsWith('/') && !path.includes('vyhlasenie')),
  )
  servers.push(fixture)
  return fixture
}
afterAll(() => servers.forEach(fixture => fixture.server.stop(true)))

test('passes a selling site whose every page links a statement with the standard, the status, a contact and a date', async () => {
  const good = serve({ '/': page(LINK), '/cennik': page(LINK), '/vyhlasenie-o-pristupnosti': STATEMENT })
  expect(await accessibilityStatement(good.ctx())).toEqual({
    state: 'pass',
    evidence:
      '/vyhlasenie-o-pristupnosti says against which standard or law the service is accessible, with a conformance status, a contact and a date, linked from every page checked',
  })
})

test('a site that shows no sign of selling is outside the EAA: not applicable', async () => {
  const brochure = serve({ '/': page('<a href="/o-nas">O nás</a>', 'Architektonický ateliér v Bratislave') })
  expect(await accessibilityStatement(brochure.ctx())).toEqual({
    state: 'na',
    evidence: expect.stringContaining('not an e-commerce service the EAA covers'),
  })
})

test('a selling site that links no statement at all fails', async () => {
  const shop = serve({ '/': page('<a href="/kontakt">Kontakt</a>'), '/kontakt': page('') })
  expect(await accessibilityStatement(shop.ctx())).toEqual({
    state: 'fail',
    evidence: 'the site sells (the price "29 €"), and none of 2 pages links an accessibility statement',
  })
})

test('junk: an "Accessibility" link to a page that mentions WCAG once', async () => {
  const junk = serve({ '/': page('<a href="/a11y">Accessibility</a>'), '/a11y': page('', 'We care about WCAG.') })
  const outcome = await accessibilityStatement(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/a11y')
  expect(outcome.evidence).toContain('under 120')
})

test('a statement linked from the home page only passes, and the evidence names the pages that do not link it: the law asks for the statement, not a link on every page', async () => {
  const shop = serve({ '/': page(LINK), '/cennik': page(''), '/kontakt': page(''), '/vyhlasenie-o-pristupnosti': STATEMENT })
  expect(await accessibilityStatement(shop.ctx())).toEqual({
    state: 'pass',
    evidence: expect.stringContaining("2 of 4 pages don't link it (/cennik, /kontakt)"),
  })
})

test('a statement without a status or a contact passes the law and names what the W3C model adds; junk: a link that answers 404', async () => {
  const shop = serve({
    '/': page(LINK),
    '/vyhlasenie-o-pristupnosti': page(
      '',
      `<h1>Vyhlásenie o prístupnosti</h1><p>${filler('Dbáme na prístupnosť podľa WCAG 2.1 a zákona 351/2022, rok 2026.', 20)}</p>`,
    ),
    '/broken/': page('<a href="/pristupnost">Prístupnosť</a>'),
  })
  const outcome = await accessibilityStatement(shop.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain(
    'beyond the law, the W3C model also asks for what it lacks: it states no conformance status, gives no way to report a barrier',
  )
  expect(await accessibilityStatement(shop.ctx('/broken/'))).toEqual({ state: 'fail', evidence: expect.stringContaining('/pristupnost answered 404') })
})

test("a statement a firewall challenges under a 200 is couldn't measure, never not met", async () => {
  const walled = () => new Response('<h1>Just a moment...</h1>', { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } })
  const shut = serve({ '/': page(LINK), '/vyhlasenie-o-pristupnosti': walled })
  expect(await accessibilityStatement(shut.ctx())).toMatchObject({
    state: 'error',
    reason: 'refused',
    evidence: expect.stringContaining('firewall answered 200'),
  })
})
