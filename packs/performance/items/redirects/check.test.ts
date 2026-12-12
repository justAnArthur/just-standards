import { afterAll, expect, test } from 'bun:test'
import { contextOf } from '../../fixture.ts'
import check, { otherHost } from './check.ts'

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/' || pathname === '/en/') return new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
    if (pathname === '/one') return Response.redirect('/en/', 301)
    // the cheap fix: each step a 301, but one after another
    if (pathname === '/a') return Response.redirect('/en', 301)
    if (pathname === '/en') return Response.redirect('/en/', 308)
    if (pathname === '/challenged')
      return new Response('<html><title>Security Verification</title></html>', {
        status: 403,
        headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' },
      })
    if (pathname === '/loop') return Response.redirect('/loop', 302)
    return new Response('no', { status: 404 })
  },
})
afterAll(() => server.stop(true))
const url = (path: string) => `http://localhost:${server.port}${path}`

test('a page that answers itself passes', async () => {
  expect(await check(contextOf({ url: url('/') }))).toEqual({ state: 'pass', evidence: `at most one redirect: ${url('/')} answers 200 itself` })
})

test('one redirect straight to the page passes', async () => {
  expect(await check(contextOf({ url: url('/one') }))).toEqual({ state: 'pass', evidence: `at most one redirect: ${url('/one')} → ${url('/en/')}` })
})

test('junk: two permanent redirects in a row fail, though each is a 301 or 308', async () => {
  const outcome = await check(contextOf({ url: url('/a') }))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(`2 redirects, ${url('/a')} → ${url('/en')} → ${url('/en/')}`)
})

test('a loop fails', async () => {
  expect(await check(contextOf({ url: url('/loop') }))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('redirects more than 10 times') })
})

test('the other host is www added or taken away; none for localhost or an IP', () => {
  expect(otherHost('https://example.com/')).toBe('https://www.example.com/')
  expect(otherHost('https://www.example.sk/en')).toBe('https://example.sk/en')
  expect(otherHost('http://localhost:3000/')).toBeUndefined()
  expect(otherHost('http://127.0.0.1/')).toBeUndefined()
})

test("a firewall's challenge is couldn't measure, never not met", async () => {
  expect(await check(contextOf({ url: url('/challenged') }))).toMatchObject({ state: 'error', evidence: expect.stringContaining('cf-mitigated: challenge') })
})
