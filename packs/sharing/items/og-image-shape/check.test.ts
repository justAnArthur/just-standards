import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import { files, page, realPng } from '../../fixture.ts'
import ogImageShape from './check.ts'

/** A page of og:type `type` whose share image is `path`. */
const typed = (title: string, type: string, path: string) => (o: string) =>
  html(`<title>${title}</title><meta property="og:type" content="${type}"><meta property="og:image" content="${o}${path}">`)

const good = site({ ...files, '/': page('Acme', '/og/home.png'), '/fleet': page('Fleet', '/og/fleet.jpg'), '/fleet/van': page('Van', '/og/retina.png') })
// a small brochure site with one flat card for every page
const oneForAll = site({ ...files, '/': page('Acme', '/og/flat.png'), '/fleet': page('Fleet', '/og/flat.png'), '/fleet/van': page('Van', '/og/flat.png') })
// a blog whose posts all share the home page's card, under URLs that differ only by a query
const blog = site({
  ...files,
  '/': typed('Acme', 'website', '/og/home.png?p=0'),
  ...Object.fromEntries(
    ['vans', 'cars', 'trucks', 'moving', 'insurance'].map((post, i) => [`/blog/${post}`, typed(`All about ${post}`, 'article', `/og/home.png?p=${i + 1}`)]),
  ),
})
const logo = site({ ...files, '/': page('Acme', '/og/home.png'), '/about': page('About', '/og/logo.png') })
// a square picture, which every platform crops to a strip
const square = site({
  ...files,
  '/og/square.png': () => new Response(realPng(1200, 1200, (x, y) => [x % 256, y % 256, 90])),
  '/': page('Acme', '/og/square.png'),
})
const none = site({ '/': html('<title>Acme</title>') })
afterAll(() => [good, oneForAll, blog, logo, square, none].forEach(s => s.server.stop(true)))

test('pictures of 1200×630 or larger at that shape pass', async () => {
  expect(await ogImageShape(good.ctx())).toEqual({
    state: 'pass',
    evidence: 'every share picture is 1200×630 or larger at that shape (3 pages with a picture, 3 pictures)',
  })
})

test('one site-wide card on a small site passes, noted', async () => {
  expect(await ogImageShape(oneForAll.ctx())).toEqual({ state: 'pass', evidence: expect.stringContaining('one site-wide card on all 3 pages') })
})

test('junk: posts sharing the home page card fail, though each URL differs (og.png?p=1, ?p=2)', async () => {
  const outcome = await ogImageShape(blog.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('is the card of 6 pages of kinds website, article')
})

test('junk: a logo or a square where a 1.91:1 card belongs fails', async () => {
  expect((await ogImageShape(logo.ctx())).evidence).toContain('/og/logo.png is 590×180, expected 1200×630')
  expect((await ogImageShape(square.ctx())).evidence).toContain('/og/square.png is 1200×1200, expected 1200×630')
})

test('a site without a share picture is not applicable here: that is sharing/og-image', async () => {
  expect((await ogImageShape(none.ctx())).state).toBe('na')
})
