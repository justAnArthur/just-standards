import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import disputeResolution, { statements } from './check.ts'

const page = (main: string, footer = '<a href="/impressum">Impressum</a> <a href="/agb">AGB</a>') =>
  html('<title>Acme</title>', `<main>${main}</main><footer>${footer}</footer>`, 'de')
const IMPRINT = '<h1>Impressum</h1><p>Acme GmbH, Hauptstraße 1, 10115 Berlin.</p>'
const STATEMENT = 'Wir sind nicht bereit oder verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.'

const servers: ReturnType<typeof site>[] = []
const serve = (routes: Parameters<typeof site>[0]) => {
  const fixture = site(routes, ['/'])
  servers.push(fixture)
  return fixture
}
afterAll(() => servers.forEach(fixture => fixture.server.stop(true)))

test('passes the usual statement in the imprint, that the operator neither will nor must take part', async () => {
  const good = serve({ '/': page('Shop'), '/impressum': page(`${IMPRINT}<p>${STATEMENT}</p>`), '/agb': page('<h1>AGB</h1>') })
  expect(await disputeResolution(good.ctx())).toEqual({ state: 'pass', evidence: expect.stringContaining(`/impressum: "${STATEMENT}"`) })
})

test('passes a statement in the terms that names the body the operator takes part before', async () => {
  const sentences = await statements([
    {
      url: 'https://acme.de/agb',
      html: page(
        '<p>Wir nehmen an Streitbeilegungsverfahren vor der Universalschlichtungsstelle des Bundes, Zentrum für Schlichtung e.V., Straßburger Straße 8, 77694 Kehl, teil.</p>',
      ),
    },
  ])
  expect(sentences).toHaveLength(1)
})

test('a stale ODR link beside the statement is named, and does not fail on its own', async () => {
  const good = serve({
    '/': page('Shop'),
    '/impressum': page(`${IMPRINT}<p>Plattform der EU: <a href="https://ec.europa.eu/consumers/odr/">ec.europa.eu/consumers/odr</a>.</p><p>${STATEMENT}</p>`),
  })
  expect(await disputeResolution(good.ctx())).toEqual({
    state: 'pass',
    evidence: expect.stringContaining('/impressum still link the EU ODR platform, closed since 20 July 2025'),
  })
})

test('junk: only the ODR link, and a heading "Streitschlichtung" without the stance', async () => {
  const junk = serve({
    '/': page('Shop'),
    '/impressum': page(
      `${IMPRINT}<h2>Streitschlichtung</h2><p>Die EU-Kommission stellt eine Plattform bereit: <a href="https://ec.europa.eu/consumers/odr/">ODR</a></p>`,
    ),
  })
  expect(await disputeResolution(junk.ctx())).toEqual({
    state: 'fail',
    evidence: expect.stringContaining('no page says whether the operator takes part in consumer dispute resolution'),
  })
})

test('the statements of real imprints and terms: in the third person, and on "Schlichtungsverfahren"', async () => {
  const sentences = await statements([
    {
      url: 'https://acme.de/impressum',
      html: page(
        '<p>Gemäß § 36 Verbraucherstreitbeilegungsgesetz (VSBG) weisen wir darauf hin, dass die Acme Handels GmbH nicht an einem Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilnimmt und hierzu auch nicht verpflichtet ist.</p>',
      ),
    },
    {
      url: 'https://acme.de/agb',
      html: page(
        '<p>Wir sind immer bemüht, Meinungsverschiedenheiten einvernehmlich beizulegen. Darüber hinaus haben wir uns entschieden, nicht an einem Schlichtungsverfahren teilzunehmen.</p>',
      ),
    },
  ])
  expect(sentences.map(entry => entry.page)).toEqual(['/impressum', '/agb'])
})

// spiegel.de: an author's page under /impressum/ comes before the imprint itself (v2)
test('reads the page a link names as the imprint, not the first page whose path holds "impressum"', async () => {
  const footer = '<a href="/impressum/autor-1">Anna Muster</a> <a href="/impressum">Impressum</a> <a href="/agb">AGB</a>'
  const fixture = serve({
    '/': page('Nachrichten', footer),
    '/impressum/autor-1': page('<h1>Anna Muster</h1><p>Redakteurin</p>', footer),
    '/impressum': page(`${IMPRINT}<p>${STATEMENT}</p>`, footer),
    '/agb': page('<h1>AGB</h1>', footer),
  })
  expect(await disputeResolution(fixture.ctx())).toEqual({ state: 'pass', evidence: expect.stringContaining(`/impressum: "${STATEMENT}"`) })
})
