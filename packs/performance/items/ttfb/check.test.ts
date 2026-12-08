import { afterAll, expect, test } from 'bun:test'
import { contextOf } from '../../fixture.ts'
import check, { cacheOf } from './check.ts'

let delay = 0
let slowOrigin = false
/** The CDN answers a query it hasn't seen from its cache anyway (it ignores the query), instead of going to the origin. */
let ignoresQuery = false
/** The first request after a while is slow: a cold edge cache or a function's cold start. */
let coldStart = 0
let served = 0
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname, search } = new URL(request.url)
    if (pathname === '/old') return Response.redirect('/', 301)
    served++
    const missed = !!search && !ignoresQuery
    // a CDN in front: a page it has cached is fast, a query it hasn't seen goes to the slow origin
    await Bun.sleep(coldStart && served === 1 ? coldStart : missed && slowOrigin ? 850 : delay)
    return new Response('<html></html>', { headers: { 'x-vercel-cache': missed ? 'MISS' : 'HIT', 'x-vercel-id': 'fra1::iad1::abcde-123', age: '5' } })
  },
})
afterAll(() => server.stop(true))
const url = `http://localhost:${server.port}/`

test('a fast page passes with the median of three after a warm-up, naming how the CDN answered', async () => {
  delay = 0
  const outcome = await check(contextOf({ url }))
  expect(outcome).toEqual({
    state: 'pass',
    evidence: expect.stringMatching(
      /^http:\/\/localhost:\d+\/: first byte after median \d+ ms of \d+, \d+, \d+ ms after a warm-up \(x-vercel-cache: HIT, age 5, x-vercel-id fra1::iad1\); \d+ ms uncached \(x-vercel-cache: MISS/,
    ),
  })
})

test('a slow page fails, and a redirect is followed and named', async () => {
  delay = 850
  const outcome = await check(contextOf({ url: `${url}old` }))
  delay = 0
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(`(from ${url}old)`)
  expect(outcome.evidence).toContain('over 800 ms')
})

test('the warm-up takes the cold start: one slow first answer does not fail the page', async () => {
  served = 0
  coldStart = 2000
  const outcome = await check(contextOf({ url }))
  coldStart = 0
  expect(outcome.state).toBe('pass')
  expect(served).toBe(5) // the warm-up, three timed, the busted one
})

test('a query the CDN still answers from its cache is called cache-busted (still HIT), never uncached', async () => {
  ignoresQuery = true
  const outcome = await check(contextOf({ url }))
  ignoresQuery = false
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toMatch(/; \d+ ms cache-busted \(still HIT\) \(x-vercel-cache: HIT/)
  expect(outcome.evidence).not.toContain('uncached')
})

test('cacheOf reads Vercel, Cloudflare and generic CDN headers, and says when there are none', () => {
  expect(cacheOf(new Headers({ 'cf-cache-status': 'DYNAMIC', age: '0' }))).toEqual({ cache: 'DYNAMIC', shown: 'cf-cache-status: DYNAMIC, age 0' })
  expect(cacheOf(new Headers({ 'x-cache': 'Hit from cloudfront' }))).toEqual({ cache: 'HIT', shown: 'x-cache: HIT' })
  expect(cacheOf(new Headers())).toEqual({ shown: 'no cache header' })
})

test('junk: a CDN-cached home page does not hide a slow origin', async () => {
  slowOrigin = true
  const outcome = await check(contextOf({ url }))
  slowOrigin = false
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('uncached')
  expect(outcome.evidence).toContain('the cache hides a slow origin')
})
