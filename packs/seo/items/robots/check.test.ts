import { afterAll, describe, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import { allowed, parseRobots, rulesFor } from '../../robots.ts'
import robots from './check.ts'

/** A site whose robots.txt is `text` (with `{origin}` filled in); /sitemap.xml lists /, /fleet and /fleet/van. */
function serve(text: string, sitemap: (origin: string) => Response = origin => xml(urlset(origin, ['/', '/fleet', '/fleet/van']))) {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url)
      if (pathname === '/robots.txt') return new Response(text.replaceAll('{origin}', origin))
      if (pathname === '/sitemap.xml') return sitemap(origin)
      if (['/', '/fleet', '/fleet/van'].includes(pathname))
        return new Response('<!doctype html><title>Acme</title>', { headers: { 'content-type': 'text/html' } })
      return new Response('nope', { status: 404 })
    },
  })
  const ctx = { asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` } } as Context
  return { server, ctx }
}
const xml = (body: string) => new Response(body, { headers: { 'content-type': 'application/xml' } })
const urlset = (origin: string, paths: string[]) =>
  `<?xml version="1.0"?><urlset>${paths.map(path => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>`

const sites = {
  good: serve('User-agent: *\nDisallow: /admin\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /private\n\nSitemap: {origin}/sitemap.xml'),
  missingSitemap: serve('User-agent: *\nAllow: /\nSitemap: http://localhost:1/none.xml'),
  laterGroup: serve('User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nDisallow: /\n\nSitemap: {origin}/sitemap.xml'),
  blocksListed: serve('User-agent: *\nDisallow: /fleet\n\nSitemap: {origin}/sitemap.xml'),
  htmlSitemap: serve(
    'User-agent: *\nAllow: /\nSitemap: {origin}/sitemap.xml',
    () => new Response('<!doctype html><html><body>Home</body></html>', { headers: { 'content-type': 'text/html' } }),
  ),
  noSitemapLine: serve('User-agent: *\nAllow: /'),
  gzip: serve(
    'User-agent: *\nAllow: /\nSitemap: {origin}/sitemap.xml',
    origin => new Response(Bun.gzipSync(urlset(origin, ['/', '/fleet'])), { headers: { 'content-type': 'application/gzip' } }),
  ),
  plainText: serve(
    'User-agent: *\nAllow: /\nSitemap: {origin}/sitemap.xml',
    origin => new Response(`${origin}/\n${origin}/fleet\n${origin}/fleet/van\n`, { headers: { 'content-type': 'text/plain' } }),
  ),
  gzipBlocksListed: serve(
    'User-agent: *\nDisallow: /fleet\nSitemap: {origin}/sitemap.xml',
    origin => new Response(Bun.gzipSync(`${origin}/\n${origin}/fleet\n`), { headers: { 'content-type': 'application/gzip' } }),
  ),
  prose: serve('User-agent: *\nAllow: /\nSitemap: {origin}/sitemap.xml', () => new Response('coming soon', { headers: { 'content-type': 'text/plain' } })),
}
const spa = Bun.serve({
  port: 0,
  fetch: () => new Response('<!doctype html><html><body>Sitemap: https://acme.example/sitemap.xml</body></html>', { headers: { 'content-type': 'text/html' } }),
})
afterAll(() => {
  for (const site of Object.values(sites)) site.server.stop(true)
  spa.stop(true)
})

describe('parseRobots', () => {
  test('groups consecutive user agents, takes the named group over *, the longest rule, Allow on a tie', () => {
    const parsed = parseRobots('User-agent: a\nUser-agent: B\nDisallow: /x\nAllow: /x/open\n# c\nUser-agent: *\nDisallow: /*.pdf$\nDisallow: /p\nAllow: /p')
    expect(parsed.groups.map(group => group.agents)).toEqual([['a', 'b'], ['*']])
    const b = rulesFor(parsed, 'B')
    expect([allowed(b, '/x/y'), allowed(b, '/x/open/1'), allowed(b, '/terms.pdf')]).toEqual([false, true, true])
    const other = rulesFor(parsed, 'googlebot')
    expect([allowed(other, '/terms.pdf'), allowed(other, '/terms.pdf?x'), allowed(other, '/p')]).toEqual([false, true, true])
  })
})

test('crawlers allowed, a sitemap that answers, nothing listed is disallowed: passes', async () => {
  const outcome = await robots(sites.good.ctx)
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('list 3 URLs, none disallowed')
})

test('junk: a Sitemap line pointing at a URL that answers nothing fails', async () => {
  const outcome = await robots(sites.missingSitemap.ctx)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('the sitemap http://localhost:1/none.xml answered nothing')
})

test('junk: Disallow: / in a later group, for Googlebot, fails', async () => {
  const outcome = await robots(sites.laterGroup.ctx)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('googlebot may not crawl / (Disallow: /)')
})

test('junk: a sitemap listing pages robots.txt disallows fails', async () => {
  const outcome = await robots(sites.blocksListed.ctx)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('2 sitemap URLs are disallowed for every crawler (User-agent: *): /fleet, /fleet/van')
})

test('junk: robots.txt or the sitemap served by a catch-all HTML route fails', async () => {
  const page = await robots({ asset: { id: 'site', kind: 'website', url: `http://localhost:${spa.port}` } } as Context)
  expect(page).toMatchObject({ state: 'fail', evidence: expect.stringContaining('is an HTML page') })
  const sitemap = await robots(sites.htmlSitemap.ctx)
  expect(sitemap).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/sitemap.xml is an HTML page: no <urlset> or <sitemapindex>') })
})

test('no Sitemap line fails', async () => {
  expect(await robots(sites.noSitemapLine.ctx)).toMatchObject({ state: 'fail', evidence: expect.stringContaining('no Sitemap: line') })
})

test('a gzipped sitemap (sitemap.xml.gz) and a text sitemap of one URL per line pass', async () => {
  expect(await robots(sites.gzip.ctx)).toMatchObject({ state: 'pass', evidence: expect.stringContaining('list 2 URLs, none disallowed') })
  expect(await robots(sites.plainText.ctx)).toMatchObject({ state: 'pass', evidence: expect.stringContaining('list 3 URLs, none disallowed') })
})

test('junk: a gzipped text sitemap still has its disallowed URLs found; a text file of prose is no sitemap', async () => {
  expect((await robots(sites.gzipBlocksListed.ctx)).evidence).toContain('1 sitemap URLs are disallowed')
  expect((await robots(sites.prose.ctx)).evidence).toContain('is not a sitemap: no <urlset>, nor one URL per line')
})
