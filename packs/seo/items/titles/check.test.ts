import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import titles from './check.ts'

const page = (title: string, extra = '') => html(`<title>${title}</title><meta property="og:site_name" content="Acme Rentals Ltd">${extra}`, '<h1>x</h1>')

const good = site({
  '/': page('Acme Rentals Ltd: car and van hire'),
  '/vans': page('Vans for every move · Acme', '<svg><title>x</title></svg>'),
  '/cars': page('Cars for the weekend · Acme'),
})
// what real sites carry: the brand alone on the home page, short and long titles, two pages sharing one
const legit = site({
  '/': page('Acme Rentals Ltd'),
  '/legal': page('Legal'),
  '/vans': page('Vans for every move, from city vans to seven-seaters and cargo vans for moving house · Acme'),
  '/cars': page('Cars for the weekend · Acme'),
  '/cars/': page('Cars for the weekend · Acme'),
})
const siteName = site({ '/': page('Acme Rentals Ltd: car and van hire'), '/vans': page('Acme Rentals Ltd') })
const template = site({
  '/': page('Acme Rentals Ltd: car and van hire'),
  '/vans': page('Acme Rentals Ltd: car and van hire'),
  '/cars': page('Acme Rentals Ltd: car and van hire'),
})
const placeholder = site({ '/': page('Acme Rentals Ltd: car and van hire'), '/new': page('Untitled'), '/blank': page('   '), '/none': html('', '<h1>x</h1>') })
afterAll(() => [good, legit, siteName, template, placeholder].forEach(s => s.server.stop(true)))

const check = (s: ReturnType<typeof site>) => titles(s.ctx())

test('a title of its own on every page passes; an inline SVG title is not the page title', async () => {
  expect((await check(good)).state).toBe('pass')
})

test('the brand alone on the home page, a short or long title, a page under two URLs pass; lengths and repeats are reported', async () => {
  const outcome = await check(legit)
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('to improve: /legal: 5 characters ("Legal")')
  expect(outcome.evidence).toContain('"cars for the weekend · acme" on /cars and /cars/')
})

test("junk: the site name alone as an inner page's title fails", async () => {
  const outcome = await check(siteName)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/vans: the title "Acme Rentals Ltd" is the site name alone')
})

test('junk: one template title on most pages fails', async () => {
  expect((await check(template)).evidence).toContain('one title "acme rentals ltd: car and van hire" on 3 of 3 pages')
})

test('junk: a placeholder, a blank or no title fails', async () => {
  const outcome = await check(placeholder)
  expect(outcome.evidence).toContain('/new: the placeholder title "Untitled"')
  expect(outcome.evidence).toContain('/blank: a blank <title>')
  expect(outcome.evidence).toContain('/none: no <title>')
})
