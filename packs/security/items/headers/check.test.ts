import { afterAll, describe, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import { setEnv } from 'just-standards/sdk/testing/repo'
import { html } from 'just-standards/sdk/testing/web'
import headers, { frameProblem, hstsProblem } from './check.ts'

// a page that fails is asked for again after this long
afterAll(setEnv({ STANDARDS_RETRY_MS: '10' }))

const GOOD = {
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "frame-ancestors 'self'",
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(self), payment=()',
  server: 'Vercel',
}

const page = (links: string[]) => html('<title>Acme</title>', links.map(href => `<a href="${href}">${href}</a>`).join(''))

/** A site of three pages; `per` gives a path's headers, the not-found answer included (its path is the key `404`). */
function serve(per: (path: string) => Record<string, string>) {
  const routes: Record<string, string> = { '/': page(['/fleet', '/contact']), '/fleet': page(['/']), '/contact': page(['/']) }
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url)
      if (pathname === '/robots.txt') return new Response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml`)
      if (pathname === '/sitemap.xml')
        return new Response(
          `<urlset>${Object.keys(routes)
            .map(path => `<url><loc>${origin}${path}</loc></url>`)
            .join('')}</urlset>`,
        )
      const body = routes[pathname]
      return new Response(body ?? html('<title>Not found</title>'), {
        status: body ? 200 : 404,
        headers: { 'content-type': 'text/html', ...per(body ? pathname : '404') },
      })
    },
  })
  servers.push(server)
  return { asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` } } as Context
}
const servers: ReturnType<typeof Bun.serve>[] = []
afterAll(() => {
  for (const server of servers) server.stop(true)
})

describe('the rules', () => {
  test('HSTS: a year; includeSubDomains is optional (RFC 6797 §6.1.2) and security/hardening-headers asks for it', () => {
    expect(hstsProblem('max-age=31536000; includeSubDomains; preload')).toBeUndefined()
    expect(hstsProblem('max-age=31536000')).toBeUndefined()
    expect(hstsProblem('max-age=86400; includeSubDomains')).toContain('under a year')
    expect(hstsProblem(null)).toBe('no Strict-Transport-Security')
  })
  test('framing: frame-ancestors without a wildcard, or X-Frame-Options DENY/SAMEORIGIN', () => {
    expect(frameProblem(new Headers({ 'x-frame-options': 'SAMEORIGIN' }))).toBeUndefined()
    expect(frameProblem(new Headers({ 'x-frame-options': 'ALLOW-FROM https://a.example' }))).toContain('not one browsers obey')
    expect(frameProblem(new Headers({ 'content-security-policy': 'frame-ancestors *', 'x-frame-options': 'DENY' }))).toContain('lets any site')
  })
})

test('every response with the headers passes', async () => {
  const outcome = await headers(serve(() => GOOD))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toBe('HSTS a year, nosniff and frame protection on 4 responses, 4 of them pages, a not-found path included')
})

test('junk: the headers on the home page only fail, naming the inner pages and the error page', async () => {
  const outcome = await headers(serve(path => (path === '/' ? GOOD : {})))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('no Strict-Transport-Security (/fleet, /contact, /standards-not-found-')
  expect(outcome.evidence).not.toContain('(/,')
})

test('junk: HSTS under a year and X-Frame-Options ALLOW-FROM fail', async () => {
  const outcome = await headers(
    serve(() => ({
      ...GOOD,
      'strict-transport-security': 'max-age=15768000; includeSubDomains',
      'content-security-policy': "default-src 'self'",
      'x-frame-options': 'ALLOW-FROM https://a.example',
    })),
  )
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('under a year')
  expect(outcome.evidence).toContain('not one browsers obey')
})

test('HSTS for a year without includeSubDomains passes: the spec makes it optional', async () => {
  const outcome = await headers(serve(() => ({ ...GOOD, 'strict-transport-security': 'max-age=31536000' })))
  expect(outcome.state).toBe('pass')
})

test('the hardening headers are not this item: without a referrer or permissions policy and with a versioned Server it passes', async () => {
  const outcome = await headers(serve(() => ({ ...GOOD, 'referrer-policy': 'unsafe-url', 'permissions-policy': '', server: 'nginx/1.18.0' })))
  expect(outcome.state).toBe('pass')
})

test('junk: frame protection on the home page while an inner page lacks it fails', async () => {
  const outcome = await headers(serve(path => (path === '/fleet' ? { ...GOOD, 'content-security-policy': "default-src 'self'" } : GOOD)))
  expect(outcome).toEqual({
    state: 'fail',
    evidence: expect.stringContaining('neither frame-ancestors nor X-Frame-Options, so any site can frame the page (/fleet)'),
  })
})

test('a page that redirects to another host (a sign-in site) is judged by neither host: its headers are not this site', async () => {
  const other = Bun.serve({ port: 0, fetch: () => new Response(html('<title>Sign in</title>'), { headers: { 'content-type': 'text/html' } }) })
  servers.push(other)
  const routes: Record<string, string> = { '/': page(['/account']) }
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/account') return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${other.port}/login`, ...GOOD } })
      const body = routes[pathname]
      return new Response(body ?? html('<title>Not found</title>'), { status: body ? 200 : 404, headers: { 'content-type': 'text/html', ...GOOD } })
    },
  })
  servers.push(server)
  const outcome = await headers({ asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` } } as Context)
  expect(outcome.state).toBe('pass')
})

test("a site that refuses the checker is couldn't measure: the refusal's headers aren't the site's", async () => {
  const walled = Bun.serve({ port: 0, fetch: () => new Response('Access denied', { status: 403, headers: { 'content-type': 'text/html' } }) })
  servers.push(walled)
  expect(await headers({ asset: { id: 'site', kind: 'website', url: `http://localhost:${walled.port}` } } as Context)).toMatchObject({
    state: 'error',
    evidence: expect.stringContaining('answered 403'),
  })
})
