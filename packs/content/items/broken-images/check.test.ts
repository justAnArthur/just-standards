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

// next/image with placeholder="blur", as Next 16 serves it: the blur SVG is a data: URL in the style, holding `'` and its own url(%23b)
const BLUR =
  'background-image:url(&quot;data:image/svg+xml;charset=utf-8,%3Csvg xmlns=&#x27;http://www.w3.org/2000/svg&#x27; %3E%3Cfilter id=&#x27;b&#x27; color-interpolation-filters=&#x27;sRGB&#x27;%3E%3CfeGaussianBlur stdDeviation=&#x27;20&#x27;/%3E%3C/filter%3E%3Cimage width=&#x27;100%25&#x27; height=&#x27;100%25&#x27; x=&#x27;0&#x27; y=&#x27;0&#x27; preserveAspectRatio=&#x27;none&#x27; style=&#x27;filter: url(%23b);&#x27; href=&#x27;data:image/webp;base64,UklGRk4AAABXRUJQVlA4IEIAAADwAQCdASoQAAkABUB8JYwC7AD5F9gZIAAA/rQlY2NnH1bu3Z5mqlzyMeArzW5wlfIKD9A9yIZkcAAbFAA9OYkZwAA=&#x27;/%3E%3C/svg%3E&quot;)'
const nextBlur = site(
  {
    '/': html(
      '',
      `<img alt="Port" decoding="async" data-nimg="fill" class="object-cover" style="position:absolute;height:100%;width:100%;left:0;top:0;right:0;bottom:0;object-position:50% 50%;color:transparent;background-size:cover;background-position:50% 50%;background-repeat:no-repeat;${BLUR}" sizes="100vw" srcSet="/_next/image?url=%2Fapi%2Fmedia%2Ffile%2Fport.jpg&amp;w=640&amp;q=75 640w, /_next/image?url=%2Fapi%2Fmedia%2Ffile%2Fport.jpg&amp;w=3840&amp;q=75 3840w" src="/_next/image?url=%2Fapi%2Fmedia%2Ffile%2Fport.jpg&amp;w=3840&amp;q=75"/>`,
    ),
    '/_next/image': png(),
  },
  ['/'],
)
afterAll(() => nextBlur.server.stop(true))

test("next/image's blur placeholder is not an image URL: only the optimized source is fetched", async () => {
  const base = nextBlur.server.url.href
  expect(await imageUrls(await (await fetch(base)).text(), base)).toEqual([`${base}_next/image?url=%2Fapi%2Fmedia%2Ffile%2Fport.jpg&w=3840&q=75`])
  expect(await brokenImages(nextBlur.ctx())).toEqual({ state: 'pass', evidence: "every image answers 200 with a picture's bytes (1 images on 1 pages)" })
  // a quoted background URL with parentheses in it is still read whole
  expect(await imageUrls(`<div style="background: url('/a (1).jpg')"></div>`, 'https://a.example/')).toEqual(['https://a.example/a%20(1).jpg'])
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

test('relative images and inline backgrounds resolve against the <base>, as a browser loads them', async () => {
  const read = (base: string) => imageUrls(`${base}<img src="img/a.png"><div style="background-image: url(img/b.png)"></div>`, 'https://a.example/x/y')
  expect(await read('<base href="https://a.example/">')).toEqual(['https://a.example/img/a.png', 'https://a.example/img/b.png'])
  expect(await read('<base href="../z/">')).toEqual(['https://a.example/z/img/a.png', 'https://a.example/z/img/b.png'])
  expect(await read('')).toEqual(['https://a.example/x/img/a.png', 'https://a.example/x/img/b.png'])
})
