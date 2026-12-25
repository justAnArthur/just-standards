import { afterAll, expect, test } from 'bun:test'
import { setEnv } from 'just-standards/sdk/testing/repo'
import { html, site } from 'just-standards/sdk/testing/web'
import internalLinks, { MISSING } from './check.ts'

// a page that fails is asked for again after this long
afterAll(setEnv({ STANDARDS_RETRY_MS: '10' }))

const links = (...hrefs: string[]) => hrefs.map(href => `<a href="${href}">x</a>`).join('')
const originOf = ({ url }: { url: string }) => new URL(url).origin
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
  expect(outcome.evidence).toContain('; not judged: 1 of 8 links answered 401, a login or a firewall: /account (on /); to improve:')
  expect(outcome.evidence).not.toContain('/jobs')
  // the same three as data: neither what couldn't be judged nor what was only a chain
  const home = `${originOf(broken)}/`
  expect(outcome.links).toEqual([
    { href: `${originOf(broken)}/missing`, status: 404, pages: [{ url: home, text: 'x' }], pages_total: 1 },
    { href: `${originOf(broken)}/loop`, status: 301, pages: [{ url: home, text: 'x' }], pages_total: 1 },
    { href: `${originOf(broken)}/error`, status: 500, pages: [{ url: home, text: 'x' }], pages_total: 1 },
  ])
  expect(outcome.links_total).toBe(3)
})

test('a dead link names every page it stands on, with its text there; one that a check passes, or fails for the whole site, has none', async () => {
  const served = site(
    {
      '/': html('', '<a href="/gone#a"><img src="/x.png" alt=""></a><a href="/gone">Old\n price  list</a><a href="/a">a</a>'),
      '/a': html('', '<a href="gone">See the prices</a>'),
    },
    ['/', '/a'],
  )
  afterAll(() => served.server.stop(true))
  const { links } = await internalLinks(served.ctx())
  expect(links).toEqual([
    {
      href: `${originOf(served)}/gone`,
      status: 404,
      pages: [
        { url: `${originOf(served)}/`, text: 'Old price list' },
        { url: `${originOf(served)}/a`, text: 'See the prices' },
      ],
      pages_total: 2,
    },
  ])
  expect(await internalLinks(ok.ctx())).not.toHaveProperty('links')
})

test('junk: a catch-all route answering 200 for every path fails', async () => {
  const outcome = await internalLinks({ ...lonely.ctx(), asset: { id: 'site', kind: 'website', url: `http://localhost:${soft.port}` } })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(`/${MISSING} answers 200: a page that doesn't exist looks alive`)
})

test('links behind a login are for a person, who is told which; most links behind one is a site that shut the checker out', async () => {
  const of = async (open: number, shut: number, missing?: () => Response) => {
    const paths = (name: string, count: number) => Array.from({ length: count }, (_, i) => `/${name}-${i}`)
    const gated = site(
      {
        '/': html('', links(...paths('open', open), ...paths('account', shut))),
        ...Object.fromEntries(paths('open', open).map(path => [path, html('', '')])),
        ...Object.fromEntries(paths('account', shut).map(path => [path, () => new Response('sign in', { status: 401 })])),
        ...(missing ? { [`/${MISSING}`]: missing } : {}),
      },
      ['/'],
    )
    try {
      return await internalLinks(gated.ctx())
    } finally {
      gated.server.stop(true)
    }
  }
  const healthy = await of(12, 1)
  expect(healthy.state).toBe('manual')
  expect(healthy.evidence).toStartWith(
    'sign in and check where these lead: 1 of 13 links answered 401, a login or a firewall: /account-0 (on /); no other link answers',
  )
  expect(healthy.evidence).not.toContain('to improve')
  for (const outcome of [await of(1, 29), await of(0, 1)]) expect([outcome.state, outcome.reason]).toEqual(['error', 'refused'])
  const blind = await of(12, 1, () => new Response('boom', { status: 500 }))
  expect([blind.state, blind.reason]).toEqual(['error', 'unavailable'])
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
