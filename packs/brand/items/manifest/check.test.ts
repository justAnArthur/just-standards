import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import manifest, { colourKey, iconProblem, manifestProblems, themeProblems } from './check.ts'

/** The header of a PNG of `width`×`height`: enough for the format and the size to decode. */
function pngOf(width: number, height = width) {
  const bytes = new Uint8Array(33)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  bytes.set([8, 6, 0, 0, 0], 24)
  return bytes
}
const png = (size: number) => () => new Response(pngOf(size), { headers: { 'content-type': 'image/png' } })
const json = (body: unknown) => () => Response.json(body, { headers: { 'content-type': 'application/manifest+json' } })
const full = {
  name: 'Acme',
  start_url: '/',
  theme_color: '#30296C',
  background_color: '#ffffff',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
  ],
}
const head = '<link rel="manifest" href="/site.webmanifest"><meta name="theme-color" content="#30296c">'
const good = site({ '/': html(head), '/site.webmanifest': json(full), '/icon-192.png': png(192), '/icon-512.png': png(512) })
const missingIcon = site({
  '/': html('<link rel="manifest" href="/m.json"><meta name="theme-color" content="#30296C">'),
  '/m.json': json(full),
  '/icon-192.png': png(192),
})
const none = site({ '/': html('<title>Acme</title>') })
const broken = site({ '/': html('<link rel="manifest" href="/m.json">'), '/m.json': html('soft 404') })
// the cheapest hack: icons claimed at 192 and 512 in the JSON, each a 1×1 PNG; theme-color a word that is no colour
const junk = site({
  '/': html('<link rel="manifest" href="/site.webmanifest"><meta name="theme-color" content="brand">'),
  '/site.webmanifest': json(full),
  '/icon-192.png': png(1),
  '/icon-512.png': () => new Response('<!doctype html><p>not found</p>', { headers: { 'content-type': 'image/png' } }),
})
afterAll(() => [good, missingIcon, none, broken, junk].forEach(s => s.server.stop(true)))

describe('the rules', () => {
  test('what a manifest needs', () => {
    expect(manifestProblems(full)).toEqual([])
    expect(manifestProblems({ short_name: 'A', icons: [{ src: '/a.png', sizes: '192x192 512x512', purpose: 'maskable' }] })).toEqual([
      'no start_url',
      'no theme_color',
      'no background_color',
    ])
    expect(manifestProblems({ ...full, icons: [{ src: '/logo.svg', sizes: 'any', type: 'image/svg+xml' }] })).toEqual([])
    expect(manifestProblems({ ...full, icons: [{ src: '/a.png', sizes: '180x180' }] })).toEqual(['no 192×192 icon', 'no 512×512 icon'])
    expect(manifestProblems({ ...full, theme_color: 'white', background_color: 'RebeccaPurple' })).toEqual([])
    expect(manifestProblems({ ...full, name: undefined, short_name: undefined })).toEqual(['no name or short_name'])
    expect(manifestProblems({ ...full, theme_color: 'brand-blue' })).toEqual(['theme_color "brand-blue" is not a colour'])
  })

  test('theme-color: a colour code, the manifest one; a dark variant may differ', () => {
    expect(themeProblems([{ content: '#30296c' }, { content: '#000', media: '(prefers-color-scheme: dark)' }], '#30296C')).toEqual([])
    expect(themeProblems([], '#30296C')).toEqual(['the home page has no <meta name="theme-color">'])
    expect(themeProblems([{ content: '#ff0000' }], '#30296C')).toEqual(['<meta name="theme-color"> #ff0000 is not the manifest\'s theme_color #30296C'])
    expect(colourKey('#ABC')).toBe('#aabbcc')
    expect(themeProblems([{ content: 'white' }], '#ffffff')).toEqual([])
    expect(themeProblems([{ content: 'navy' }], 'white')).toEqual(['<meta name="theme-color"> navy is not the manifest\'s theme_color white'])
  })

  test('theme-color: a named colour is compared with a code by its value', () => {
    expect(themeProblems([{ content: 'navy' }], '#ffffff')).toEqual(['<meta name="theme-color"> navy is not the manifest\'s theme_color #ffffff'])
    expect(themeProblems([{ content: '#FFF' }], 'Navy')).toEqual(['<meta name="theme-color"> #FFF is not the manifest\'s theme_color Navy'])
    expect(themeProblems([{ content: 'navy' }], '#000080')).toEqual([])
    expect(themeProblems([{ content: 'WHITE' }], 'rgb(255, 255, 255)')).toEqual([])
    expect(themeProblems([{ content: '#ffffffff' }], 'white')).toEqual([])
    // hsl() against a code needs colour maths: not compared
    expect(themeProblems([{ content: 'hsl(0 0% 100%)' }], '#000000')).toEqual([])
  })

  test('icons by their decoded pixels', () => {
    expect(iconProblem(pngOf(512), 512)).toBeUndefined()
    expect(iconProblem(pngOf(180), 192)).toBe('is 180×180, not 192×192')
    expect(iconProblem(pngOf(512, 256), 192)).toBe('is 512×256, not square')
    expect(iconProblem(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>'), 0)).toBeUndefined()
  })
})

test('a complete manifest whose icons decode at size, with the same theme-color on the page, passes', async () => {
  const outcome = await manifest(good.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('"Acme", start_url /, theme #30296C (and the page\'s theme-color), 192 and 512 px icons decoded at size')
})

test('a missing link, a non-JSON manifest and an icon that 404s fail', async () => {
  expect((await manifest(none.ctx())).evidence).toBe('the home page has no <link rel="manifest">')
  expect((await manifest(broken.ctx())).evidence).toContain('is not JSON')
  expect((await manifest(missingIcon.ctx())).evidence).toContain('the 512×512 icon http://localhost:')
})

test('junk: icons only claimed at size (a 1×1 PNG, an HTML page served as image/png) and a theme-color that is no colour fail', async () => {
  const outcome = await manifest(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('icon-192.png is 1×1, not 192×192')
  expect(outcome.evidence).toContain('icon-512.png is html bytes, not a PNG or WebP')
  expect(outcome.evidence).toContain('<meta name="theme-color"> "brand" is not a colour')
})
