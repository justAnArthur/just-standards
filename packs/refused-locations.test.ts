// A location is known when no page tried for it was refused. Only a known location can be at fault or fine: a page found
// in place of a refused one is neither blamed for it nor stands in for it.
import { afterAll, describe, expect, test } from 'bun:test'
import { type Context, Item, type LoadedItem, type Outcome } from 'just-standards/sdk'
import { fakeJudge } from 'just-standards/sdk/testing/judge'
import { html, ld, site } from 'just-standards/sdk/testing/places'
import facts from './content/items/facts/check.ts'
import hreflang from './i18n/items/hreflang/check.ts'
import hoursCurrent from './local-business/items/hours-current/check.ts'
import locationPages from './local-business/items/location-pages/check.ts'
import locationsSchema from './local-business/items/locations-schema/check.ts'
import mapLink from './local-business/items/map-link/check.ts'
import sitemap from './seo/items/sitemap/check.ts'

const servers: { stop(force: boolean): void }[] = []
let judge: Awaited<ReturnType<typeof fakeJudge>> | undefined
afterAll(async () => {
  for (const server of servers) server.stop(true)
  await judge?.done()
})

const no = () => new Response('no', { status: 403 })
const serve = (routes: Parameters<typeof site>[0], sitemapList?: string[]) => {
  const fixture = site(routes, sitemapList)
  servers.push(fixture.server)
  return fixture
}
/** The context with `item`'s own item.yml, for a check that asks the judge. */
const withItem = async (ctx: Context, item: string) => ({
  ...ctx,
  item: { ...Item.parse(Bun.YAML.parse(await Bun.file(`${import.meta.dir}/${item}/item.yml`).text())), dir: `${import.meta.dir}/${item}` } as LoadedItem,
})
const stateOf = ({ state, reason }: Outcome) => (reason === 'refused' ? `${state} ${reason}` : state)
const judged = async () => (judge ??= await fakeJudge({ state: 'pass', evidence: 'stated', quote: 'Hamburg' }))

const STREET = 'Hafenstraße 1'
const MAP = '<a href="https://www.google.com/maps/search/?api=1&query=53.54,9.96">Karte</a>'
const HOURS = '<p>Monday – Friday 08:00 – 18:00</p>'
const STALE = '<p>Cez Vianoce 24.–26. 12. 2025 zatvorené</p>'

interface Row {
  /** the location's own URL, which its JSON-LD declares */
  own: 'open' | 'refused'
  /** another page of the site whose slug names the town */
  other: boolean
  /** whether what the item looks for is wrong on every page it could look at */
  fault: boolean
  /** whether the JSON-LD gives the location an address: without one it is no location the survey knows */
  address: boolean
}

interface Page {
  map?: boolean
  hours?: boolean
  street?: boolean
  stale?: boolean
}
const body = ({ map = true, hours = true, street = true, stale = false }: Page) =>
  `<h1>Acme Hamburg</h1><p>Tel.: <a href="tel:+4940123456">+49 40 123456</a></p>${street ? `<p>${STREET}, 20095 Hamburg</p>` : ''}${hours ? HOURS : ''}${map ? MAP : ''}${stale ? STALE : ''}`

/** A rental in Hamburg: its JSON-LD on the home page, its own page at /standorte/hh, a contact page, and maybe another page. */
function hamburg(row: Row, page: Page, telephone = true) {
  const node = (origin: string) => ({
    '@type': 'AutoRental',
    name: 'Acme Hamburg',
    url: `${origin}/standorte/hh`,
    ...(telephone ? { telephone: '+49 40 123456' } : {}),
    geo: { '@type': 'GeoCoordinates', latitude: 53.54, longitude: 9.96 },
    openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday'], opens: '08:00', closes: '18:00' }],
    ...(row.address
      ? { address: { '@type': 'PostalAddress', streetAddress: STREET, postalCode: '20095', addressLocality: 'Hamburg', addressCountry: 'DE' } }
      : {}),
  })
  const links = `<a href="/kontakt">Kontakt</a><a href="/standorte/hh">Standort</a>${row.other ? '<a href="/autovermietung-hamburg">Mieten</a>' : ''}`
  return serve({
    '/': origin => html(ld(node(origin)), `<h1>Acme Hamburg</h1><p>+49 40 123456</p>${page.street === false ? '' : `<p>${STREET}, 20095 Hamburg</p>`}${links}`),
    '/kontakt': html('', body({ ...page, stale: false })),
    '/standorte/hh': row.own === 'refused' ? no : html('', body(page)),
    ...(row.other ? { '/autovermietung-hamburg': html('', body(page)) } : {}),
  })
}

