import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import internalLinks, { MISSING } from './check.ts'

const links = (...hrefs: string[]) => hrefs.map(href => `<a href="${href}">x</a>`).join('')
const redirect = (to: string) => () => new Response(null, { status: 301, headers: { location: to } })

const ok = site(
  {
    '/': html('', links('/a', '/a#top', '/old', 'mailto:a@b.c', 'tel:+421', '#x', 'https://elsewhere.test/404', '/no-head')),
    '/a': html('', links('/')),
    '/old': redirect('/a'),
    // HEAD isn't implemented; GET answers
    '/no-head': (_, request) =>
      request.method === 'HEAD' ? new Response(null, { status: 405 }) : new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
  },
  ['/', '/a'],
)
const broken = site(
  {
    '/': html('', links('/a', '/missing', '/chain', '/loop', '/error')),
    '/a': html('', links('/')),
    '/chain': redirect('/chain-2'),
    '/chain-2': redirect('/a'),
    '/loop': redirect('/loop'),
    '/error': () => new Response('boom', { status: 500 }),
  },
  ['/', '/a'],
)
// every path answers 200: the 404s turn into pages, so no link looks broken
const soft = Bun.serve({ port: 0, fetch: () => new Response(html('', links('/a', '/missing')), { headers: { 'content-type': 'text/html' } }) })
const lonely = site({ '/': html('<title>One page</title>', '<a href="#top">top</a>') }, ['/'])
afterAll(() => {
  for (const s of [ok, broken, lonely]) s.server.stop(true)
  soft.stop(true)
})

test('same-host links that answer, through at most one redirect, pass', async () => {
  expect(await internalLinks(ok.ctx())).toEqual({ state: 'pass', evidence: 'no 4xx/5xx, no redirect chains (4 of 4 internal links on 3 pages checked)' })
})

test('names 404s, 500s, redirect chains and loops, with the page that links them', async () => {
  const outcome = await internalLinks(broken.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/missing → 404 (on /)')
  expect(outcome.evidence).toContain('/error → 500 (on /)')
  expect(outcome.evidence).toContain('/chain → /chain-2 → /a: 2 redirects (on /)')
  expect(outcome.evidence).toContain('/loop redirects in a loop (on /)')
  expect(outcome.evidence).toContain('(6 of 6 internal links on 2 pages checked)')
})

test('junk: a catch-all route answering 200 for every path fails', async () => {
  const outcome = await internalLinks({ ...lonely.ctx(), asset: { id: 'site', kind: 'website', url: `http://localhost:${soft.port}` } })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(`/${MISSING} answers 200: a page that doesn't exist looks alive`)
})

test('a page without internal links is not applicable, not a pass', async () => {
  expect(await internalLinks(lonely.ctx())).toEqual({ state: 'na', evidence: 'no internal links on 1 pages' })
})
