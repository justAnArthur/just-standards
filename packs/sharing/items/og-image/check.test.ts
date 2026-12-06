import { afterAll, describe, expect, test } from 'bun:test'
import { deflateSync } from 'node:zlib'
import { imageSize } from 'just-standards/sdk/image'
import { html, site } from 'just-standards/sdk/testing/web'
import ogImage from './check.ts'

const hex = (text: string) => Uint8Array.from(Buffer.from(text, 'hex'))

/** A PNG's signature and IHDR chunk, then `padding` zero bytes. */
function png(width: number, height: number, padding = 0) {
  const bytes = new Uint8Array(33 + padding)
  bytes.set(hex('89504e470d0a1a0a0000000d49484452'))
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

/** A real, decodable RGB PNG: `colour(x, y)` gives each pixel, every row Sub-filtered; `level` 0 stores it uncompressed. */
function realPng(width: number, height: number, colour: (x: number, y: number) => [number, number, number], level = 9) {
  const raw = Buffer.alloc(height * (width * 3 + 1))
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1)
    raw[row] = 1
    let previous = [0, 0, 0]
    for (let x = 0; x < width; x++) {
      const pixel = colour(x, y)
      for (let c = 0; c < 3; c++) raw[row + 1 + x * 3 + c] = ((pixel[c] as number) - (previous[c] as number)) & 0xff
      previous = pixel
    }
  }
  const chunk = (type: string, body: Uint8Array) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length)
    head.write(type, 4, 'latin1')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(Bun.hash.crc32(Buffer.concat([head.subarray(4), body])) >>> 0)
    return Buffer.concat([head, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  return new Uint8Array(
    Buffer.concat([hex('89504e470d0a1a0a'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level })), chunk('IEND', new Uint8Array())]),
  )
}
const blue: [number, number, number] = [51, 102, 204]
/** A flat card: a blue background, a white headline bar and a yellow logo square. */
const flat = (x: number, y: number): [number, number, number] =>
  x >= 80 && x < 680 && y >= 260 && y < 320 ? [255, 255, 255] : x >= 1000 && x < 1120 && y >= 60 && y < 180 ? [255, 204, 0] : blue

/** A JPEG's SOI, an APP0 and a comment segment, a fill byte, then a progressive start of frame (SOF2); `padding` bytes after. */
function jpeg(width: number, height: number, padding = 0) {
  const size = Buffer.alloc(4)
  size.writeUInt16BE(height, 0)
  size.writeUInt16BE(width, 2)
  return Buffer.concat([
    hex(`ffd8ffe000104a46494600010200000100010000fffe0004abcdffffc2001108${size.toString('hex')}03012200021101031101`),
    Buffer.alloc(padding),
  ])
}

// The first 40 bytes of files cwebp wrote: lossy (VP8), lossless (VP8L) and with alpha (VP8X).
const webp = {
  lossy: hex('52494646f00500005745425056503820e4050000b0a5009d012aaf0475023e9148a14d25a4232220'),
  lossless: hex('5249464626000000574542505650384c1a0000002f4c4137000710f58ffe0708246dd63ffff647f4'),
  alpha: hex('52494646e002000057454250565038580a000000100000007f0200df0100414c50481d0000000107'),
}