//    own        other   fault   address  map-link         location-pages
const ROWS: [Row['own'], boolean, boolean, boolean, string, string][] = [
  ['open', false, false, true, 'pass', 'pass'],
  ['open', false, true, true, 'fail', 'fail'],
  ['open', true, false, true, 'pass', 'pass'],
  ['open', true, true, true, 'fail', 'fail'],
  ['refused', false, false, true, 'error refused', 'error refused'],
  ['refused', false, true, true, 'error refused', 'error refused'],
  ['refused', true, false, true, 'error refused', 'error refused'],
  ['refused', true, true, true, 'error refused', 'error refused'],
  // no address in the JSON-LD: no location is known by name, so location-pages has none, and map-link looks at /kontakt
  ['open', false, false, false, 'pass', 'fail'],
  ['open', false, true, false, 'fail', 'fail'],
  ['open', true, false, false, 'pass', 'fail'],
  ['open', true, true, false, 'fail', 'fail'],
  ['refused', false, false, false, 'error refused', 'error refused'],
  ['refused', false, true, false, 'error refused', 'error refused'],
  ['refused', true, false, false, 'error refused', 'error refused'],
  ['refused', true, true, false, 'error refused', 'error refused'],
]
const rows = ROWS.map(([own, other, fault, address, map, pages]) => ({ own, other, fault, address, map, pages }))
const TITLE = 'own page $own, other page $other, fault $fault, address $address'

describe('map-link and location-pages', () => {
  test.each(rows)(`${TITLE}: map-link $map, location-pages $pages`, async row => {
    const fixture = hamburg(row, { map: !row.fault, hours: !row.fault })
    expect([stateOf(await mapLink(fixture.ctx())), stateOf(await locationPages(fixture.ctx()))]).toEqual([row.map, row.pages])
  })
})

/** locations-schema's fault is a node without a telephone; a node without an address is at fault too, when it is known. */
describe('locations-schema', () => {
  test.each(rows)(TITLE, async row => {
    const expected = row.own === 'refused' ? 'error refused' : row.fault || !row.address ? 'fail' : 'pass'
    expect(stateOf(await locationsSchema(hamburg(row, {}, !row.fault).ctx()))).toBe(expected)
  })
})

// facts and hours-current judge the locations that have an address
const addressed = rows.filter(row => row.address)

/** facts' fault is the JSON-LD address written on no page. */
describe('facts', () => {
  test.each(addressed)(TITLE, async row => {
    await judged()
    const expected = row.own === 'refused' ? 'error refused' : row.fault ? 'fail' : 'pass'
    const fixture = hamburg(row, { street: !row.fault })
    expect(stateOf(await facts(await withItem(fixture.ctx('/', { cost: 'model' }), 'content/items/facts')))).toBe(expected)
  })
})

/** hours-current's fault is a dated notice that has ended, on the location's pages. */
describe('hours-current', () => {
  test.each(addressed)(TITLE, async row => {
    await judged()
    const expected = row.own === 'refused' ? 'error refused' : row.fault ? 'fail' : 'pass'
    const fixture = hamburg(row, { stale: row.fault })
    expect(stateOf(await hoursCurrent(await withItem(fixture.ctx('/', { cost: 'model' }), 'local-business/items/hours-current')))).toBe(expected)
  })
})

