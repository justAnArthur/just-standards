import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import accessibilityStatement from './check.ts'

const filler = (sentence: string, times: number) => Array.from({ length: times }, () => sentence).join(' ')
const page = (footer: string, main = 'Požičovňa áut') => html('<title>Acme</title>', `<main>${main}</main><footer>${footer}</footer>`, 'sk')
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

test('passes when every page links a statement with the standard, the status, a contact and a date', async () => {
  const good = serve({ '/': page(LINK), '/cennik': page(LINK), '/vyhlasenie-o-pristupnosti': STATEMENT })
  expect(await accessibilityStatement(good.ctx())).toEqual({
    state: 'pass',
    evidence: '3 pages link /vyhlasenie-o-pristupnosti, which names the standard, the conformance status, a contact and a date',
  })
})

test('junk: an "Accessibility" link to a page that mentions WCAG once', async () => {
  const junk = serve({ '/': page('<a href="/a11y">Accessibility</a>'), '/a11y': page('', 'We care about WCAG.') })
  const outcome = await accessibilityStatement(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/a11y')
  expect(outcome.evidence).toContain('under 120')
  expect(outcome.evidence).toContain('states no conformance status')
  expect(outcome.evidence).toContain('gives no way to report a barrier')
})

test('junk: the statement linked from the home page only', async () => {
  const junk = serve({ '/': page(LINK), '/cennik': page(''), '/kontakt': page(''), '/vyhlasenie-o-pristupnosti': STATEMENT })
  expect(await accessibilityStatement(junk.ctx())).toEqual({
    state: 'fail',
    evidence: '2 of 4 pages link no accessibility statement (/cennik, /kontakt)',
  })
})

test('junk: a long statement without a status or a contact, and a link that answers 404', async () => {
  const junk = serve({
    '/': page(LINK),
    '/vyhlasenie-o-pristupnosti': page(
      '',
      `<h1>Vyhlásenie o prístupnosti</h1><p>${filler('Dbáme na prístupnosť podľa WCAG 2.1 a zákona 351/2022, rok 2026.', 20)}</p>`,
    ),
    '/broken/': page('<a href="/pristupnost">Prístupnosť</a>'),
  })
  const outcome = await accessibilityStatement(junk.ctx())
  expect(outcome.evidence).toContain('states no conformance status')
  expect(outcome.evidence).toContain('gives no way to report a barrier')
  expect((await accessibilityStatement(junk.ctx('/broken/'))).evidence).toContain('/pristupnost answered 404')
})
