import { afterAll, expect, test } from 'bun:test'
import { contextOf } from '../../fixture.ts'
import check from './check.ts'

const filler = `<p>${'text '.repeat(400)}</p>`
const pages: Record<string, string> = {
  '/good': `<html><head><link rel="stylesheet" href="/_next/static/css/a1b2c3d4.css"><script src="/_next/static/chunks/main-0f1e2d3c.js"></script></head><body>${filler}<img src="https://cdn.other.test/x-12345678.png"><link rel="apple-touch-icon" href="/icons/apple-touch-icon-180x180.png"><img src="/og-1200x630.png"></body></html>`,
  '/plain': `<html><head><script src="/app.js"></script><link rel="stylesheet" href="/style.css"></head><body>${filler}</body></html>`,
  '/minute': `<html><head><script src="/_next/static/chunks/app-9a8b7c6d.js"></script></head><body>${filler}</body></html>`,
  '/raw': `<html><head><script src="/_next/static/chunks/big-5e4d3c2b.js"></script></head><body>${filler}</body></html>`,
  '/bad': `<html><head><script src="/assets/index-BkXaQzfq.js"></script><link href="/assets/tailwind.css" rel="stylesheet"></head><body>${filler}</body></html>`,
}
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url)
    // the cheap fix: `immutable` on a response that is fresh for a minute
    if (pathname === '/_next/static/chunks/app-9a8b7c6d.js') return new Response('x', { headers: { 'cache-control': 'public, max-age=60, immutable' } })
    // cached right, but 20 KB of script sent as is
    if (pathname === '/_next/static/chunks/big-5e4d3c2b.js')
      return new Response('let a = 1;\n'.repeat(2000), {
        headers: { 'cache-control': 'public, max-age=31536000, immutable', 'content-type': 'text/javascript' },
      })
    if (pathname.startsWith('/_next/static/')) return new Response('x', { headers: { 'cache-control': 'public, max-age=31536000, immutable' } })
    if (pathname === '/app.js' || pathname === '/style.css') return new Response('x')
    if (pathname === '/assets/index-BkXaQzfq.js') return new Response('x', { headers: { 'cache-control': 'public, max-age=3600' } })
    if (pathname === '/challenged')
      return new Response('<html><title>Security Verification</title></html>', {
        status: 403,
        headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' },
      })
    const html = pages[pathname]
    if (!html) return new Response('no', { status: 404 })
    if (pathname === '/bad') return new Response(html, { headers: { 'content-type': 'text/html' } })
    return new Response(Bun.gzipSync(html), { headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' } })
  },
})
afterAll(() => server.stop(true))
const url = (path: string) => `http://localhost:${server.port}${path}`

test('compressed HTML and immutable hashed assets pass; other hosts and sizes in a name (180x180) are not sampled', async () => {
  expect(await check(contextOf({ url: url('/good') }))).toEqual({
    state: 'pass',
    evidence: `${url('/good')}: HTML gzip; 2 hashed assets immutable or cached a year; scripts and stylesheets compressed`,
  })
})

test('uncompressed HTML and a hashed asset cached for an hour fail; an unhashed name is not sampled', async () => {
  const outcome = await check(contextOf({ url: url('/bad') }))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('the HTML is sent uncompressed')
  expect(outcome.evidence).toContain('1 of 1 hashed assets aren\'t cached for a year: /assets/index-BkXaQzfq.js: Cache-Control "public, max-age=3600"')
})

test('junk: unhashed scripts and stylesheets with no cache and no validator fail, though no hashed asset is referenced', async () => {
  const outcome = await check(contextOf({ url: url('/plain') }))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(
    '2 of 2 unhashed scripts and stylesheets are downloaded again on every visit: /app.js: neither cached (no Cache-Control) nor revalidated',
  )
})

test('junk: `immutable` on a response fresh for a minute is not a year in the cache', async () => {
  const outcome = await check(contextOf({ url: url('/minute') }))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/_next/static/chunks/app-9a8b7c6d.js: Cache-Control "public, max-age=60, immutable"')
})

test('a hashed script cached for a year but sent uncompressed fails', async () => {
  const outcome = await check(contextOf({ url: url('/raw') }))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('scripts or stylesheets sent uncompressed (no br or gzip): /_next/static/chunks/big-5e4d3c2b.js (21 KB)')
})

test("a firewall's challenge is couldn't measure, never not met", async () => {
  expect(await check(contextOf({ url: url('/challenged') }))).toMatchObject({ state: 'error', evidence: expect.stringContaining('cf-mitigated: challenge') })
})
