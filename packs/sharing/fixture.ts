// Share pictures for the sharing tests: PNG, JPEG and WebP headers, decodable PNGs, and the files a test site serves.
import { deflateSync } from 'node:zlib'
import { html } from 'just-standards/sdk/testing/web'

export const hex = (text: string) => Uint8Array.from(Buffer.from(text, 'hex'))

/** A PNG's signature and IHDR chunk, then `padding` zero bytes. */
export function png(width: number, height: number, padding = 0) {
  const bytes = new Uint8Array(33 + padding)
  bytes.set(hex('89504e470d0a1a0a0000000d49484452'))
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

/** A real, decodable RGB PNG: `colour(x, y)` gives each pixel, every row Sub-filtered; `level` 0 stores it uncompressed. */
export function realPng(width: number, height: number, colour: (x: number, y: number) => [number, number, number], level = 9) {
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
export const blue: [number, number, number] = [51, 102, 204]
/** A flat card: a blue background, a white headline bar and a yellow logo square. */
export const flat = (x: number, y: number): [number, number, number] =>
  x >= 80 && x < 680 && y >= 260 && y < 320 ? [255, 255, 255] : x >= 1000 && x < 1120 && y >= 60 && y < 180 ? [255, 204, 0] : blue

/** A JPEG's SOI, an APP0 and a comment segment, a fill byte, then a progressive start of frame (SOF2); `padding` bytes after. */
export function jpeg(width: number, height: number, padding = 0) {
  const size = Buffer.alloc(4)
  size.writeUInt16BE(height, 0)
  size.writeUInt16BE(width, 2)
  return Buffer.concat([
    hex(`ffd8ffe000104a46494600010200000100010000fffe0004abcdffffc2001108${size.toString('hex')}03012200021101031101`),
    Buffer.alloc(padding),
  ])
}

// The first 40 bytes of files cwebp wrote: lossy (VP8), lossless (VP8L) and with alpha (VP8X).
export const webp = {
  lossy: hex('52494646f00500005745425056503820e4050000b0a5009d012aaf0475023e9148a14d25a4232220'),
  lossless: hex('5249464626000000574542505650384c1a0000002f4c4137000710f58ffe0708246dd63ffff647f4'),
  alpha: hex('52494646e002000057454250565038580a000000100000007f0200df0100414c50481d0000000107'),
}

export const send =
  (bytes: Uint8Array, type = 'image/png') =>
  () =>
    new Response(bytes, { headers: { 'content-type': type } })
export const files = {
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
export const page = (title: string, path: string) => (o: string) => html(`<title>${title}</title><meta property="og:image" content="${o}${path}">`)