const nodeOf = (origin: string, town: string, path: string, address = true) =>
  ({
    '@type': 'AutoRental',
    name: `Acme ${town}`,
    url: `${origin}${path}`,
    ...(address ? { address: { '@type': 'PostalAddress', streetAddress: `${town}er Weg 1`, postalCode: '20095', addressLocality: town } } : {}),
  }) as const

test('a known location at fault is not met beside an unknown one, and only it is named', async () => {
  const fixture = serve({
    '/': origin => html(ld([nodeOf(origin, 'Hamburg', '/standorte/hamburg'), nodeOf(origin, 'Bremen', '/standorte/bremen')]), ''),
    '/standorte/hamburg': no,
    // no map and no opening hours
    '/standorte/bremen': html('', '<p>Bremener Weg 1</p>'),
  })
  for (const check of [mapLink, locationPages]) {
    const outcome = await check(fixture.ctx())
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('Bremen')
    expect(outcome.evidence).not.toContain('Hamburg')
  }
})

// the refused page may state anything about the location
test('a refused page that names the town of a location whose own page answered is not met', async () => {
  const fixture = serve({
    '/': origin => html(ld(nodeOf(origin, 'Hamburg', '/standorte/hh')), '<a href="/standorte/hh">Standort</a><a href="/filiale-hamburg">Filiale</a>'),
    '/standorte/hh': html('', `<p>Hamburger Weg 1</p>${HOURS}<a href="https://www.google.com/maps/search/?api=1&query=Hamburger+Weg+1">Karte</a>`),
    '/filiale-hamburg': no,
  })
  for (const check of [mapLink, locationPages]) expect(stateOf(await check(fixture.ctx()))).toBe('error refused')
})

const goodPage = (town: string) => html('', `<p>${town}er Weg 1</p>${HOURS}<a href="https://www.google.com/maps/search/?api=1&query=${town}er+Weg+1">Karte</a>`)
const fullNode = (origin: string, town: string, path: string) => ({
  ...nodeOf(origin, town, path),
  address: { '@type': 'PostalAddress', streetAddress: `${town}er Weg 1`, postalCode: '20095', addressLocality: town, addressCountry: 'DE' },
  telephone: '+49 40 123456',
  geo: { '@type': 'GeoCoordinates', latitude: 53.54, longitude: 9.96 },
  openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday'], opens: '08:00', closes: '18:00' }],
})

test('facts: a fact stated on no page read is not met beside a refused page', async () => {
  await judged()
  const fixture = serve({
    '/': origin =>
      html(
        ld([nodeOf(origin, 'Hamburg', '/standorte/hh'), { '@type': 'Organization', name: 'Zebra Holding GmbH', telephone: '+49 30 999999' }]),
        '<p>Hamburger Weg 1</p><a href="/standorte/hh">Standort</a><a href="/filiale-hamburg">Filiale</a>',
      ),
    '/standorte/hh': goodPage('Hamburg'),
    '/filiale-hamburg': no,
  })
  const outcome = await facts(await withItem(fixture.ctx('/', { cost: 'model' }), 'content/items/facts'))
  expect(stateOf(outcome)).toBe('error refused')
  expect(outcome.evidence).toContain('/filiale-hamburg')
})

test('a refused contact page may hold a location the survey never learnt of', async () => {
  const fixture = serve({
    '/': origin => html(ld(fullNode(origin, 'Bremen', '/standorte/bremen')), '<p>Bremener Weg 1</p><a href="/kontakt">Kontakt</a>'),
    '/standorte/bremen': goodPage('Bremen'),
    '/kontakt': no,
  })
  for (const check of [mapLink, locationPages, locationsSchema]) expect(stateOf(await check(fixture.ctx()))).toBe('error refused')
})

