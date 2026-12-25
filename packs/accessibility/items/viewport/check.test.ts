import { afterAll, describe, expect, test } from 'bun:test'
import { setEnv } from 'just-standards/sdk/testing/repo'
import { html, site } from 'just-standards/sdk/testing/web'
import { manualOf } from '../../manual.ts'
import viewport from './check.ts'

// a page that fails is asked for again after this long
afterAll(setEnv({ STANDARDS_RETRY_MS: '10' }))

const meta = (content: string) => html(`<meta name="viewport" content="${content}">`)
const pages: Record<string, string> = {
  ok: 'width=device-width, initial-scale=1',
  zoomable: 'width=device-width, initial-scale=1.0, maximum-scale=5',
  capped: 'width=device-width, initial-scale=1, maximum-scale=1',
  cappedDecimal: 'width=device-width,maximum-scale=1.0',
  noScale: 'width=device-width, user-scalable=no',
  fixed: 'width=1024',
  shrunk: 'width=device-width, initial-scale=0.1',
}
const servers = Object.fromEntries(Object.entries(pages).map(([name, content]) => [name, site({ '/': meta(content) })]))
// the home page is right, an inner page turns zoom off
const innerOnly = site({ '/': meta(pages.ok as string), '/booking': meta(pages.noScale as string) })
// two tags: a clean one doesn't hide a bad one
const doubled = site({ '/': html(`<meta name="viewport" content="${pages.ok}"><meta name="viewport" content="${pages.capped}">`) })
// dynamic serving: a desktop browser (and the crawl) gets HTML without the tag, a phone gets it
const phoneOnly = (_origin: string, request: Request) =>
  /Mobile/.test(request.headers.get('user-agent') ?? '') ? meta(pages.ok as string) : html('<title>Desktop</title>')
const dynamic = site({ '/': phoneOnly, '/fleet': phoneOnly })
// a sitemap entry that no longer exists is a broken link, not a page that fails to fit the phone
const stale = site({ '/': meta(pages.ok as string), '/old': () => new Response('gone', { status: 404 }) })
// one page answers the crawl but refuses the phone: nothing can be said of it, so the site can't pass on the rest
const phoneRefused = (_origin: string, request: Request) =>
  /Mobile/.test(request.headers.get('user-agent') ?? '') ? new Response('denied', { status: 403 }) : meta(pages.ok as string)
const partly = site({ '/': meta(pages.ok as string), '/booking': phoneRefused })
// a firewall that turns the checker away: nothing was read
const refused = site({ '/': () => new Response('denied', { status: 403 }) })
// a phone is handed a challenge under a 200: its page says nothing about the site's viewport
const phoneChallenged = (_origin: string, request: Request) =>
  /Mobile/.test(request.headers.get('user-agent') ?? '')
    ? new Response(html('<title>Just a moment</title>'), { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } })
    : meta(pages.ok as string)
const walled = site({ '/': meta(pages.ok as string), '/booking': phoneChallenged })
afterAll(() => walled.server.stop(true))
afterAll(() => [...Object.values(servers), innerOnly, doubled, dynamic, stale, refused, partly].forEach(s => s.server.stop(true)))
const state = async (name: string) => (await viewport((servers[name] as ReturnType<typeof site>).ctx())).state

test('device width, zoom allowed', async () => {
  expect(await state('ok')).toBe('pass')
  expect(await state('zoomable')).toBe('pass')
})

test('zoom turned off or capped at 1, or a fixed width, fail', async () => {
  for (const name of ['capped', 'cappedDecimal', 'noScale', 'fixed']) expect([name, await state(name)]).toEqual([name, 'fail'])
})

test('junk: width=device-width beside a bogus initial-scale=0.1 fails', async () => {
  expect(await state('shrunk')).toBe('fail')
})

test('junk: a right viewport on the home page alone fails on the inner page', async () => {
  expect(await viewport(innerOnly.ctx())).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('/booking'),
    pages: [new URL('/booking', innerOnly.url).href],
  })
})

test('junk: a second, clean viewport tag does not hide one that turns zoom off', async () => {
  expect((await viewport(doubled.ctx())).state).toBe('fail')
})

test('a site that serves phones their own HTML is read as a phone gets it', async () => {
  expect(await viewport(dynamic.ctx())).toMatchObject({ state: 'pass', evidence: expect.stringContaining('read as a phone') })
})

test('a sitemap page answering 404 is not read, and does not fail the item', async () => {
  expect(await viewport(stale.ctx())).toMatchObject({ state: 'pass', evidence: expect.stringContaining('1 pages read as a phone') })
})

test('a firewall turning the checker away is an error, never a pass or a fail', async () => {
  expect((await viewport(refused.ctx())).state).toBe('error')
})

test('junk: a page a phone could not read is not a pass on the pages that could be read', async () => {
  expect(await viewport(partly.ctx())).toMatchObject({ state: 'error', evidence: expect.stringContaining('/booking (403 to a phone)') })
})

describe('manual', () => {
  test('a met result still lists what a person checks: text-only zoom', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('text-only zoom')]))
  })
})

test("a challenge under a 200 to the phone is couldn't measure, never a page without a viewport", async () => {
  expect(await viewport(walled.ctx())).toMatchObject({ state: 'error', reason: 'refused' })
})
