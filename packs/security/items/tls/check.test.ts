import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'
import tls, { judgePeer, mixedContent, mixedOnSample, mixedProblem, peer } from './check.ts'

const HOME = `<html><head>
  <link rel="stylesheet" href="http://cdn.example.com/site.css">
  <link rel="canonical" href="http://example.com/">
  <script src="https://cdn.example.com/app.js"></script>
</head><body>
  <a href="http://example.com/old">a link is not a subresource</a>
  <img src="/logo.png" srcset="http://cdn.example.com/a.jpg 1x, https://cdn.example.com/b.jpg 2x">
  <iframe src="http://maps.example.com/embed"></iframe>
</body></html>`

const hasOpenssl = Bun.which('openssl') !== null
let dir = ''
const servers: ReturnType<typeof Bun.serve>[] = []
const certs: Record<'long' | 'short', string> = { long: '', short: '' }
const ports: Record<'long' | 'short', number> = { long: 0, short: 0 }

beforeAll(async () => {
  if (!hasOpenssl) return
  dir = await mkdtemp(join(tmpdir(), 'standards-tls-'))
  for (const [name, days] of [
    ['long', 365],
    ['short', 10],
  ] as const) {
    const [key, cert] = [join(dir, `${name}.key`), join(dir, `${name}.crt`)]
    Bun.spawnSync([
      'openssl',
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      String(days),
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost',
    ])
    certs[name] = await Bun.file(cert).text()
    const server = Bun.serve({
      port: 0,
      tls: { cert: Bun.file(cert), key: Bun.file(key) },
      fetch: () => new Response(HOME, { headers: { 'content-type': 'text/html' } }),
    })
    servers.push(server)
    ports[name] = server.port as number
  }
})
afterAll(async () => {
  for (const server of servers) server.stop(true)
  if (dir) await rm(dir, { recursive: true, force: true })
})

describe('mixedContent', () => {
  test('finds http:// scripts, styles, images (srcset too) and frames, not links people follow', async () => {
    expect((await mixedContent(HOME, 'https://example.com/')).sort()).toEqual([
      'http://cdn.example.com/a.jpg',
      'http://cdn.example.com/site.css',
      'http://maps.example.com/embed',
    ])
  })
  test('an http:// <base> makes the relative ones mixed content', async () => {
    const page = (base: string) =>
      mixedContent(
        `${base}<script src="app.js"></script><img src="https://cdn.example.com/a.jpg" srcset="data:image/png;base64,AA 2x">`,
        'https://example.com/',
      )
    expect(await page('<base href="http://example.com/">')).toEqual(['http://example.com/app.js'])
    expect(await page('<base href="https://example.com/">')).toEqual([])
    expect(await page('<template><base href="http://example.com/"></template>')).toEqual([])
  })
})

describe('judgePeer', () => {
  const now = new Date('2026-11-21T00:00:00Z')
  const valid = { authorized: true, validFrom: new Date('2026-10-23T00:00:00Z'), validTo: new Date('2027-01-21T00:00:00Z'), protocol: 'TLSv1.3' }
  test('holds the certificate to trust, 21 more days and TLS 1.2', () => {
    expect(judgePeer('a.sk', valid, now)).toBeUndefined()
    expect(judgePeer('a.sk', { ...valid, validFrom: new Date('2026-09-02T00:00:00Z'), validTo: new Date('2026-12-01T00:00:00Z') }, now)).toBe(
      'the certificate of a.sk expires in 10 days (2026-12-01), under 21',
    )
    expect(judgePeer('a.sk', { ...valid, authorized: false, error: 'CERT_HAS_EXPIRED' }, now)).toContain('not trusted (CERT_HAS_EXPIRED)')
    expect(judgePeer('a.sk', { ...valid, protocol: 'TLSv1.1' }, now)).toContain('older than TLS 1.2')
  })

  test("a short-lived certificate (Let's Encrypt, 6 days) needs a third of its lifetime left, not 21 days", () => {
    const short = { ...valid, validFrom: new Date('2026-11-19T00:00:00Z'), validTo: new Date('2026-11-25T00:00:00Z') }
    expect(judgePeer('a.sk', short, now)).toBeUndefined()
    expect(judgePeer('a.sk', short, new Date('2026-11-24T00:00:00Z'))).toBe('the certificate of a.sk expires in 1 days (2026-11-25), under 2')
  })
})

describe.skipIf(!hasOpenssl)('peer and the check, against a local HTTPS server', () => {
  test('reads the expiry and protocol; trusted only with its own CA', async () => {
    const trusted = await peer('localhost', ports.long, certs.long)
    expect(trusted.authorized).toBe(true)
    expect(judgePeer('localhost', trusted)).toBeUndefined()
    // issued for 10 days, so a third of that is enough
    const short = await peer('localhost', ports.short, certs.short)
    expect(judgePeer('localhost', short)).toBeUndefined()
    expect(judgePeer('localhost', short, new Date(short.validTo.getTime() - 2 * 86_400_000))).toContain('expires in 2 days')
    expect((await peer('localhost', ports.long)).authorized).toBe(false)
  })

  test('fails an untrusted certificate, though the page itself then cannot be fetched', async () => {
    const outcome = await tls({ asset: { id: 'site', kind: 'website', url: `https://localhost:${ports.long}/` } } as Context)
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toStartWith('the certificate of localhost is not trusted')
  })
})

describe('mixed content on the crawl sample', () => {
  const clean = html('<title>Acme</title>', '<a href="/fleet">Fleet</a><img src="https://cdn.example.com/a.jpg">')
  const inner = site({ '/': clean, '/fleet': html('<title>Fleet</title>', '<img src="http://cdn.example.com/suv.jpg">') })
  const form = site({ '/': clean, '/fleet': html('<title>Fleet</title>', '<form action="http://crm.example.com/lead"><input name="email"></form>') })
  const good = site({ '/': clean, '/fleet': html('<title>Fleet</title>', '<img src="/suv.jpg">') })
  afterAll(() => [inner, form, good].forEach(s => s.server.stop(true)))
  const problem = async (ctx: Context) => mixedProblem((await mixedOnSample(ctx)) as [string, string[]][])

  test('a sample without http:// subresources has nothing to say', async () => {
    expect(await problem(good.ctx())).toBeUndefined()
  })

  test('junk: a clean home page while an inner template loads an http:// image fails', async () => {
    expect(await problem(inner.ctx())).toBe('1 http:// subresource on /fleet: http://cdn.example.com/suv.jpg')
  })

  test('junk: a form that posts to http:// fails', async () => {
    expect(await problem(form.ctx())).toContain('http://crm.example.com/lead')
  })
})

test('a site on http:// fails', async () => {
  const outcome = await tls({ asset: { id: 'site', kind: 'website', url: 'http://localhost:1/' } } as Context)
  expect(outcome).toEqual({ state: 'fail', evidence: 'http://localhost:1/ is not served over HTTPS' })
})
