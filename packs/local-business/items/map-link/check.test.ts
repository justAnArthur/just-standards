import { afterAll, expect, test } from 'bun:test'
import { CONTEXT, html, kept, ld, neglected, site, withContext } from 'just-standards/sdk/testing/places'
import mapLink, { mapsOn, pointsAt } from './check.ts'

const good = kept()
const bad = neglected()
afterAll(() => [good, bad].forEach(s => s.server.stop(true)))

test('each branch page links to a map', async () => {
  expect(await mapLink(await withContext(good.ctx(), CONTEXT))).toEqual({
    state: 'pass',
    evidence: 'every location page links to a map of its location, or embeds one: 2 maps (2 pages for 2 locations)',
  })
})

test('without location pages, the contact page needs a map per location', async () => {
  expect(await mapLink(await withContext(bad.ctx(), CONTEXT))).toEqual({
    state: 'fail',
    evidence: '/kontakt has no map links for 2 locations (Acme Letisko (Ivanská cesta 5285/91), Acme Mesto (Seberíniho 9)) (1 page for 2 locations)',
  })
})

test('Google, Apple and OpenStreetMap links and embeds count; a map image does not', async () => {
  const maps = await mapsOn(`<a href="https://maps.app.goo.gl/abc">a</a><a href="https://maps.apple.com/?q=x">b</a>
    <iframe src="https://www.openstreetmap.org/export/embed.html"></iframe><img src="https://maps.googleapis.com/staticmap.png">`)
  expect(maps).toHaveLength(3)
})

test('one location on its contact page, with a map', async () => {
  const one = site({
    '/': html('', '<a href="/contact">Contact</a>'),
    '/contact': html('', '<a href="https://www.google.com/maps/search/?api=1&query=2+Flogv%C3%B8llurin+S%C3%B8rv%C3%A1gur">Map</a>'),
  })
  const outcome = await mapLink(await withContext(one.ctx(), '## Branches\n- Vágar Airport: 2 Flogvøllurin, Sørvágur 380'))
  one.server.stop(true)
  expect(outcome.state).toBe('pass')
})

test('junk: a map link to nowhere on the branch page fails', async () => {
  const branch = (o: string) => ({
    '@type': 'AutoRental',
    name: 'Acme Senica',
    url: `${o}/pobocky/senica`,
    address: { '@type': 'PostalAddress', streetAddress: 'Dlhá 248', postalCode: '905 01', addressLocality: 'Senica', addressCountry: 'SK' },
    geo: { latitude: 48.68, longitude: 17.36 },
  })
  const nowhere = site({
    '/': o => html(ld(branch(o)), '<a href="/pobocky/senica">Senica</a>'),
    '/pobocky/senica': o => html(ld(branch(o)), '<h1>Acme Senica</h1><p>Dlhá 248</p><a href="https://www.google.com/maps?q=nowhere">Mapa</a>'),
  })
  const outcome = await mapLink(nowhere.ctx())
  nowhere.server.stop(true)
  expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/pobocky/senica: no map points at Acme Senica (Dlhá 248)') })
})

test('a map by the street, or by coordinates near the geo, points at the place', () => {
  const place = { name: 'Acme Senica', street: 'Dlhá 248', locality: 'Senica', source: '/', node: { geo: { latitude: 48.68, longitude: 17.36 } } }
  expect(pointsAt('https://www.google.com/maps/search/?api=1&query=Dlh%C3%A1+248+Senica', place)).toBe(true)
  expect(pointsAt('https://www.openstreetmap.org/?mlat=48.6801&mlon=17.3605#map=17/48.6801/17.3605', place)).toBe(true)
  expect(pointsAt('https://www.google.com/maps/@48.6801,17.3605,17z', place)).toBe(true)
  expect(pointsAt('https://www.google.com/maps/@40.0,-3.7,17z', place)).toBe(false)
})
