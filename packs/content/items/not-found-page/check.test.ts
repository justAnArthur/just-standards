import { afterAll, describe, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import notFoundPage from './check.ts'

// What the server answers for an unknown path.
let answer: 'branded' | 'locale' | 'soft' | 'empty' | 'json' | 'bare' | 'hidden' | 'blank' | 'menu' | 'forbidden' = 'branded'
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
    if (answer === 'soft') return html('<h1>Acme</h1>', 200)
    if (answer === 'menu')
      // dennikn.sk's 404: most-read articles, each linked by its photo (the title as alt text) and by its title
      return html(
        `<h1>Sorry, this page is gone</h1><a href="/">Home</a>${'<a href="/a"><img src="/a.jpg" alt="Why the coalition passed the law overnight"></a><a href="/a">Why the coalition passed the law overnight</a>'.repeat(3)}`,
      )
    if (answer === 'forbidden') return html(`${message}<a href="/">Home</a>`, 403)
    if (answer === 'blank') return html('<html><body></body></html>')
    if (answer === 'empty') return html('<html><head><script>render()</script></head><body></body></html>')
    return Response.json({ error: 'not found' }, { status: 404 })
  },
})
afterAll(() => server.stop(true))

const check = (path = '/') => notFoundPage({ asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}${path}` } } as Context)

describe('not-found-page', () => {
  test('passes a 404 HTML page that says so and links home', async () => {
    answer = 'branded'
    expect((await check()).state).toBe('pass')
  })

  test('reads the words outside the links, not the words of every link taken from all the words (alt text counts as a link text)', async () => {
    answer = 'menu'
    expect((await check()).state).toBe('pass')
  })

  test("a refused unknown URL is couldn't measure: what it shows is not the site's 404 page", async () => {
    answer = 'forbidden'
    expect(await check()).toMatchObject({ state: 'error', reason: 'refused' })
  })

  test('accepts a link to a locale home under the site path', async () => {
    answer = 'locale'
    expect((await check('/shop/')).state).toBe('pass')
  })

  test('is not applicable when unknown URLs answer 200: the status is content/not-found', async () => {
    answer = 'soft'
    const outcome = await check()
    expect(outcome.state).toBe('na')
    expect(outcome.evidence).toContain('content/not-found')
  })

  test('fails a 404 that is not an HTML page, or links nowhere', async () => {
    answer = 'json'
    expect((await check()).evidence).toContain('not an HTML page')
    answer = 'blank'
    const outcome = await check()
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('no visible link to the home page (0 links)')
  })

  test("a 404 drawn only by JavaScript can't be read as served: an error, never met or not met", async () => {
    answer = 'empty'
    const outcome = await check()
    expect(outcome.state).toBe('error')
    expect(outcome.evidence).toContain("empty body that JavaScript fills in: what a visitor sees there can't be read without a browser")
  })

  test('junk: a 404 that is a bare link home or a hidden link fails', async () => {
    answer = 'bare'
    expect(await check()).toMatchObject({ state: 'fail', evidence: expect.stringContaining('says nothing else') })
    answer = 'hidden'
    expect(await check()).toMatchObject({ state: 'fail', evidence: expect.stringContaining('no visible link to the home page') })
  })
})
