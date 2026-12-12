import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import withdrawalFunction, { functionsOn } from './check.ts'

const page = (main: string, footer: string, lang = 'de') => html('<title>Acme</title>', `<main>${main}</main><footer>${footer}</footer>`, lang)
const SHOP = 'Schuhe ab 49 € <a href="/warenkorb">Warenkorb</a>'
const FOOTER = '<a href="/agb">AGB</a> <a href="/widerruf">Vertrag widerrufen</a>'

const servers: ReturnType<typeof site>[] = []
const serve = (routes: Parameters<typeof site>[0]) => {
  const fixture = site(routes, ['/'])
  servers.push(fixture)
  return fixture
}
afterAll(() => servers.forEach(fixture => fixture.server.stop(true)))

test('passes a shop whose footer links "Vertrag widerrufen" on every page', async () => {
  const good = serve({ '/': page(SHOP, FOOTER), '/warenkorb': page('Ihr Warenkorb', FOOTER), '/widerruf': page('<form>…</form>', FOOTER) })
  expect(await withdrawalFunction(good.ctx())).toEqual({ state: 'pass', evidence: '"vertrag widerrufen" is shown on all 3 pages checked' })
})

test('reads a button and the labels of other languages, and not the withdrawal instructions or the model form', async () => {
  expect(await functionsOn('<button type="button">Odstúpiť od zmluvy tu</button>', 'https://acme.sk/')).toHaveLength(1)
  expect(await functionsOn('<a href="/withdraw">Withdraw from contract here</a>', 'https://acme.ie/')).toHaveLength(1)
  expect(await functionsOn('<a href="/x">Se rétracter du contrat ici</a>', 'https://acme.fr/')).toHaveLength(1)
  expect(
    await functionsOn('<a href="/a">Widerrufsbelehrung</a><a href="/b">Muster-Widerrufsformular</a><a href="/c">Right of withdrawal</a>', 'https://acme.de/'),
  ).toEqual([])
})

test('a site that shows no sign of selling is not applicable: an article slug about prizes is not a price list', async () => {
  const brochure = serve({
    '/': page(
      'Architekturbüro in Köln',
      '<a href="/impressum">Impressum</a> <a href="/wissenswertes/preise-und-auszeichnungen-fuer-uns">Unsere Auszeichnungen</a>',
    ),
  })
  expect(await withdrawalFunction(brochure.ctx())).toEqual({ state: 'na', evidence: expect.stringContaining('no distance contracts to withdraw from') })
})

test('junk: a shop that links only its withdrawal instructions and the model form', async () => {
  const junk = serve({
    '/': page(SHOP, '<a href="/widerrufsbelehrung">Widerrufsbelehrung</a> <a href="/formular.pdf">Muster-Widerrufsformular</a>'),
  })
  expect(await withdrawalFunction(junk.ctx())).toEqual({
    state: 'fail',
    evidence: expect.stringContaining('the site sells (a link to "warenkorb"), and none of 1 pages shows a "withdraw from contract here" link or button'),
  })
})
