import { afterAll, describe, expect, test } from 'bun:test'
import { imageSize } from 'just-standards/sdk/image'
import { setEnv } from 'just-standards/sdk/testing/repo'
import { html, site } from 'just-standards/sdk/testing/web'
import { files, flat, hex, jpeg, page, png, realPng, webp } from '../../fixture.ts'
import ogImage from './check.ts'

// a page that fails is asked for again after this long
afterAll(setEnv({ STANDARDS_RETRY_MS: '10' }))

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

const good = site({ ...files, '/': page('Acme', '/og/home.png'), '/fleet': page('Fleet', '/og/fleet.jpg'), '/fleet/van': page('Van', '/og/retina.png') })
// a small brochure site with one flat card for every page, a few kilobytes of PNG, and a logo where a card would be
const modest = site({ ...files, '/': page('Acme', '/og/flat.png'), '/fleet': page('Fleet', '/og/flat.png'), '/about': page('About', '/og/logo.png') })
const junkFiles = site({
  ...files,
  '/': page('Acme', '/og/home.png'),
  '/blank': page('Blank', '/og/blank.png'),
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
afterAll(() => [good, modest, solid, junkFiles, missing].forEach(s => s.server.stop(true)))

test('each page with a real picture passes, naming the sizes', async () => {
  expect(await ogImage(good.ctx())).toEqual({
    state: 'pass',
    evidence: 'every page has a share picture under 5.0 MB: 1200×630, 1210×640, 2400×1260 (3 pages, 3 images)',
  })
})

test("a flat site-wide card, or a logo, is a picture every platform shows: its shape is sharing/og-image-shape's", async () => {
  expect(realPng(1200, 630, flat).length).toBeLessThan(5_000)
  expect((await ogImage(modest.ctx())).state).toBe('pass')
})

test('junk: a one-colour PNG fails by its pixels, whatever its size', async () => {
  const outcome = await ogImage(solid.ctx())
  expect(outcome.evidence).toContain('/og/solid.png is 1200×630 PNG of one colour (100.0% of its pixels)')
})

test('junk: a blank placeholder, a huge file, HTML served as image/png, SVG and a 404 fail', async () => {
  const outcome = await ogImage(junkFiles.ctx())
  expect(outcome.state).toBe('fail')
  const evidence = outcome.evidence.replaceAll(junkFiles.url, '')
  for (const part of [
    '/og/blank.png is 1200×630 PNG in 1033 bytes: a blank or one-colour placeholder, not a card (on /blank)',
    '/og/huge.png is over 5.0 MB',
    '/og/fake.png (image/png) is not a PNG, JPEG, WebP or GIF by its bytes',
    '/og/card.svg (image/svg+xml) is not a PNG, JPEG, WebP or GIF',
  ])
    expect(evidence).toContain(part)
  expect(evidence).toContain('/og/gone.png answered 404 (on /gone)')
})

test("an image answering 403 to the checker isn't judged but left to a person: the platforms' crawlers may get it", async () => {
  const walled = site({
    ...files,
    '/': page('Acme', '/og/home.png'),
    '/menu': page('Menu', '/og/walled.png'),
    '/og/walled.png': () => new Response('forbidden', { status: 403 }),
  })
  const outcome = await ogImage(walled.ctx())
  walled.server.stop(true)
  expect(outcome.state).toBe('manual')
  expect(outcome.evidence).toContain('/og/walled.png answered 403 to the checker')
  expect(outcome.evidence).not.toContain('every page has a share picture')
  expect(outcome.evidence).toContain('every picture read is one platforms show')
})

test('no og:image, or a relative one, fails', async () => {
  const outcome = await ogImage(missing.ctx())
  expect(outcome.evidence).toContain('/none: no og:image')
  expect(outcome.evidence).toContain('/relative: og:image "/og/home.png" is not an absolute URL')
})
