import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import brokenImages, { bytesProblem, imageUrls, shown } from './check.ts'

/** The header of a PNG of `width`×`height`: enough for the format and the size to decode. */
function pngOf(width: number, height: number) {
  const bytes = new Uint8Array(33)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  bytes.set([8, 6, 0, 0, 0], 24)
  return bytes
}
const png =
  (width = 800, height = 600) =>
  () =>
    new Response(pngOf(width, height), { headers: { 'content-type': 'image/png' } })
const good = site(
  {
    '/': html(
      '',
      '<img src="/a.png" alt=""><img srcset="/b.png 1x, /b2.png 2x" alt=""><picture><source srcset="/c.png 640w"><img src="/a.png" alt=""></picture><img src="data:image/gif;base64,R0l" alt=""><img src="https://px.example/tr?id=1" width="1" height="1" alt="">',
    ),
    '/a.png': png(),
    '/b.png': png(),
    '/c.png': png(),
  },
  ['/'],
)
const bad = site(
  {
    '/': html('', '<img src="/gone.jpg" alt=""><img src="/page.jpg" alt=""><video><source src="/v.mp4"></video>'),
    '/about': html('', '<img src="/a.png" alt="">'),
    '/a.png': png(),
    '/page.jpg': html('soft 404'),
  },
  ['/', '/about'],
)
// the cheapest hack: every broken photo swapped for a 1×1 image, an HTML page served as image/jpeg, an empty SVG
const junk = site(
  {
    '/': html(
      '',
      '<img src="/car.png" width="800" height="600" alt="Car"><div style="background-image: url(\'/hero.jpg\')"></div><img src="/logo.svg" alt="Acme">',
    ),
    '/car.png': png(1, 1),
    '/hero.jpg': () => new Response('<!doctype html><p>not found</p>', { headers: { 'content-type': 'image/jpeg' } }),
    '/logo.svg': () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'content-type': 'image/svg+xml' } }),
  },
  ['/'],
)
afterAll(() => [good, bad, junk].forEach(s => s.server.stop(true)))

test('reads img src, the first srcset candidate, picture sources and inline backgrounds; skips data:, video sources and tracking pixels', async () => {
  expect(
    await imageUrls(
      '<img src="/a.png"><img srcset="/b.png 1x, /b2.png 2x"><picture><source srcset="/c.png 640w"></picture><video><source src="/v.mp4"></video><img src="data:x"><img src="/px.gif" width="1" height="1"><section style="background: url(/bg.webp) center"></section>',
      'https://a.example/x/',
    ),
  ).toEqual(['https://a.example/a.png', 'https://a.example/b.png', 'https://a.example/c.png', 'https://a.example/bg.webp'])
})

test('images that answer 200 with a picture pass', async () => {
  expect(await brokenImages(good.ctx())).toEqual({ state: 'pass', evidence: "every image answers 200 with a picture's bytes (3 images on 1 pages)" })
})

test('a 404 and an HTML answer fail, naming the page', async () => {
  const outcome = await brokenImages(bad.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('2 broken')
  expect(outcome.evidence).toContain('/gone.jpg answered 404 (on /)')
  expect(outcome.evidence).toContain('/page.jpg is text/html; charset=utf-8, not an image (on /)')
})

test('junk: a 1×1 placeholder, an HTML page served as image/jpeg and an empty SVG fail', async () => {
  const outcome = await brokenImages(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('3 broken')
  expect(outcome.evidence).toContain('/car.png is a 1×1 placeholder, not a picture')
  expect(outcome.evidence).toContain('/hero.jpg is html bytes, not an image')
  expect(outcome.evidence).toContain('/logo.svg is an SVG that draws nothing')
})

test('bytes: a picture passes; a truncated header is no verdict', () => {
  expect(bytesProblem(pngOf(1200, 630), true)).toBeUndefined()
  expect(bytesProblem(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(0)]), false)).toBeUndefined()
  expect(bytesProblem(new Uint8Array(), true)).toBe('is empty, not an image')
})

test('evidence names the source an optimizer resizes', () => {
  expect(shown('https://a.sk/_next/image?url=https%3A%2F%2Fcms.a.sk%2Fuploads%2Fvan.jpg&w=1920&q=75')).toBe(
    'https://cms.a.sk/uploads/van.jpg (through /_next/image)',
  )
  expect(shown('https://a.sk/van.jpg')).toBe('https://a.sk/van.jpg')
})
