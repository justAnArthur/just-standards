import { afterAll, expect, test } from 'bun:test'
import { setEnv } from 'just-standards/sdk/testing/repo'
import { html, site } from 'just-standards/sdk/testing/web'
import sitemap from './check.ts'

// a page that fails is asked for again after this long
afterAll(setEnv({ STANDARDS_RETRY_MS: '10' }))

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
  '/fleet#van',
  '/contact',
  '/contact',
])
// a site that spells its pages its own way: an uppercase path, a paginated list, slashes on some paths and not others
const styled = site({ ...routes, '/Team': html('<title>Team</title>'), '/blog': html('<title>Blog</title>'), '/about/': html('<title>About</title>') }, [
  '/',
  '/fleet',
  '/fleet/van',
  '/Team',
  '/blog',
  '/blog?page=2',
  '/about/',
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
  for (const s of [clean, onlyHome, messy, styled, broken]) s.server.stop(true)
  none.stop(true)
})

test("a sitemap that answers a server error is couldn't measure, not a missing one", async () => {
  const down = Bun.serve({
    port: 0,
    fetch: request =>
      new URL(request.url).pathname === '/'
        ? new Response('<html><title>Acme</title></html>', { headers: { 'content-type': 'text/html' } })
        : new Response('down', { status: new URL(request.url).pathname === '/sitemap.xml' ? 503 : 404 }),
  })
  try {
    const ctx = clean.ctx()
    expect(await sitemap({ ...ctx, asset: { ...ctx.asset, url: `http://localhost:${down.port}/` } })).toMatchObject({ state: 'error', reason: 'unavailable' })
  } finally {
    down.stop(true)
  }
})

test('every linked page listed, live, spelled one way: passes', async () => {
  const outcome = await sitemap(clean.ctx())
  expect(outcome).toEqual({
    state: 'pass',
    evidence:
      "the sitemap: 4 URLs, 4 sampled; 0 pages found by links, all listed; every sampled URL answers 200 on the site's host, each page once, under one spelling",
  })
})

test('junk: a sitemap that lists only the home page fails, naming the pages the links reach', async () => {
  const outcome = await sitemap(onlyHome.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("2 pages linked from the site aren't in it: /fleet, /fleet/van")
  expect(outcome.evidence).not.toContain('/login')
})

test('junk: listing a page twice, or under two spellings, or with a fragment, fails', async () => {
  const outcome = await sitemap(messy.ctx())
  expect(outcome.state).toBe('fail')
  for (const part of [
    '1 with a #fragment, which search engines drop: /fleet#van',
    '1 listed more than once: /contact',
    'pages listed under several spellings: /fleet and /Fleet and /fleet#van',
  ])
    expect(outcome.evidence).toContain(part)
})

test("case, a query and the trailing slash are the site's to choose: one spelling per page passes", async () => {
  const outcome = await sitemap(styled.ctx())
  expect(outcome.state).toBe('pass')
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
