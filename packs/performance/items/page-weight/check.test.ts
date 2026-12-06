import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

setDefaultTimeout(60_000)
const available = await browserAvailable('performance/page-weight')

// the brand icon, 1024 px and over 400 KB: five of them are a heavy gallery
const png = await Bun.file(`${import.meta.dir}/../../../../.github/assets/brand/icon-1024.png`).bytes()
const gallery = [1, 2, 3, 4, 5].map(n => `<img src="/g${n}.png" loading="lazy" alt="Car ${n}" width="300" height="300">`).join('')
const images = Object.fromEntries([1, 2, 3, 4, 5].map(n => [`/g${n}.png`, () => new Response(png, { headers: { 'content-type': 'image/png' } })]))
const site = serve({
  '/light/': html('<main><h1>Light</h1></main>'),
  // the cheap fix: the heavy gallery made lazy, so it loads only once the visitor scrolls
  '/lazy/': html(`<main><h1>Gallery</h1><div style="height:3000px"></div>${gallery}</main>`),
  ...images,
  '/heavy/': html('<main><h1>Heavy</h1></main><script src="/heavy.js"></script>'),
  '/heavy.js': () =>
    new Response(`/*${Array.from({ length: 450 * 1024 }, (_, i) => String.fromCharCode(33 + ((i * 7919) % 90))).join('')}*/`, {
      headers: { 'content-type': 'text/javascript' },
    }),
})
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('page-weight', () => {
  test('a light page passes with its numbers', async () => {
    expect(await checkItem('performance/page-weight', site.url('/light/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringMatching(/^\/light\/: \d+ KB transferred, JS 0 KB/),
    })
  })
  test('junk: a lazy image below the fold still counts once the page is scrolled', async () => {
    const outcome = await checkItem('performance/page-weight', site.url('/lazy/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toMatch(/over 1500 KB \(heaviest: \/g\d\.png 4\d\d KB/)
  })
  test('fails over 400 KB of script and names the heaviest file', async () => {
    const outcome = await checkItem('performance/page-weight', site.url('/heavy/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toMatch(/JS 4\d\d KB, over 400 KB \(heaviest: \/heavy\.js 4\d\d KB/)
  })
})
