import { afterAll, describe, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import { html } from 'just-standards/sdk/testing/web'
import hardeningHeaders, { banners, permissionsProblem, referrerProblem, subdomainsProblem } from './check.ts'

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
  test('referrer: the last known policy wins; a <meta> stands in for the header', () => {
    expect(referrerProblem(new Headers({ 'referrer-policy': 'unsafe-url, strict-origin-when-cross-origin' }), '')).toBeUndefined()
    expect(referrerProblem(new Headers({ 'referrer-policy': 'strict-origin, unsafe-url' }), '')).toContain('unsafe-url sends the full URL')
    expect(referrerProblem(new Headers(), '<meta name="referrer" content="same-origin">')).toBeUndefined()
    // no policy: browsers use strict-origin-when-cross-origin
    expect(referrerProblem(new Headers(), '')).toBeUndefined()
    expect(referrerProblem(new Headers({ 'referrer-policy': 'origin' }), '')).toContain('sends the origin even to http://')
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

test('every page with the headers passes', async () => {
  expect(await hardeningHeaders(serve(() => GOOD))).toEqual({
    state: 'pass',
    evidence:
      'HSTS with includeSubDomains where set, no referrer policy that sends paths away, camera/microphone/geolocation restricted, no version banner on 4 responses, 4 of them pages, a not-found path included',
  })
})

test('junk: a harmless permissions policy, unsafe-url on an inner page and a stripped X-Powered-By beside a versioned Server fail', async () => {
  const outcome = await hardeningHeaders(
    serve(path => ({
      ...GOOD,
      'permissions-policy': 'fullscreen=(self)',
      server: 'Apache/2.4.41 (Ubuntu)',
      ...(path === '/fleet' ? { 'referrer-policy': 'unsafe-url' } : {}),
    })),
  )
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('leaves camera, microphone, geolocation to their default')
  expect(outcome.evidence).toContain('server: Apache/2.4.41 (Ubuntu)')
  expect(outcome.evidence).toContain('Referrer-Policy unsafe-url sends the full URL, path and query, to other sites (/fleet)')
})

test('the policies on the home page only fail, naming the inner pages', async () => {
  const outcome = await hardeningHeaders(serve(path => (path === '/' ? GOOD : { ...GOOD, 'permissions-policy': '' })))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('no Permissions-Policy (/fleet, /contact, /standards-not-found-')
})

test("junk: HSTS without includeSubDomains fails here (RFC 6797 §14.4); no HSTS at all is security/headers' finding", async () => {
  expect(subdomainsProblem(null)).toBeUndefined()
  expect(subdomainsProblem('max-age=63072000; includeSubDomains; preload')).toBeUndefined()
  const outcome = await hardeningHeaders(serve(() => ({ ...GOOD, 'strict-transport-security': 'max-age=63072000' })))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('without includeSubDomains, so a subdomain can be reached over http')
})
