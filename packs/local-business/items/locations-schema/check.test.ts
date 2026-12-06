import { afterAll, expect, test } from 'bun:test'
import { CONTEXT, html, kept, ld, neglected, site, withContext } from 'just-standards/sdk/testing/places'
import locationsSchema, { missingOf } from './check.ts'

const good = kept()
const bad = neglected()
const graph = site({
  // a LocalBusiness in an @graph, typed as a list, with openingHours as text and geo as numeric strings
  '/': o =>
    html(
      ld({
        '@graph': [
          {
            '@type': ['AutoRental', 'LocalBusiness'],
            name: 'Acme',
            url: `${o}/`,
            telephone: '+421 900 200 200',
            address: { streetAddress: 'Dlhá 248', postalCode: '905 01', addressLocality: 'Senica', addressCountry: { '@type': 'Country', name: 'SK' } },
            geo: { latitude: '48.68', longitude: '17.36' },
            openingHours: 'Mo-Fr 08:00-18:00',
          },
        ],
      }),
      '<p>Dlhá 248, 905 01 Senica</p>',
    ),
})
// the cheapest node that fills every field: a street of "1", telephone "x", geo 0,0, hours as prose
const junk = site({
  '/': o =>
    html(
      ld({
        '@type': 'AutoRental',
        name: 'Acme',
        url: `${o}/`,
        telephone: 'x',
        address: { '@type': 'PostalAddress', streetAddress: '1', postalCode: 'x', addressLocality: 'Senica', addressCountry: 'SK' },
        geo: { latitude: 0, longitude: 0 },
        openingHours: 'always open',
      }),
      '<h1>Acme</h1>',
    ),
})
// a complete node, with an address the page never shows
const unseen = site({
  '/': o =>
    html(
      ld({
        '@type': 'AutoRental',
        name: 'Acme',
        url: `${o}/`,
        telephone: '+421 34 651 2345',
        address: { '@type': 'PostalAddress', streetAddress: 'Dlhá 248', postalCode: '905 01', addressLocality: 'Senica', addressCountry: 'SK' },
        geo: { latitude: 48.68, longitude: 17.36 },
        openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday'], opens: '08:00', closes: '18:00' }],
      }),
      '<h1>Acme</h1><p>Call us.</p>',
    ),
})
afterAll(() => [good, bad, graph, junk, unseen].forEach(s => s.server.stop(true)))

test('junk: filler in every field fails, field by field', async () => {
  const outcome = await locationsSchema(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('a real address.streetAddress ("1")')
  expect(outcome.evidence).toContain('a real address.postalCode ("x")')
  expect(outcome.evidence).toContain('a real telephone ("x")')
  expect(outcome.evidence).toContain('real geo coordinates (0, 0)')
  expect(outcome.evidence).toContain("openingHours in schema.org's form")
})

test('junk: a complete node whose address the page never shows fails', async () => {
  expect(await locationsSchema(unseen.ctx())).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining("Acme (Dlhá 248): its street isn't written on /"),
  })
})

test('every branch an AutoRental with a full address, phone, geo, hours and a url that answers, across home, contact and branch pages', async () => {
  const outcome = await locationsSchema(await withContext(good.ctx(), CONTEXT))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toStartWith('2 LocalBusiness nodes (AutoRental), each with a name, a full PostalAddress')
})

test('a LocalBusiness typed as a list in an @graph, with openingHours text, passes', async () => {
  expect((await locationsSchema(graph.ctx())).state).toBe('pass')
})

test('names what each node lacks, and the context locations without a node', async () => {
  const outcome = await locationsSchema(await withContext(bad.ctx(), CONTEXT))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('Acme on / lacks address, telephone, geo, openingHoursSpecification')
  expect(outcome.evidence).toContain(
    '2 of the 2 locations in the business context have no LocalBusiness: Acme Letisko (Ivanská cesta 5285/91), Acme Mesto (Seberíniho 9)',
  )
})

test('Places in a contactPoint are named as the near miss', async () => {
  const places = site({
    '/': () =>
      html(ld({ '@type': 'Organization', contactPoint: { '@type': 'Place', name: 'Acme Letisko', address: 'Ivanská cesta 5285/91, 821 04 Bratislava' } })),
  })
  const outcome = await locationsSchema(places.ctx())
  places.server.stop(true)
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      'no LocalBusiness JSON-LD (AutoRental or another subtype); 1 schema.org Place node with an address (Acme Letisko (Ivanská cesta 5285/91)) on /: make each a LocalBusiness subtype such as AutoRental (read /)',
  })
})

test('a text address is not a PostalAddress', () => {
  expect(
    missingOf({
      '@type': 'AutoRental',
      name: 'A',
      address: 'Dlhá 248, Senica',
      telephone: '+421 34 651 2345',
      geo: { latitude: 1, longitude: 2 },
      openingHours: 'Mo',
      url: 'x',
    }),
  ).toEqual(['a PostalAddress (address is plain text)'])
})
