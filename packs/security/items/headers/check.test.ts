import { afterAll, describe, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import { html } from 'just-standards/sdk/testing/web'
import headers, { banners, frameProblem, hstsProblem, permissionsProblem, referrerProblem } from './check.ts'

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
  test('HSTS: a year and includeSubDomains', () => {
    expect(hstsProblem('max-age=31536000; includeSubDomains; preload')).toBeUndefined()
    expect(hstsProblem('max-age=31536000')).toContain('without includeSubDomains')
    expect(hstsProblem('max-age=86400; includeSubDomains')).toContain('under a year')
    expect(hstsProblem(null)).toBe('no Strict-Transport-Security')
  })
  test('framing: frame-ancestors without a wildcard, or X-Frame-Options DENY/SAMEORIGIN', () => {
    expect(frameProblem(new Headers({ 'x-frame-options': 'SAMEORIGIN' }))).toBeUndefined()
    expect(frameProblem(new Headers({ 'x-frame-options': 'ALLOW-FROM https://a.example' }))).toContain('not one browsers obey')
    expect(frameProblem(new Headers({ 'content-security-policy': 'frame-ancestors *', 'x-frame-options': 'DENY' }))).toContain('lets any site')
  })
  test('referrer: the last known policy wins; a <meta> stands in for the header', () => {
    expect(referrerProblem(new Headers({ 'referrer-policy': 'unsafe-url, strict-origin-when-cross-origin' }), '')).toBeUndefined()
    expect(referrerProblem(new Headers({ 'referrer-policy': 'strict-origin, unsafe-url' }), '')).toContain('unsafe-url sends the full URL')
    expect(referrerProblem(new Headers(), '<meta name="referrer" content="same-origin">')).toBeUndefined()
    expect(referrerProblem(new Headers(), '')).toBe('no Referrer-Policy')
  })
  test('permissions: camera, microphone and geolocation each restricted', () => {
    expect(permissionsProblem(new Headers({ 'permissions-policy': 'camera=(), microphone=(), geolocation=(self "https://maps.example")' }))).toBeUndefined()
    expect(permissionsProblem(new Headers({ 'permissions-policy': 'camera=*, microphone=(), geolocation=()' }))).toContain('camera=* for every origin')
    expect(permissionsProblem(new Headers({ 'feature-policy': "camera 'none'" }))).toContain('old Feature-Policy')
  })
  test('banners: X-Powered-By of any value, versions in Server, Via or a generator meta', () => {
    expect(banners(new Headers({ server: 'cloudflare', via: '1.1 vegur' }), '<meta name="generator" content="Payload">')).toEqual([])
    expect(banners(new Headers({ 'x-powered-by': 'Next.js', server: 'nginx/1.18.0' }), '<meta name="generator" content="WordPress 6.4.2">')).toEqual([
      'x-powered-by: Next.js',
      'server: nginx/1.18.0',
      '<meta name="generator" content="WordPress 6.4.2">',
    ])
  })
})

test('every response with the headers passes', async () => {
  const outcome = await headers(serve(() => GOOD))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('on 4 responses, 4 of them pages, a not-found path included')
})

test('junk: the headers on the home page only fail, naming the inner pages and the error page', async () => {
  const outcome = await headers(serve(path => (path === '/' ? GOOD : {})))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('no Strict-Transport-Security (/fleet, /contact, /standards-not-found-')
  expect(outcome.evidence).not.toContain('(/,')
})

test('junk: short HSTS without includeSubDomains, a harmless permissions policy and a stripped X-Powered-By beside a versioned Server fail', async () => {
  const outcome = await headers(
    serve(() => ({
      ...GOOD,
      'strict-transport-security': 'max-age=31536000',
      'permissions-policy': 'fullscreen=(self)',
      server: 'Apache/2.4.41 (Ubuntu)',
    })),
  )
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('without includeSubDomains, so a subdomain')
  expect(outcome.evidence).toContain('leaves camera, microphone, geolocation to their defaults')
  expect(outcome.evidence).toContain('server: Apache/2.4.41 (Ubuntu)')
})

test('junk: frame protection on the home page while an inner page lacks it fails', async () => {
  const outcome = await headers(serve(path => (path === '/fleet' ? { ...GOOD, 'content-security-policy': "default-src 'self'" } : GOOD)))
  expect(outcome).toEqual({
    state: 'fail',
    evidence: expect.stringContaining('neither frame-ancestors nor X-Frame-Options, so any site can frame the page (/fleet)'),
  })
})
