import { afterAll, describe, expect, test } from 'bun:test'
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
    '/': html('', links('/a', '/missing', '/chain', '/loop', '/error', '/account', '/jobs')),
    '/account': () => new Response('sign in first', { status: 401 }),
    // an old path redirecting to a job board, which redirects again on its own host
    '/jobs': redirect('https://jobs.example.test/acme'),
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
  expect(await internalLinks(ok.ctx())).toEqual({
    state: 'pass',
    evidence: 'no link answers 4xx or 5xx or redirects past 10 hops (4 of 4 internal links on 3 pages checked)',
  })
})

test('names 404s, 500s and loops, with the page that links them; reports chains and gated pages', async () => {
  const outcome = await internalLinks(broken.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/missing → 404 (on /)')
  expect(outcome.evidence).toContain('/error → 500 (on /)')
  expect(outcome.evidence).toContain('/loop redirects 10 times or in a loop (on /)')
  expect(outcome.evidence).toContain('(8 of 8 internal links on 2 pages checked)')
  expect(outcome.evidence).toContain('to improve: 1 links through a chain of redirects: /chain → /chain-2 → /a (on /)')
  expect(outcome.evidence).toContain('1 answered 401 to the checker (a login or a firewall), not judged: /account')
  expect(outcome.evidence).not.toContain('/jobs')
})

test('junk: a catch-all route answering 200 for every path fails', async () => {
  const outcome = await internalLinks({ ...lonely.ctx(), asset: { id: 'site', kind: 'website', url: `http://localhost:${soft.port}` } })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(`/${MISSING} answers 200: a page that doesn't exist looks alive`)
})

test('a page without internal links is not applicable, not a pass', async () => {
  expect(await internalLinks(lonely.ctx())).toEqual({ state: 'na', evidence: 'no internal links on 1 pages' })
})

describe.each([
  ['an absolute base', (origin: string) => `<base href="${origin}/">`, '/contact'],
  ['a relative base', () => '<base href="../shop/">', '/shop/contact'],
  ['no base', () => '', '/services/contact'],
])('a page with %s', (_, head, target) => {
  const page = (origin: string) => html(head(origin), links('contact'))
  const home = html('', links('/services/glass'))
  const works = site({ '/': home, '/services/glass': page, [target]: html('', links('/')) }, ['/'])
  const breaks = site({ '/': home, '/services/glass': page }, ['/'])
  afterAll(() => [works, breaks].forEach(s => s.server.stop(true)))

  test('its relative links are read where a browser goes', async () => {
    expect(await internalLinks(works.ctx())).toMatchObject({ state: 'pass' })
    const outcome = await internalLinks(breaks.ctx())
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain(`${target} → 404`)
  })
})
