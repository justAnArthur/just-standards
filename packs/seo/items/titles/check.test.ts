import { afterAll, expect, test } from 'bun:test'
import { Item, type LoadedItem, runCheck } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'

const item = Item.parse(Bun.YAML.parse(await Bun.file(`${import.meta.dir}/item.yml`).text())) as LoadedItem
const page = (title: string, extra = '') => html(`<title>${title}</title><meta property="og:site_name" content="Acme Rentals Ltd">${extra}`, '<h1>x</h1>')

const good = site({
  '/': page('Acme Rentals Ltd: car and van hire'),
  '/vans': page('Vans for every move · Acme', '<svg><title>x</title></svg>'),
  '/cars': page('Cars for the weekend · Acme'),
})
const siteName = site({ '/': page('Acme Rentals Ltd'), '/vans': page('Vans for every move · Acme') })
const shared = site({
  '/': page('Acme Rentals Ltd: car and van hire'),
  '/vans': page('Vans for every move · Acme'),
  '/cars': page('Vans for every move · Acme'),
})
const placeholder = site({ '/': page('Acme Rentals Ltd: car and van hire'), '/new': page('Untitled'), '/blank': page('   ') })
afterAll(() => [good, siteName, shared, placeholder].forEach(s => s.server.stop(true)))

const check = (s: ReturnType<typeof site>) => runCheck({ ...s.ctx(), item })

test('a title of its own on every page passes; an inline SVG title is not the page title', async () => {
  expect((await check(good)).state).toBe('pass')
})

test('junk: the site name alone as the title fails', async () => {
  const outcome = await check(siteName)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/: head > title "Acme Rentals Ltd" is a copy of meta[property="og:site_name"] @content')
})

test('junk: one template title on two pages fails', async () => {
  expect((await check(shared)).evidence).toContain('head > title "Vans for every move · Acme" on both /vans and /cars')
})

test('junk: a placeholder or blank title fails', async () => {
  const outcome = await check(placeholder)
  expect(outcome.evidence).toContain('/new: head > title matches')
  expect(outcome.evidence).toContain('/blank: head > title is missing')
})
