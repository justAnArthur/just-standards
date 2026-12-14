import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'

import icons from './check.ts'

/** A PNG of `size`×`size`, padded past the 100-byte floor like a real icon. */
function pngOf(size: number) {
  const bytes = new Uint8Array(160)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, size)
  view.setUint32(20, size)
  bytes.set([8, 6, 0, 0, 0], 24)
  return bytes
}
const png = (size: number) => () => new Response(pngOf(size), { headers: { 'content-type': 'image/png' } })
const svg = () =>
  new Response(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#30296c"/><path d="M8 16h16"/></svg>`, {
    headers: { 'content-type': 'image/svg+xml' },
  })
const links =
  '<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="icon" href="/icon-48.png" sizes="48x48"><link rel="apple-touch-icon" href="/apple-icon.png">'

const good = site({ '/': html(links), '/icon.svg': svg, '/icon-48.png': png(48), '/apple-icon.png': png(180) })
// the cheapest hacks: icon links that answer 200 with the site's HTML, and a 1×1 touch icon
const junk = site({
  '/': html(links),
  '/icon.svg': () =>
    new Response(html('<title>Acme</title>', '<h1>Acme car rental</h1><p>The home page, served for every path the router does not know.</p>'), {
      headers: { 'content-type': 'image/svg+xml' },
    }),
  '/icon-48.png': png(48),
  '/apple-icon.png': png(1),
})
const missing = site({ '/': html('<link rel="icon" href="/icon.svg">'), '/icon.svg': svg })
// no touch icon link, and the icon at the root, where Safari looks for one
const root = site({ '/': html('<link rel="icon" href="/icon.svg">'), '/icon.svg': svg, '/apple-touch-icon.png': png(180) })
// an icon on a host that doesn't answer: nothing was read, so nothing is met or not met
const unreachable = site({
  '/': html('<link rel="icon" href="/icon.svg"><link rel="apple-touch-icon" href="http://127.0.0.1:1/apple-icon.png">'),
  '/icon.svg': svg,
})
afterAll(() => [good, junk, missing, root, unreachable].forEach(s => s.server.stop(true)))

test('favicons that are images and a 180×180 touch icon pass', async () => {
  expect(await icons(good.ctx())).toMatchObject({ state: 'pass' })
})

test('junk: an HTML page behind an icon link, and a 1×1 touch icon, fail', async () => {
  const outcome = await icons(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('icon.svg is html by its bytes, not an image')
})

test('junk: a 1×1 touch icon fails on its own', async () => {
  const one = site({ '/': html(links), '/icon.svg': svg, '/icon-48.png': png(48), '/apple-icon.png': png(1) })
  try {
    const outcome = await icons(one.ctx())
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('apple-icon.png is 1×1, under 180×180')
  } finally {
    one.server.stop(true)
  }
})

test('no touch icon, neither linked nor at the root, fails', async () => {
  const outcome = await icons(missing.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('apple-touch-icon.png answered 404')
})

test('without a link, a touch icon at the root, where Safari looks, passes', async () => {
  const outcome = await icons(root.ctx())
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('(at the root, no link)')
})

test("an icon whose host doesn't answer is couldn't measure, never not met", async () => {
  const outcome = await icons(unreachable.ctx())
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain('http://127.0.0.1:1/apple-icon.png did not respond')
})
