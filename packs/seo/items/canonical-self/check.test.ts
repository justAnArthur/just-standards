import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import canonicalSelf from './check.ts'

const canonical = (href: string) => `<link rel="canonical" href="${href}">`
/** The page's clean URL, whatever was asked for. */
const own = (path: string) => (o: string) => html(canonical(`${o}${path}`))
/** The URL the request came in on, query and all: the cheapest canonical that names every page itself. */
const echo = (_: string, request: Request) => html(canonical(request.url))

const good = site({ '/': own('/'), '/fleet': own('/fleet'), '/fleet/van': own('/fleet/van') })
const echoing = site({ '/': echo, '/fleet': echo, '/fleet/van': echo })
const wrong = site({
  '/': own('/'),
  '/home': o => html(canonical(`${o}/`)),
  '/relative': html(canonical('/relative')),
  '/two': o => html(canonical(`${o}/two`) + canonical(`${o}/`)),
  '/none': html('<title>None</title>'),
})
afterAll(() => [good, echoing, wrong].forEach(s => s.server.stop(true)))

test('one absolute canonical naming the clean URL passes', async () => {
  expect(await canonicalSelf(good.ctx())).toEqual({
    state: 'pass',
    evidence: 'every page names its own clean URL as canonical (3 pages, 3 asked for again with ?utm_source=standards-check)',
  })
})

test('junk: a canonical that echoes the request URL fails', async () => {
  const outcome = await canonicalSelf(echoing.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/fleet?utm_source=standards-check names itself canonical: the canonical echoes the request URL')
})

test('junk: none, two, relative, or another page fail', async () => {
  const outcome = await canonicalSelf(wrong.ctx())
  expect(outcome.state).toBe('fail')
  for (const part of [
    '/home: the canonical is http://localhost',
    '/relative: the canonical "/relative" is not an absolute URL',
    '/two: 2 canonicals',
    '/none: no canonical',
  ])
    expect(outcome.evidence).toContain(part)
})
