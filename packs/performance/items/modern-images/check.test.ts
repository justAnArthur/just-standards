import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser, type Context, type Visit } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import modernImages, { formatOf } from './check.ts'

setDefaultTimeout(90_000)
const available = await browserAvailable('performance/modern-images')

// a real 1×1 WebP, shown at 300 px: modern and not oversized; and the brand PNG, 1024×1024
const webp = Uint8Array.fromBase64('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==')
const png = await Bun.file(`${import.meta.dir}/../../../../.github/assets/brand/icon-1024.png`).bytes()
const image = (bytes: Uint8Array, type: string) => () => new Response(bytes, { headers: { 'content-type': type } })
const shown = (src: string) => html(`<main><h1>Cars</h1><img src="${src}" alt="A car" style="width:300px;height:300px"></main>`)

// an optimizer or CDN that negotiates like Next's /_next/image: WebP to a browser's Accept, the original PNG to a bare fetch
const negotiated = (request: Request) => (/image\/webp/.test(request.headers.get('accept') ?? '') ? image(webp, 'image/webp')() : image(png, 'image/png')())
// a static JPEG served as JPEG whatever the Accept
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0])
const pages = (fleet: string) => ({ '/': shown('/hero.webp'), '/fleet': shown(fleet), '/places': shown('/hero.webp'), '/hero.webp': image(webp, 'image/webp') })
// the cheap fix: the PNG renamed and served as image/webp, on a page behind the home page
const junk = serve({ ...pages('/car.webp'), '/car.webp': image(png, 'image/webp') })
const good = serve(pages('/hero.webp'))
// a CDN that picks the format by the client (Cloudinary's f_auto): the checker's own fetch gets a JPEG whatever it asks
const optimized = serve({
  ...pages('/media/hero.jpg'),
  '/media/hero.jpg': negotiated,
  '/car.jpg': image(jpeg, 'image/jpeg'),
  '/by-client.jpg': image(jpeg, 'image/jpeg'),
})
afterAll(async () => {
  junk.stop()
  good.stop()
  optimized.stop()
  await closeBrowser()
})

describe.skipIf(!available)('modern-images', () => {
  test('junk: a PNG served as image/webp on an inner page fails, by its bytes', async () => {
    const outcome = await checkItem('performance/modern-images', junk.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/car.webp (png, served as image/webp)')
  })
  test('images from an optimizer that negotiates WebP from the Accept header pass', async () => {
    expect(await checkItem('performance/modern-images', optimized.url('/'))).toMatchObject({ state: 'pass' })
  })
  test('WebP images on every page pass', async () => {
    expect(await checkItem('performance/modern-images', good.url('/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('content images on 3 pages, all AVIF, WebP or SVG'),
    })
  })
})

// what the browser recorded for a content image shown at 300 px; the check fetches it again to read its bytes
const visitOf = (src: string, mime: string) =>
  ({
    url: optimized.url('/'),
    dpr: 1,
    requests: [{ url: src, mime }],
    probe: [{ src, naturalWidth: 1, naturalHeight: 1, width: 300, height: 300 }],
  }) as unknown as Visit

describe('format negotiation, without a browser', () => {
  test('fetches with a browser-like Accept: an optimizer that negotiates WebP passes', async () => {
    expect(await formatOf(optimized.url('/media/hero.jpg'))).toEqual({ bytes: 'webp', mime: 'image/webp' })
    const outcome = await modernImages([visitOf(optimized.url('/media/hero.jpg'), 'image/webp')], {} as Context)
    expect(outcome).toMatchObject({ state: 'pass' })
  })
  test('junk: a static .jpg served as JPEG to that Accept still fails', async () => {
    expect(await formatOf(optimized.url('/car.jpg'))).toEqual({ bytes: 'jpeg', mime: 'image/jpeg' })
    const outcome = await modernImages([visitOf(optimized.url('/car.jpg'), 'image/jpeg')], {} as Context)
    expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/car.jpg (jpeg)') })
  })
})

test("a CDN that sent the browser WebP and the checker a JPEG is judged by the browser's response, not reported as JPEG (www.dm.de, 2026-12-12)", async () => {
  const outcome = await modernImages([visitOf(optimized.url('/by-client.jpg'), 'image/webp')], {} as Context)
  expect(outcome).toMatchObject({ state: 'pass' })
})

test("a JPEG only the checker's own fetch saw, with no response recorded by the browser, isn't counted as the browser's: couldn't tell", async () => {
  const outcome = await modernImages([visitOf(optimized.url('/by-client.jpg'), '')], {} as Context)
  expect(outcome).toMatchObject({ state: 'error', evidence: expect.stringContaining("the browser's own response wasn't recorded") })
})

test("a fetch with no content type isn't taken for the browser's variant: the browser's own WebP decides", async () => {
  // Bun.serve always adds a content type, so a raw socket answers: JPEG bytes, no Content-Type
  const head = 'HTTP/1.1 200 OK\r\nContent-Length: ' + jpeg.length + '\r\nConnection: close\r\n\r\n'
  const untyped = Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      data(socket) {
        socket.write(head)
        socket.write(jpeg)
        socket.end()
      },
    },
  })
  try {
    const src = `http://127.0.0.1:${untyped.port}/untyped.jpg`
    expect(await formatOf(src)).toEqual({ bytes: 'jpeg', mime: undefined })
    expect(await modernImages([visitOf(src, 'image/webp')], {} as Context)).toMatchObject({ state: 'pass' })
  } finally {
    untyped.stop(true)
  }
})
