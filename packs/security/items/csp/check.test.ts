import { afterAll, describe, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import { html } from 'just-standards/sdk/testing/web'
import { metaCsp, parseCsp, scriptProblem, vectorProblem } from '../../headers.ts'
import csp from './check.ts'

const STRICT = "default-src 'self'; object-src 'none'; base-uri 'self'"

const servers: ReturnType<typeof Bun.serve>[] = []
afterAll(() => {
  for (const server of servers) server.stop(true)
})

/** A site of three pages; `per(path, n)` gives the headers and body of the n-th answer to a path. */
function serve(per: (path: string, n: number) => { headers?: Record<string, string>; body?: string }) {
  const routes = ['/', '/fleet', '/contact']
  const asked = new Map<string, number>()
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url)
      if (pathname === '/robots.txt') return new Response(`Sitemap: ${origin}/sitemap.xml`)
      if (pathname === '/sitemap.xml') return new Response(`<urlset>${routes.map(path => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>`)
      if (!routes.includes(pathname)) return new Response('not found', { status: 404 })
      const n = (asked.get(pathname) ?? 0) + 1
      asked.set(pathname, n)
      const { headers = {}, body = html('<title>Acme</title>', '<a href="/fleet">Fleet</a>') } = per(pathname, n)
      return new Response(body, { headers: { 'content-type': 'text/html', ...headers } })
    },
  })
  servers.push(server)
  return { asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` } } as Context
}
const header = (value: string) => () => ({ headers: { 'content-security-policy': value } })

describe('the policy rules', () => {
  const policy = (value: string) => parseCsp(value)[0] as Map<string, string[]>
  test('scripts: own, listed, nonce- or hash-marked', () => {
    expect(scriptProblem(policy("default-src 'self'"))).toBeUndefined()
    // with a nonce, browsers ignore 'unsafe-inline' and, under 'strict-dynamic', https:
    expect(scriptProblem(policy("script-src 'nonce-R4nd0m' 'strict-dynamic' 'unsafe-inline' https:"))).toBeUndefined()
    expect(scriptProblem(policy("script-src 'self' 'unsafe-inline'"))).toContain("allows 'unsafe-inline' without a nonce or hash")
    expect(scriptProblem(policy("script-src 'strict-dynamic' https:"))).toContain('allows https:')
    expect(scriptProblem(policy('frame-ancestors none; img-src *'))).toBe('no script-src or default-src, so it restricts no scripts')
  })
  test("plugins and <base>: object-src 'none' (or default-src 'none'), and a base-uri", () => {
    expect(vectorProblem(policy(STRICT))).toBeUndefined()
    expect(vectorProblem(policy("default-src 'none'; base-uri 'none'"))).toBeUndefined()
    expect(vectorProblem(policy("script-src 'self'"))).toContain("object-src is not set, not 'none'")
    expect(vectorProblem(policy("script-src 'self'; object-src 'none'"))).toContain('base-uri is not set')
  })
  test('the first of a repeated directive wins; nonces keep their case', () => {
    expect(parseCsp("Script-Src 'nonce-AbC'; script-src *")[0]?.get('script-src')).toEqual(["'nonce-AbC'"])
  })
  test('reads a <meta> policy from the head', () => {
    expect(metaCsp(`<head><meta http-equiv="Content-Security-Policy" content="default-src 'self'"></head>`)).toEqual(["default-src 'self'"])
  })
})

test('a strict policy on every page passes', async () => {
  expect(await csp(serve(header(STRICT)))).toEqual({
    state: 'pass',
    evidence: "an enforced policy restricts scripts to listed sources or hashes, with object-src 'none' and a base-uri, on 3 pages",
  })
})

test('a fresh nonce per response, carried by the scripts, passes', async () => {
  const ctx = serve((_, n) => ({
    headers: { 'content-security-policy': `script-src 'nonce-n${n}' 'strict-dynamic'; object-src 'none'; base-uri 'none'` },
    body: `<html><head><script nonce="n${n}" src="/app.js"></script></head><body><a href="/fleet">Fleet</a></body></html>`,
  }))
  expect((await csp(ctx)).evidence).toContain('with a fresh nonce per response')
})

test('junk: script-src self with object-src and base-uri missing fails', async () => {
  const outcome = await csp(serve(header("script-src 'self'")))
  expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining("object-src is not set, not 'none', so plugins can run script (every page)") })
})

test("junk: 'strict-dynamic' with an https: wildcard and no nonce fails", async () => {
  const outcome = await csp(serve(header("script-src 'strict-dynamic' https:; object-src 'none'; base-uri 'self'")))
  expect(outcome.evidence).toContain('script-src allows https:, so a script from anywhere runs')
})

test('junk: a strict policy on the home page only fails, naming the inner pages', async () => {
  const outcome = await csp(serve(path => (path === '/' ? header(STRICT)() : {})))
  expect(outcome).toEqual({ state: 'fail', evidence: expect.stringContaining('no Content-Security-Policy (/fleet, /contact)') })
})

test('junk: a constant nonce fails', async () => {
  const ctx = serve(() => ({
    headers: { 'content-security-policy': "script-src 'nonce-abc'; object-src 'none'; base-uri 'none'" },
    body: '<html><head><script nonce="abc">boot()</script></head><body></body></html>',
  }))
  expect((await csp(ctx)).evidence).toContain("the nonce 'abc' is the same on a second request")
})

test("a nonce policy whose page scripts carry no nonce fails: it blocks the site's own code", async () => {
  const ctx = serve((_, n) => ({
    headers: { 'content-security-policy': `script-src 'nonce-n${n}' 'strict-dynamic'; object-src 'none'; base-uri 'none'` },
    body: '<script src="/_next/static/chunks/main.js" async></script><script>self.__next_f.push([1])</script>',
  }))
  expect((await csp(ctx)).evidence).toContain("2 of the page's 2 scripts carry no matching nonce")
})

test('Report-Only alone and an unsafe-inline policy fail', async () => {
  const reportOnly = await csp(serve(() => ({ headers: { 'content-security-policy-report-only': STRICT } })))
  expect(reportOnly.evidence).toContain('only Content-Security-Policy-Report-Only, which blocks nothing; it holds scripts already')
  expect((await csp(serve(header("script-src 'self' 'unsafe-inline'")))).evidence).toContain("allows 'unsafe-inline'")
})
