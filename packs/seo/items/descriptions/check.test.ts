import { afterAll, expect, test } from 'bun:test'
import { Item, type LoadedItem, runCheck } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'

const item = Item.parse(Bun.YAML.parse(await Bun.file(`${import.meta.dir}/item.yml`).text())) as LoadedItem
const page = (title: string, description: string) => html(`<title>${title}</title><meta name="description" content="${description}">`)
const vans = 'Vans from 6 to 20 m³ for a move or a delivery, picked up at the airport or in the city centre, by the hour.'
const cars = 'Small cars, estates and SUVs for a weekend away, with free cancellation up to a day before the pick-up.'
const home = 'Acme hires cars and vans in Bratislava and Košice: airport pick-up, free cancellation, no deposit for members.'

const good = site({ '/': page('Acme rentals', home), '/vans': page('Vans · Acme', vans), '/cars': page('Cars · Acme', cars) })
const asTitle = site({ '/': page('Acme rentals', home), '/cars': page(cars, cars) })
const perLocale = site({ '/': page('Acme rentals', home), '/en/vans': page('Vans · Acme', vans), '/de/vans': page('Transporter · Acme', vans) })
const lorem = site({
  '/': page('Acme rentals', home),
  '/vans': page('Vans · Acme', 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.'),
})
afterAll(() => [good, asTitle, perLocale, lorem].forEach(s => s.server.stop(true)))

const check = (s: ReturnType<typeof site>) => runCheck({ ...s.ctx(), item })

test('a description of its own on every page passes', async () => {
  expect((await check(good)).state).toBe('pass')
})

test('junk: the title copied into the description fails', async () => {
  const outcome = await check(asTitle)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/cars: meta[name="description"] @content "Small cars')
  expect(outcome.evidence).toContain('is a copy of head > title')
})

test("junk: one locale's description copied to the other's page fails", async () => {
  expect((await check(perLocale)).evidence).toContain('on both /en/vans and /de/vans')
})

test('junk: placeholder text fails', async () => {
  expect((await check(lorem)).evidence).toContain('/vans: meta[name="description"] @content matches')
})
