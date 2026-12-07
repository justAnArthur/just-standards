import { afterAll, describe, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import notFound from './check.ts'

// What the server answers for an unknown path.
let answer: 'branded' | 'locale' | 'soft' | 'empty' | 'crash' | 'json' | 'redirect-home' | 'bare' | 'hidden' | 'top-only' = 'branded'
const server = Bun.serve({
  port: 0,
  fetch(request): Response {
    const { pathname } = new URL(request.url)
    const html = (body: string, status = 404) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
    if (pathname === '/' || pathname === '/shop/') return html('<h1>Acme</h1>', 200)
    const message = '<h1>Page not found</h1><p>The page you asked for is not here.</p>'
    if (answer === 'branded') return html(`${message}<a href="/">Home</a>`)
    if (answer === 'locale') return html(`<h1>Stránka sa nenašla</h1><p>Táto stránka tu nie je.</p><a href="http://localhost:${server.port}/shop/sk">Domov</a>`)
    if (answer === 'bare') return html('<a href="/">x</a>')
    if (answer === 'hidden') return html(`${message}<div hidden><a href="/">Home</a></div>`)
    if (answer === 'top-only') return pathname.split('/').length > 2 ? html('<h1>Acme</h1>', 200) : html(`${message}<a href="/">Home</a>`)
    if (answer === 'soft') return html('<h1>Acme</h1>', 200)
    if (answer === 'empty') return html('<html><head><script>render()</script></head><body></body></html>')
    if (answer === 'crash') return html('oops', 500)
    if (answer === 'redirect-home') return Response.redirect('/', 302)
    return Response.json({ error: 'not found' }, { status: 404 })
  },
})
afterAll(() => server.stop(true))

const check = (path = '/') => notFound({ asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}${path}` } } as Context)

describe('not-found', () => {
  test('passes a 404 HTML page that links home', async () => {
    answer = 'branded'
    expect((await check()).state).toBe('pass')
  })

  test('accepts a link to a locale home under the site path', async () => {
    answer = 'locale'
    expect((await check('/shop/')).state).toBe('pass')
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
    expect(outcome.evidence).toContain('answered 500, expected 404')
  })

  test('fails a 404 that is not an HTML page, or links nowhere', async () => {
    answer = 'json'
    expect((await check()).evidence).toContain('not an HTML page')
    answer = 'empty'
    const outcome = await check()
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('no visible link to the home page (0 links): its body is empty as served')
  })

  test('junk: a 404 that is a bare link home, a hidden link, or a 404 only at the top level fails', async () => {
    answer = 'bare'
    expect(await check()).toMatchObject({ state: 'fail', evidence: expect.stringContaining('says nothing else') })
    answer = 'hidden'
    expect(await check()).toMatchObject({ state: 'fail', evidence: expect.stringContaining('no visible link to the home page') })
    answer = 'top-only'
    const outcome = await check()
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/__standards/404-check/')
    expect(outcome.evidence).toContain('a soft 404')
  })
})
