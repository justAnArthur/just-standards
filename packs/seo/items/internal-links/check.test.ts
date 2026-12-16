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

test('junk: links behind a login or a firewall are no pass, though the others work', async () => {
  const many = Array.from({ length: 29 }, (_, i) => `/shut-${i}`)
  for (const [status, shut] of [
    [403, many],
    [401, ['/shut-0']],
  ] as const) {
    const gated = site(
      { '/': html('', links('/a', ...shut)), '/a': html('', ''), ...Object.fromEntries(shut.map(path => [path, () => new Response('no', { status })])) },
      ['/'],
    )
    try {
      const outcome = await internalLinks(gated.ctx())
      expect([outcome.state, outcome.reason]).toEqual(['error', 'refused'])
      expect(outcome.evidence).toContain(`behind a login or a firewall: ${shut.length} of ${shut.length + 1}`)
    } finally {
      gated.server.stop(true)
    }
  }
})

test("junk: a page that doesn't exist must answer 404 or 410 for links to pass: an error, a refusal or no answer tells nothing", async () => {
  const answers: [() => Response, string, string | undefined][] = [
    [() => new Response('gone', { status: 410 }), 'pass', undefined],
    [() => new Response('boom', { status: 500 }), 'error', 'unavailable'],
    [() => new Response('no', { status: 403 }), 'error', 'refused'],
    [() => new Response('no', { status: 400 }), 'error', undefined],
    [() => new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/' } }), 'error', undefined],
  ]
  for (const [answer, state, reason] of answers) {
    const odd = site({ '/': html('', links('/a')), '/a': html('', ''), [`/${MISSING}`]: answer }, ['/'])
    try {
      const outcome = await internalLinks(odd.ctx())
      expect([outcome.state, outcome.reason]).toEqual([state, reason] as [typeof outcome.state, typeof outcome.reason])
    } finally {
      odd.server.stop(true)
    }
  }
})

test('a page without internal links is not applicable, not a pass', async () => {
  expect(await internalLinks(lonely.ctx())).toEqual({ state: 'na', evidence: 'no internal links on 1 pages' })
})
