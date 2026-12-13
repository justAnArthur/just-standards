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
// "My account" redirects to a sign-in page on the identity provider's host, which has no title: not a page of the site
const signIn = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: () => new Response(html('', '<form>Sign in</form>'), { headers: { 'content-type': 'text/html' } }),
})
const account = site(
  {
    '/': html('<title>Acme Rentals Ltd: car and van hire</title>', '<a href="/vans">Vans</a><a href="/account">My account</a>'),
    '/vans': page('Vans for every move · Acme'),
    '/account': () => Response.redirect(`http://127.0.0.1:${signIn.port}/login`, 302),
  },
  ['/', '/vans'],
)
afterAll(() => [good, legit, siteName, template, placeholder, account].forEach(s => s.server.stop(true)))
afterAll(() => signIn.stop(true))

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

test("a link that lands on another host (a sign-in page) isn't the site's page: its title isn't judged", async () => {
  const outcome = await check(account)
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).not.toContain('/account')
})

// pages a script draws: the HTML as served is a shell with no title, which JavaScript sets (Google renders it)
const shell = (title: string) => html('<script src="/app.js"></script>', `<div id="root"></div><script>document.title = ${JSON.stringify(title)}</script>`)
const drawn = site({ '/': page('Acme Rentals Ltd: car and van hire'), '/vans': page('Vans for every move · Acme'), '/menu': shell('Menu · Acme') })
const app = site({ '/': shell('Acme'), '/menu': shell('Menu · Acme') })
afterAll(() => [drawn, app].forEach(s => s.server.stop(true)))

test("a shell page whose title JavaScript sets isn't failed: the HTML as served can't tell, so a person looks", async () => {
  const outcome = await check(drawn)
  expect(outcome.state).toBe('manual')
  expect(outcome.evidence).toContain('every page read as served has a title')
  expect(outcome.evidence).toContain('/menu')
})

test("a site of shells can't be measured from the HTML as served: an error, never a pass", async () => {
  const outcome = await check(app)
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain('JavaScript')
})

// HTML lets a page leave out <head>: its <title> then sits right in <html>, as on hand-written blogs
const headless = site({
  '/': '<!DOCTYPE html><html lang=en><meta charset=utf-8><title>Acme Rentals Ltd: car and van hire</title><p>Car and van hire in Bratislava.</p>',
  '/vans': '<!DOCTYPE html><html lang=en><meta charset=utf-8><title>Vans for every move · Acme</title><head></head><p>Cargo vans.</p>',
})
afterAll(() => headless.server.stop(true))

test('a title in a page that leaves out <head> is its title', async () => {
  expect((await check(headless)).state).toBe('pass')
})

// a shell is set aside only when what it serves can't be judged: no title, or one template title on every shell
const titled = (title: string, body = '<div id="root"></div>') => html(`<title>${title}</title><script src="/analytics.js"></script>`, body)
const scaffold = site({ '/': page('Acme Rentals Ltd: car and van hire'), '/vans': page('Vans for every move · Acme'), '/app': titled('React App') })
const short = site({ '/': page('Acme Rentals Ltd: car and van hire'), '/thanks': titled('Thank you for booking · Acme', '<h1>Thank you</h1>') })
const templated = site({
  '/': titled('mojadm.sk - drogéria'),
  '/a': titled('mojadm.sk - drogéria'),
  '/b': titled('mojadm.sk - drogéria'),
})
afterAll(() => [scaffold, short, templated].forEach(s => s.server.stop(true)))

test("junk: a shell serving the scaffold's placeholder title fails: the title is read before the page is set aside", async () => {
  const outcome = await check(scaffold)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/app: the placeholder title "React App"')
})

test('a short page with a title of its own and an analytics script is judged by its title', async () => {
  expect(await check(short)).toMatchObject({ state: 'pass', evidence: expect.stringContaining('every page has a title that names it') })
})

test('shells all serving one template title are set aside: the script sets each page its own', async () => {
  const outcome = await check(templated)
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain('JavaScript')
})

test('the evidence of a check run says which crawled pages left the site', async () => {
  const { runCheck } = await import('just-standards/sdk')
  const outcome = await runCheck({ ...account.ctx(), item: { check: { kind: 'script', file: 'check.ts' }, dir: import.meta.dir } as never })
  expect(outcome.evidence).toContain('1 crawled page left out: it redirects to another host (/account → 127.0.0.1)')
})
