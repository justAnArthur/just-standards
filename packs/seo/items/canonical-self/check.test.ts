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
  '/': o => html(canonical(`${o}/`), '<h1>Acme</h1><p>Car and van hire in Bratislava, at the airport and in the city.</p>'),
  '/home': o => html(canonical(`${o}/`), '<h1>Vans</h1><p>Cargo vans and minibuses for moving house, by the day or the week.</p>'),
  '/two': o => html(canonical(`${o}/two`) + canonical(`${o}/`)),
})
// weaker, not wrong: no canonical, a relative one, and a variant URL naming its clean URL
const weaker = site(
  {
    '/': own('/'),
    '/relative': html(canonical('/relative')),
    '/none': html('<title>None</title>'),
    '/shirt': own('/shirt'),
    '/shirt?colour=red': own('/shirt'),
    // an old store URL kept alive, its canonical the store's current URL: the same page
    '/stores/79347': o => html(canonical(`${o}/stores/79347-100350`), '<h1>Rainier Ave</h1><p>Open daily from six to nine, drive-thru and mobile order.</p>'),
    '/stores/79347-100350': o =>
      html(canonical(`${o}/stores/79347-100350`), '<h1>Rainier Ave</h1><p>Open daily from six to nine, drive-thru and mobile order.</p>'),
  },
  ['/', '/relative', '/none', '/shirt', '/shirt?colour=red', '/stores/79347'],
)
// a thin thank-you page whose few words (the layout's) all sit on the long home page it names as canonical
const layout = '<nav>Acme Fleet Prices Contact</nav><footer>Acme rentals Bratislava airport</footer>'
const thin = site({
  '/': o =>
    html(
      canonical(`${o}/`),
      `${layout}<h1>Acme</h1><p>Car and van hire in Bratislava, at the airport and in the city, by the day or the week, with insurance included.</p>`,
    ),
  '/thanks': o => html(canonical(`${o}/`), `${layout}<h1>Thanks</h1>`),
})
// a post found by a link alone, whose canonical names a URL that answers 404 (a slug typed wrong)
const typo = site(
  {
    '/': o => html(canonical(`${o}/`), '<a href="/simple-architectures/">Simple architectures</a>'),
    '/simple-architectures/': o => html(canonical(`${o}/simple-architecture`), '<h1>Simple architectures</h1>'),
  },
  ['/'],
)
afterAll(() => [good, echoing, wrong, weaker, thin, typo].forEach(s => s.server.stop(true)))

test('one absolute canonical naming the clean URL passes', async () => {
  expect(await canonicalSelf(good.ctx())).toEqual({
    state: 'pass',
    evidence: 'every page that names a canonical names its own clean URL (3 pages, 3 asked for again with ?utm_source=standards-check)',
  })
})

test('junk: a canonical that echoes the request URL fails', async () => {
  const outcome = await canonicalSelf(echoing.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/fleet?utm_source=standards-check names itself canonical: the canonical echoes the request URL')
})

test('junk: a canonical naming another page, or two that differ, fail', async () => {
  const outcome = await canonicalSelf(wrong.ctx())
  expect(outcome.state).toBe('fail')
  for (const part of ['/home: the canonical is http://localhost', 'another page than this one', '/two: 2 canonicals that differ'])
    expect(outcome.evidence).toContain(part)
})

test('no canonical, a relative one, or a variant naming its clean URL is no finding: none is required, and each is noted', async () => {
  const outcome = await canonicalSelf(weaker.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('no canonical on /none')
  expect(outcome.evidence).toContain('to improve: a relative canonical on /relative')
  expect(outcome.evidence).not.toContain('/shirt')
  expect(outcome.evidence).toContain('a copy naming its original on /stores/79347')
})

test('junk: a thin page naming the home page as canonical is another page, though its layout words are all there', async () => {
  const outcome = await canonicalSelf(thin.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/thanks: the canonical is')
  expect(outcome.evidence).toContain('another page than this one')
})

test('junk: a page found by a link whose canonical names a URL answering 404 fails, though the crawl keeps canonicalised pages out', async () => {
  const outcome = await canonicalSelf(typo.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/simple-architectures/: the canonical is')
  expect(outcome.evidence).toContain("which doesn't answer 200 with a page")
})
