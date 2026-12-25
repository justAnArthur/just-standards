import { afterAll, describe, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import notFound from './check.ts'

// What the server answers for an unknown path.
let answer:
  'branded' | 'bare-404' | 'forbidden' | 'gone' | 'bad-request' | 'soft' | 'crash' | 'redirect-home' | 'top-only' | 'challenged' | 'walled' | 'depth-3' =
  'branded'
const server = Bun.serve({
  port: 0,
  fetch(request): Response {
    const { pathname } = new URL(request.url)
    const html = (body: string, status = 404, headers: Record<string, string> = {}) =>
      new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } })
    if (answer === 'walled') return html('<h1>403 Forbidden</h1>', 403)
    if (pathname === '/' || pathname === '/shop/') return html('<h1>Acme</h1>', 200)
    if (answer === 'branded') return html('<h1>Page not found</h1><p>The page you asked for is not here.</p><a href="/">Home</a>')
    if (answer === 'bare-404') return Response.json({ error: 'not found' }, { status: 404 })
    if (answer === 'forbidden') return html('<Error>AccessDenied</Error>', 403)
    if (answer === 'gone') return html('<h1>Gone</h1>', 410)
    if (answer === 'bad-request') return html('<h1>No</h1>', 400)
    if (answer === 'top-only') return pathname.split('/').length > 2 ? html('<h1>Acme</h1>', 200) : html('<h1>Not found</h1>')
    if (answer === 'depth-3') return pathname.split('/').length === 4 ? html('<h1>Acme</h1>', 200) : html('<h1>Not found</h1>')
    if (answer === 'soft') return html('<h1>Acme</h1>', 200)
    if (answer === 'crash') return html('oops', 500)
    if (answer === 'challenged') return html('Just a moment…', 403, { 'cf-mitigated': 'challenge' })
    return Response.redirect('/', 302)
  },
})
afterAll(() => server.stop(true))

const check = (path = '/') => notFound({ asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}${path}` } } as Context)

describe('not-found', () => {
  test('passes unknown URLs answering 404, whatever page they show', async () => {
    answer = 'branded'
    expect((await check()).state).toBe('pass')
    answer = 'bare-404'
    expect((await check('/shop/')).state).toBe('pass')
  })

  test('passes another client error, saying 404 is the precise status', async () => {
    answer = 'bad-request'
    const outcome = await check()
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toContain('answers 400, which crawlers treat as missing too')
  })

  test("a refusal of the unknown URL is couldn't measure, never a page that isn't there", async () => {
    answer = 'forbidden'
    const outcome = await check()
    expect(outcome).toMatchObject({ state: 'error', reason: 'refused' })
    expect(outcome.evidence).toContain('403')
  })

  test("the site's own 404 and 410 pass", async () => {
    for (const own of ['branded', 'gone'] as const) {
      answer = own
      expect((await check()).state).toBe('pass')
    }
  })

  test('fails a soft 404, also behind a redirect', async () => {
    answer = 'soft'
    expect((await check()).evidence).toContain('answered 200: a soft 404')
    answer = 'redirect-home'
    const outcome = await check()
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('a soft 404')
    expect(outcome.evidence).toContain('redirected to')
  })

  test('fails a 500 rather than calling it an error', async () => {
    answer = 'crash'
    const outcome = await check()
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('answered 500: a server error')
  })

  test("a firewall's challenge is couldn't measure, never not met", async () => {
    answer = 'challenged'
    const outcome = await check()
    expect(outcome.state).toBe('error')
    expect(outcome.evidence).toContain('cf-mitigated')
  })

  test('junk: a 404 only at the top level while deeper paths answer 200 fails', async () => {
    answer = 'top-only'
    const outcome = await check()
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/__standards/404-check/')
    expect(outcome.evidence).toContain('a soft 404')
  })

  test('a host refusing every URL with 403, the home page too, is an error, never met', async () => {
    answer = 'walled'
    const outcome = await check()
    expect(outcome.state).toBe('error')
    expect(outcome.evidence).toContain('answers 403 too: the host refuses the checker')
  })

  test('fails a soft 404 at one depth only, where the depths either side answer 404', async () => {
    answer = 'depth-3'
    const outcome = await check()
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toMatch(/\/__standards\/404-check\/[0-9a-f]{8} answered 200: a soft 404/)
  })
})
