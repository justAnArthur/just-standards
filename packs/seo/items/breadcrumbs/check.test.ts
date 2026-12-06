import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import breadcrumbs from './check.ts'

const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`
/** A BreadcrumbList of [name, path] crumbs; the last one without a URL unless `linkLast`. */
const list = (o: string, crumbs: [string, string][], linkLast = false) => ({
  '@type': 'BreadcrumbList',
  itemListElement: crumbs.map(([name, path], i) => ({
    '@type': 'ListItem',
    position: i + 1,
    name,
    ...(i < crumbs.length - 1 || linkLast ? { item: `${o}${path}` } : {}),
  })),
})
/** The visible trail a visitor reads. */
const trail = (...names: string[]) => `<nav aria-label="breadcrumb">${names.join(' / ')}</nav>`

const ok = site({
  '/': html('<title>Home</title>'),
  '/en': html('<title>Home in English</title>'),
  // in an @graph
  '/fleet': o =>
    html(
      ld({
        '@context': 'https://schema.org',
        '@graph': [
          { '@type': 'Organization', name: 'Acme' },
          list(o, [
            ['Home', '/'],
            ['Fleet', '/fleet'],
          ]),
        ],
      }),
      trail('Home', 'Fleet'),
    ),
  // nested in a WebPage, in an array, the last crumb linked
  '/fleet/van': o =>
    html(
      ld([
        {
          '@type': 'WebPage',
          breadcrumb: list(
            o,
            [
              ['Home', '/'],
              ['Fleet', '/fleet/'],
              ['Van', '/fleet/van'],
            ],
            true,
          ),
        },
      ]),
      trail('Home', 'Fleet', 'Van'),
    ),
  // microdata, on the trail itself
  '/contact': html(
    '',
    '<ol itemscope itemtype="https://schema.org/BreadcrumbList"><li itemprop="itemListElement">Home</li><li itemprop="itemListElement">Contact</li></ol>',
  ),
})
const bad = site({
  '/': html(''),
  '/about': html(ld({ '@type': 'Organization', name: 'Acme' })),
  '/broken': html('<script type="application/ld+json">{ not json</script>'),
  '/nameless': o =>
    html(
      ld({
        '@type': 'BreadcrumbList',
        itemListElement: [
          { position: 1, item: `${o}/` },
          { position: 2, name: 'Nameless' },
        ],
      }),
      trail('Home', 'Nameless'),
    ),
})
// the cheapest list that passes a presence check: names and positions, unrelated to the page
const junk = site({
  '/': html(''),
  '/fleet/van': o =>
    html(
      ld(
        list(o, [
          ['Home', '/'],
          ['Blog', '/blog'],
          ['Van', '/fleet/van'],
        ]),
      ),
      trail('Home', 'Blog', 'Van'),
    ),
  '/fleet/car': o =>
    html(
      ld(
        list(o, [
          ['Home', '/'],
          ['Our cars', '/fleet'],
        ]),
      ),
      trail('Home', 'Fleet', 'Car'),
    ),
  '/fleet/bus': o => html(ld(list(o, [['Bus', '/fleet/bus']])), trail('Bus')),
  '/fleet/truck': o =>
    html(
      ld(
        list(
          o,
          [
            ['Home', '/'],
            ['Truck', '/fleet/van'],
          ],
          true,
        ),
      ),
      trail('Home', 'Truck'),
    ),
})
const onePage = site({ '/': html('<title>Acme</title>', '<h1>Acme</h1>') })
afterAll(() => [ok, bad, junk, onePage].forEach(s => s.server.stop(true)))

test('a trail down the URL path, written on the page, passes: in @graph, nested, or as microdata; home pages need none', async () => {
  expect(await breadcrumbs(ok.ctx())).toEqual({
    state: 'pass',
    evidence: 'every inner page carries a breadcrumb trail down its own path, written on the page (3 inner pages)',
  })
})

test('names the inner pages without one, unparseable JSON-LD and incomplete lists', async () => {
  const outcome = await breadcrumbs(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("2 of 3 inner pages have no BreadcrumbList: /about, /broken (1 JSON-LD block don't parse)")
  expect(outcome.evidence).toContain('/nameless: BreadcrumbList item 1 has no name')
})

test("junk: a BreadcrumbList whose crumbs don't match the URL path or the visible trail fails", async () => {
  const outcome = await breadcrumbs(junk.ctx())
  expect(outcome.state).toBe('fail')
  for (const part of [
    `/fleet/van: BreadcrumbList item 2 "Blog" is /blog, which isn't on this page's path`,
    `/fleet/car: BreadcrumbList item 2 "Our cars" isn't written on the page`,
    '/fleet/bus: BreadcrumbList has 1 item: a trail starts at the home page and ends at this one',
    '/fleet/truck: BreadcrumbList the last item "Truck" is /fleet/van, not this page',
  ])
    expect(outcome.evidence).toContain(part)
})

test('junk: a site whose crawl finds no inner page is not applicable, not a pass', async () => {
  expect((await breadcrumbs(onePage.ctx())).state).toBe('na')
})
