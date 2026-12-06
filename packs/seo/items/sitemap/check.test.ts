import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import sitemap from './check.ts'

const links = (...hrefs: string[]) => hrefs.map(href => `<a href="${href}">${href}</a>`).join('')
const routes = {
  '/': html('<title>Acme</title>', links('/fleet', '/fleet/van', '/login')),
  '/fleet': html('<title>Fleet</title>', links('/', '/fleet/van')),
  '/fleet/van': html('<title>Van</title>', links('/fleet')),
  // kept out of the index: needn't be listed
  '/login': html('<title>Log in</title><meta name="robots" content="noindex">'),
  '/terms.pdf': () => new Response('%PDF-1.4', { headers: { 'content-type': 'application/pdf' } }),
}

const clean = site(routes, ['/', '/fleet', '/fleet/van', '/terms.pdf'])
const onlyHome = site(routes, ['/'])
const messy = site({ ...routes, '/Fleet': routes['/fleet'], '/about/': html(''), '/about/team/': html(''), '/contact': html('') }, [
  '/',
  '/fleet',
  '/fleet/van',
  '/Fleet',
  '/about/',
  '/about/team/',
  '/fleet?q=van',
  '/contact',
  '/contact',
])
const broken = site({ ...routes, '/moved': () => Response.redirect('/fleet', 301) }, [
  '/',
  '/fleet',
  '/fleet/van',
  '/gone',
  '/moved',
  'https://staging.example.com/x',
])
const none = Bun.serve({
  port: 0,
  fetch: request =>
    new URL(request.url).pathname === '/' ? new Response('<html></html>', { headers: { 'content-type': 'text/html' } }) : new Response('nope', { status: 404 }),
})
afterAll(() => {
  for (const s of [clean, onlyHome, messy, broken]) s.server.stop(true)
  none.stop(true)
})

test('every linked page listed, live, spelled one way: passes', async () => {
  const outcome = await sitemap(clean.ctx())
  expect(outcome).toEqual({
    state: 'pass',
    evidence: 'the sitemap: 4 URLs, 4 sampled; 0 pages found by links, all listed; every sampled URL answers 200, spelled one way, each page once',
  })
})

test('junk: a sitemap that lists only the home page fails, naming the pages the links reach', async () => {
  const outcome = await sitemap(onlyHome.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("2 pages linked from the site aren't in it: /fleet, /fleet/van")
  expect(outcome.evidence).not.toContain('/login')
})

test('junk: listing every spelling of a page fails: uppercase, query strings, mixed slashes, duplicates', async () => {
  const outcome = await sitemap(messy.ctx())
  expect(outcome.state).toBe('fail')
  for (const part of [
    '1 with uppercase letters: /Fleet',
    '1 with a query string or fragment: /fleet?q=van',
    'two trailing-slash styles: 2 end in / against 6 (/about/, /about/team/)',
    '1 listed more than once: /contact',
    'pages listed under several spellings: /fleet and /Fleet and /fleet?q=van',
  ])
    expect(outcome.evidence).toContain(part)
})

test('junk: URLs that 404, redirect or sit on a staging host fail', async () => {
  const outcome = await sitemap(broken.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('1 of 6 URLs on another host (e.g. https://staging.example.com/x)')
  expect(outcome.evidence).toContain("2 of 5 sampled URLs don't answer 200")
  expect(outcome.evidence).toContain('/gone → 404')
  expect(outcome.evidence).toContain('/moved → 301')
})

test('no sitemap fails; a site that does not answer is an error', async () => {
  const url = `http://localhost:${none.port}`
  expect(await sitemap({ ...clean.ctx(), asset: { id: 'site', kind: 'website', url } })).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('no sitemap'),
  })
  expect((await sitemap({ ...clean.ctx(), asset: { id: 'site', kind: 'website', url: 'http://localhost:1' } })).state).toBe('error')
})
