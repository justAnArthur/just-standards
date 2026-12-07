import { afterAll, expect, test } from 'bun:test'
import { contextOf } from '../../fixture.ts'
import check from './check.ts'

let delay = 0
let slowOrigin = false
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname, search } = new URL(request.url)
    if (pathname === '/old') return Response.redirect('/', 301)
    // a CDN in front: a page it has cached is fast, a query it hasn't seen goes to the slow origin
    await Bun.sleep(search && slowOrigin ? 850 : delay)
    return new Response('<html></html>')
  },
})
afterAll(() => server.stop(true))
const url = `http://localhost:${server.port}/`

test('a fast page passes with the median of three', async () => {
  delay = 0
  expect(await check(contextOf({ url }))).toEqual({
    state: 'pass',
    evidence: expect.stringMatching(/^http:\/\/localhost:\d+\/: first byte after median \d+ ms of \d+, \d+, \d+ ms; \d+ ms uncached/),
  })
})

test('a slow page fails, and a redirect is followed and named', async () => {
  delay = 850
  const outcome = await check(contextOf({ url: `${url}old` }))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(`(from ${url}old)`)
  expect(outcome.evidence).toContain('over 800 ms')
})

test('junk: a CDN-cached home page does not hide a slow origin', async () => {
  delay = 0
  slowOrigin = true
  const outcome = await check(contextOf({ url }))
  slowOrigin = false
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('the cache hides a slow origin')
})