describe('imageSize', () => {
  test('reads PNG, JPEG (past other segments), WebP in all three forms and GIF', () => {
    expect(imageSize(png(1200, 630))).toEqual({ format: 'png', width: 1200, height: 630 })
    expect(imageSize(jpeg(1201, 631))).toEqual({ format: 'jpeg', width: 1201, height: 631 })
    expect(imageSize(webp.lossy)).toEqual({ format: 'webp', width: 1199, height: 629 })
    expect(imageSize(webp.lossless)).toEqual({ format: 'webp', width: 333, height: 222 })
    expect(imageSize(webp.alpha)).toEqual({ format: 'webp', width: 640, height: 480 })
    expect(imageSize(hex(`4749463839612c01c800${'00'.repeat(30)}`))).toEqual({ format: 'gif', width: 300, height: 200 })
  })
  test('nothing for another format or a truncated header', () => {
    expect(imageSize(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"/>'))).toBeUndefined()
    expect(imageSize(png(1200, 630).subarray(0, 20))).toBeUndefined()
  })
})

const send =
  (bytes: Uint8Array, type = 'image/png') =>
  () =>
    new Response(bytes, { headers: { 'content-type': type } })
const files = {
  '/og/home.png': send(png(1200, 630, 40_000)),
  '/og/fleet.jpg': send(jpeg(1210, 640, 30_000), 'image/jpeg'),
  '/og/retina.png': send(png(2400, 1260, 90_000)),
  '/og/blank.png': send(png(1200, 630, 1_000)),
  '/og/logo.png': send(png(590, 180, 20_000)),
  '/og/huge.png': send(png(1200, 630, 5_100_000)),
  '/og/fake.png': () => new Response(html('<title>Not found</title>'), { headers: { 'content-type': 'image/png' } }),
  '/og/solid.png': send(realPng(1200, 630, () => blue, 0)),
  '/og/flat.png': send(realPng(1200, 630, flat)),
  '/og/card.svg': send(new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(6_000)}</svg>`), 'image/svg+xml'),
}
/** A page whose share image is `path` on the same origin. */
const page = (title: string, path: string) => (o: string) => html(`<title>${title}</title><meta property="og:image" content="${o}${path}">`)

const good = site({ ...files, '/': page('Acme', '/og/home.png'), '/fleet': page('Fleet', '/og/fleet.jpg'), '/fleet/van': page('Van', '/og/retina.png') })
/** A page of og:type `type` whose share image is `path`. */
const typed = (title: string, type: string, path: string) => (o: string) =>
  html(`<title>${title}</title><meta property="og:type" content="${type}"><meta property="og:image" content="${o}${path}">`)
// a small brochure site with one flat card for every page, a few kilobytes of PNG
const oneForAll = site({ ...files, '/': page('Acme', '/og/flat.png'), '/fleet': page('Fleet', '/og/flat.png'), '/fleet/van': page('Van', '/og/flat.png') })
// a blog whose posts all share the home page's card, under URLs that differ only by a query
const blog = site({
  ...files,
  '/': typed('Acme', 'website', '/og/home.png?p=0'),
  ...Object.fromEntries(
    ['vans', 'cars', 'trucks', 'moving', 'insurance'].map((post, i) => [`/blog/${post}`, typed(`All about ${post}`, 'article', `/og/home.png?p=${i + 1}`)]),
  ),
})
const junkFiles = site({
  ...files,
  '/': page('Acme', '/og/home.png'),
  '/blank': page('Blank', '/og/blank.png'),
  '/logo': page('Logo', '/og/logo.png'),
  '/huge': page('Huge', '/og/huge.png'),
  '/fake': page('Fake', '/og/fake.png'),
  '/svg': page('Svg', '/og/card.svg'),
  '/gone': page('Gone', '/og/gone.png'),
})
const missing = site({
  ...files,
  '/': page('Acme', '/og/home.png'),
  '/none': html('<title>None</title>'),
  '/relative': html('<title>Relative</title><meta property="og:image" content="/og/home.png">'),
})
const solid = site({ ...files, '/': page('Acme', '/og/solid.png') })
afterAll(() => [good, oneForAll, blog, solid, junkFiles, missing].forEach(s => s.server.stop(true)))

test('each page with its own image, 1200×630 or larger at that shape, passes', async () => {
  expect(await ogImage(good.ctx())).toEqual({ state: 'pass', evidence: 'every page has a 1200×630 share image under 5.0 MB (3 pages, 3 images)' })
})

test('one flat site-wide card on a small site passes, noted; a flat PNG of a few kilobytes is no placeholder', async () => {
  expect(realPng(1200, 630, flat).length).toBeLessThan(5_000)
  const outcome = await ogImage(oneForAll.ctx())
  expect(outcome).toEqual({ state: 'pass', evidence: expect.stringContaining('one site-wide card on all 3 pages') })
})

test('junk: posts sharing the home page card fail, though each URL differs (og.png?p=1, ?p=2)', async () => {
  const outcome = await ogImage(blog.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('is the card of 6 pages of kinds website, article')
})

test('junk: a one-colour PNG fails by its pixels, whatever its size', async () => {
  const outcome = await ogImage(solid.ctx())
  expect(outcome.evidence).toContain('/og/solid.png is 1200×630 PNG of one colour (100.0% of its pixels)')
})

test('junk: a blank placeholder, a logo, a huge file, HTML served as image/png, SVG and a 404 fail', async () => {
  const outcome = await ogImage(junkFiles.ctx())
  expect(outcome.state).toBe('fail')
  const evidence = outcome.evidence.replaceAll(junkFiles.url, '')
  for (const part of [
    '/og/blank.png is 1200×630 PNG in 1033 bytes: a blank or one-colour placeholder, not a card (on /blank)',
    '/og/logo.png is 590×180 PNG, expected 1200×630',
    '/og/huge.png is over 5.0 MB',
    '/og/fake.png (image/png) is not a PNG, JPEG, WebP or GIF by its bytes',
    '/og/card.svg (image/svg+xml) is not a PNG, JPEG, WebP or GIF',
  ])
    expect(evidence).toContain(part)
  expect(outcome.evidence).toContain('and 1 more')
})

test('no og:image, or a relative one, fails', async () => {
  const outcome = await ogImage(missing.ctx())
  expect(outcome.evidence).toContain('/none: no og:image')
  expect(outcome.evidence).toContain('/relative: og:image "/og/home.png" is not an absolute URL')
})
