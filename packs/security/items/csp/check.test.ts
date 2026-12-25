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

// a Next 16 App Router page under a per-request nonce, as Infinity serves it: Next's scripts carry the nonce, and the one
// inline script React writes without it (the $RT timing line of a streamed boundary) is allowed by its sha256 hash
const RT = 'requestAnimationFrame(function(){$RT=performance.now()});'
const RT_HASH = new Bun.CryptoHasher('sha256').update(RT).digest('base64')
const nextPage = (n: number, inline = RT) =>
  `<!DOCTYPE html><html lang="sk"><head><script src="/_next/static/chunks/webpack.js" async=""></script><script src="/_next/static/chunks/polyfills.js" noModule="" nonce="n${n}"></script></head><body><main><h1>Infinity</h1></main><script>${inline}</script><script nonce="n${n}">(self.__next_f=self.__next_f||[]).push([0])</script><script nonce="n${n}">self.__next_f.push([1,"1:\\"$Sreact.fragment\\"\\n"])</script><script type="application/ld+json">{"@type":"Organization"}</script></body></html>`
const nonceAndHash = (n: number) =>
  `default-src 'self'; script-src 'self' 'nonce-n${n}' 'sha256-${RT_HASH}' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`

test('a nonce and a hash: an inline script without the nonce runs when its hash is listed', async () => {
  const ctx = serve((_, n) => ({ headers: { 'content-security-policy': nonceAndHash(n) }, body: nextPage(n) }))
  expect(await csp(ctx)).toEqual({
    state: 'pass',
    evidence: "an enforced policy restricts scripts with a fresh nonce per response, with object-src 'none' and a base-uri, on 3 pages",
  })
})

test('junk: an inline script with neither the nonce nor a listed hash fails, under a nonce and hash policy', async () => {
  const ctx = serve((_, n) => ({ headers: { 'content-security-policy': nonceAndHash(n) }, body: nextPage(n, 'alert(1)') }))
  expect((await csp(ctx)).evidence).toContain("a nonce or hash policy, but 1 of the page's 5 scripts carry no matching nonce and hash to no listed hash")
})

test('a hash policy holds the page to its hashes: a listed inline script passes, an unlisted one fails', async () => {
  const policy = `script-src 'self' 'sha256-${RT_HASH}'; object-src 'none'; base-uri 'self'`
  const page = (inline: string) => `<html><body><script src="/app.js"></script><script>${inline}</script></body></html>`
  expect((await csp(serve(() => ({ headers: { 'content-security-policy': policy }, body: page(RT) })))).state).toBe('pass')
  expect((await csp(serve(() => ({ headers: { 'content-security-policy': policy }, body: page('boot()') })))).evidence).toContain(
    "1 of the page's 2 scripts carry no matching nonce and hash to no listed hash",
  )
})

test("'unsafe-inline' beside a nonce or a hash passes: CSP2 browsers ignore it, CSP1 browsers need it", async () => {
  const ctx = serve((_, n) => ({
    headers: { 'content-security-policy': nonceAndHash(n).replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") },
    body: nextPage(n),
  }))
  expect((await csp(ctx)).state).toBe('pass')
})

test('Report-Only alone and an unsafe-inline policy fail', async () => {
  const reportOnly = await csp(serve(() => ({ headers: { 'content-security-policy-report-only': STRICT } })))
  expect(reportOnly.evidence).toContain('only Content-Security-Policy-Report-Only, which blocks nothing; it holds scripts already')
  expect((await csp(serve(header("script-src 'self' 'unsafe-inline'")))).evidence).toContain("allows 'unsafe-inline'")
})

test("a site with no HTML page to read is couldn't measure, never met", async () => {
  const outcome = await csp(serve(() => ({ headers: { 'content-type': 'application/json', 'content-security-policy': STRICT }, body: '{}' })))
  expect(outcome).toMatchObject({ state: 'error' })
})
