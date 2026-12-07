import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

setDefaultTimeout(90_000)
const available = await browserAvailable('performance/modern-images')

// a real 1×1 WebP, shown at 300 px: modern and not oversized; and the brand PNG, 1024×1024
const webp = Uint8Array.fromBase64('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==')
const png = await Bun.file(`${import.meta.dir}/../../../../.github/assets/brand/icon-1024.png`).bytes()
const image = (bytes: Uint8Array, type: string) => () => new Response(bytes, { headers: { 'content-type': type } })
const shown = (src: string) => html(`<main><h1>Cars</h1><img src="${src}" alt="A car" style="width:300px;height:300px"></main>`)

const pages = (fleet: string) => ({ '/': shown('/hero.webp'), '/fleet': shown(fleet), '/places': shown('/hero.webp'), '/hero.webp': image(webp, 'image/webp') })
// the cheap fix: the PNG renamed and served as image/webp, on a page behind the home page
const junk = serve({ ...pages('/car.webp'), '/car.webp': image(png, 'image/webp') })
const good = serve(pages('/hero.webp'))
afterAll(async () => {
  junk.stop()
  good.stop()
  await closeBrowser()
})

describe.skipIf(!available)('modern-images', () => {
  test('junk: a PNG served as image/webp on an inner page fails, by its bytes', async () => {
    const outcome = await checkItem('performance/modern-images', junk.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/car.webp (png, served as image/webp)')
  })
  test('WebP images on every page pass', async () => {
    expect(await checkItem('performance/modern-images', good.url('/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('content images on 3 pages, all AVIF, WebP or SVG'),
    })
  })
})