test("a refused page that names a location's town may be another branch's", async () => {
  const fixture = serve({
    '/': origin =>
      html(
        ld(fullNode(origin, 'Hamburg', '/standorte/hamburg')),
        '<p>Hamburger Weg 1</p><a href="/standorte/hamburg">Hamburg</a><a href="/standorte/hamburg-altona">Altona</a>',
      ),
    '/standorte/hamburg': goodPage('Hamburg'),
    '/standorte/hamburg-altona': no,
  })
  for (const check of [mapLink, locationPages, locationsSchema]) expect(stateOf(await check(fixture.ctx()))).toBe('error refused')
})

test('M1: a home JSON-LD without an address, the page with the map refused: /kontakt is not blamed', async () => {
  const fixture = serve({
    '/': origin => html(ld(nodeOf(origin, 'Hamburg', '/', false)), '<a href="/kontakt">Kontakt</a><a href="/standorte/hamburg">Hamburg</a>'),
    '/kontakt': html('', 'Kontakt'),
    '/standorte/hamburg': no,
  })
  expect(stateOf(await mapLink(fixture.ctx()))).toBe('error refused')
})

test('M2: a refused location page no location was matched to is not "every location page"', async () => {
  const fixture = serve({
    '/': origin => html(ld(nodeOf(origin, 'Bremen', '/standorte/bremen')), '<a href="/standorte/hamburg">Hamburg</a>'),
    '/standorte/bremen': html('', `<p>Bremener Weg 1</p>${HOURS}<a href="https://www.google.com/maps/search/?api=1&query=Bremener+Weg+1">Karte</a>`),
    '/standorte/hamburg': no,
  })
  for (const check of [mapLink, locationPages]) expect(stateOf(await check(fixture.ctx()))).toBe('error refused')
})

/** A site with one linked page and `routes`; sitemap() reads the pages the crawl finds. */
function served(routes: (origin: string, path: string) => Response | undefined) {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url)
      return routes(origin, pathname) ?? new Response('nope', { status: 404 })
    },
  })
  servers.push(server)
  return { id: 'site', kind: 'website' as const, url: `http://localhost:${server.port}` }
}
const answer = (body: string, type = 'text/html') => new Response(body, { headers: { 'content-type': type } })
const urlset = (...locs: string[]) => answer(`<urlset>${locs.map(loc => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`, 'application/xml')

test('M3: with robots.txt refused, no sitemap found is not "robots.txt names none"', async () => {
  const asset = served((_, path) => (path === '/robots.txt' ? no() : path === '/' ? answer(html('', 'Hi')) : undefined))
  const outcome = await sitemap({ ...serve({}).ctx(), asset })
  expect(stateOf(outcome)).toBe('error refused')
  expect(outcome.evidence).not.toContain('names none')
})

test('M3: with robots.txt refused, a dead URL in a guessed sitemap is not a fault of the site', async () => {
  const asset = served((origin, path) =>
    path === '/robots.txt' ? no() : path === '/sitemap.xml' ? urlset(`${origin}/`, `${origin}/dead`) : path === '/' ? answer(html('', 'Hi')) : undefined,
  )
  expect(stateOf(await sitemap({ ...serve({}).ctx(), asset }))).toBe('error refused')
})

test('hreflang: a way back that may be in the refused sitemap is not "doesn\'t link back"', async () => {
  const asset = served((origin, path) => {
    if (path === '/robots.txt') return answer(`Sitemap: ${origin}/sitemap.xml`, 'text/plain')
    if (path === '/sitemap.xml') return no()
    const alternates = `<link rel="alternate" hreflang="sk" href="${origin}/"><link rel="alternate" hreflang="en" href="${origin}/en">`
    if (path === '/') return answer(html(alternates, '<a href="/en" hreflang="en">English</a>', 'sk'))
    // its way back is in the sitemap alone
    if (path === '/en') return answer(html('', '<a href="/" hreflang="sk">Slovensky</a>', 'en'))
  })
  const outcome = await hreflang({ ...serve({}).ctx(), asset })
  expect(outcome.evidence).toContain('the sitemap was refused')
  expect(stateOf(outcome)).toBe('error refused')
})
