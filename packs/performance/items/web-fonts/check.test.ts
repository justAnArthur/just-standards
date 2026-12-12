import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import { fontFormat } from './check.ts'

setDefaultTimeout(60_000)
const available = await browserAvailable('performance/web-fonts')

// a real WOFF2 (Inter's Vietnamese subset, SIL Open Font License, from @fontsource-variable/inter), so the face loads
const woff2 = await Bun.file(`${import.meta.dir}/inter-subset.woff2`).bytes()
// a font file's first bytes are its format; the browser drops a file that isn't a real font, but the check still reads it
const ttf = new Uint8Array([0, 1, 0, 0, 0, 16, 0, 128])
const font = (bytes: Uint8Array, type: string) => () => new Response(bytes, { headers: { 'content-type': type } })
const face = (file: string, display?: string) =>
  `<style>@font-face{font-family:Brand;src:url(${file}) format("woff2");${display ? `font-display:${display};` : ''}}body{font-family:Brand,sans-serif}</style>`
const site = serve({
  '/': html('<main><h1>Cars</h1></main>', face('/brand.woff2', 'swap')),
  '/block/': html('<main><h1>Cars</h1></main>', face('/brand.woff2')),
  // next/font's fallback face: a local font with metric overrides, nothing downloaded, no font-display needed
  '/fallback/': html(
    '<main><h1>Cars</h1></main>',
    `${face('/brand.woff2', 'swap')}<style>@font-face{font-family:"Brand Fallback";src:local("Arial");size-adjust:105%}h1{font-family:Brand,"Brand Fallback"}</style>`,
  ),
  // the cheap fix: font-display set, but the file is still a TTF behind a .woff2 name and type
  '/renamed/': html('<main><h1>Cars</h1></main>', face('/renamed.woff2', 'swap')),
  '/none/': html('<main><h1>Cars</h1></main>'),
  // the browser gets the font; the checker, asking again, is rate-limited by the firewall
  '/guarded/': html('<main><h1>Cars</h1></main>', face('/guarded.woff2', 'swap')),
  // a 200 whose bytes are no font format the check knows
  '/unknown/': html('<main><h1>Cars</h1></main>', face('/unknown.woff2', 'swap')),
  '/brand.woff2': font(woff2, 'font/woff2'),
  '/renamed.woff2': font(ttf, 'font/woff2'),
  '/guarded.woff2': request => (request.headers.get('sec-fetch-dest') === 'font' ? font(woff2, 'font/woff2')() : new Response('slow down', { status: 429 })),
  '/unknown.woff2': font(new TextEncoder().encode('<html>not a font</html>'), 'font/woff2'),
})
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('web-fonts', () => {
  test('a page with no web fonts is not applicable', async () => {
    expect(await checkItem('performance/web-fonts', site.url('/none/'))).toMatchObject({ state: 'na' })
  })
  test('junk: a TTF named .woff2 and served as font/woff2 fails, by its bytes', async () => {
    const outcome = await checkItem('performance/web-fonts', site.url('/renamed/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('not WOFF2: /renamed.woff2 (ttf)')
  })
  test("junk: a font file the check can't read again is couldn't measure, never all WOFF2", async () => {
    expect(await checkItem('performance/web-fonts', site.url('/guarded/'))).toMatchObject({
      state: 'error',
      evidence: expect.stringContaining('1 of 1 font file could not be read again to know its format: /guarded.woff2'),
    })
    expect(await checkItem('performance/web-fonts', site.url('/unknown/'))).toMatchObject({
      state: 'error',
      evidence: expect.stringContaining('/unknown.woff2 (not a font format we know by its first bytes)'),
    })
  })
  test('a WOFF2 file with swap passes; without font-display it fails', async () => {
    expect(await checkItem('performance/web-fonts', site.url('/'))).toMatchObject({ state: 'pass' })
    expect(await checkItem('performance/web-fonts', site.url('/fallback/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('1 font face (Brand)'),
    })
    const outcome = await checkItem('performance/web-fonts', site.url('/block/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('no font-display swap, fallback or optional: Brand (auto)')
  })
})

test('formats by their first bytes', () => {
  expect(fontFormat(woff2)).toBe('woff2')
  expect(fontFormat(ttf)).toBe('ttf')
  expect(fontFormat(new TextEncoder().encode('wOFF'))).toBe('woff')
  expect(fontFormat(new TextEncoder().encode('<htm'))).toBeUndefined()
})
