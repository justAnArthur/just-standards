import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createServer } from 'node:net'
import type { Context } from 'just-standards/sdk'
import mtaSts, { matches, parsePolicy } from './check.ts'

const MX = { 'acme.test': ['10 mx1.mail.test.', '20 mx2.mail.test.'] } as Record<string, string[]>
const TXT: Record<string, string[]> = {
  '_mta-sts.acme.test': ['v=STSv1; id=20261201T000000'],
  '_smtp._tls.acme.test': ['v=TLSRPTv1; rua=mailto:tls@acme.test'],
}
const POLICY = 'version: STSv1\r\nmode: enforce\r\nmx: *.mail.test\r\nmax_age: 604800\r\n'
const dns = Bun.serve({
  port: 0,
  fetch(request) {
    const params = new URL(request.url).searchParams
    const [name, type] = [params.get('name') ?? '', params.get('type')]
    if (name.endsWith('servfail.test')) return Response.json({ Status: 2 })
    if (type === 'MX') {
      if (name === 'nomail.test') return Response.json({ Status: 3 })
      if (name === 'null.test') return Response.json({ Status: 0, Answer: [{ type: 15, data: '0 .' }] })
      return Response.json({ Status: 0, Answer: (MX[name] ?? MX['acme.test'] ?? []).map(data => ({ type: 15, data })) })
    }
    const base = name.replace(/^(_mta-sts|_smtp\._tls)\.[a-z]+\.test$/, '$1.acme.test')
    const records = name.startsWith('_mta-sts.none.') ? [] : name.startsWith('_smtp._tls.') && !name.endsWith('acme.test') ? [] : (TXT[base] ?? [])
    return Response.json({ Status: 0, Answer: records.map(data => ({ type: 16, data: `"${data}"` })) })
  },
})
/** The policy each domain's host serves, by the domain's first label. */
const POLICIES: Record<string, Response | (() => Response)> = {
  acme: () => new Response(POLICY, { headers: { 'content-type': 'text/plain; charset=utf-8' } }),
  testing: () => new Response(POLICY.replace('enforce', 'testing'), { headers: { 'content-type': 'text/plain' } }),
  narrow: () => new Response(POLICY.replace('*.mail.test', 'mx1.mail.test'), { headers: { 'content-type': 'text/plain' } }),
  moved: () => new Response(null, { status: 301, headers: { location: '/elsewhere' } }),
  walled: () => new Response('<title>Just a moment</title>', { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } }),
  html: () => new Response('<!doctype html><title>Acme</title>', { headers: { 'content-type': 'text/html' } }),
}
const web = Bun.serve({
  port: 0,
  fetch(request) {
    const answer = POLICIES[new URL(request.url).searchParams.get('d') ?? '']
    return answer ? (typeof answer === 'function' ? answer() : answer) : new Response('nope', { status: 404 })
  },
})
beforeAll(() => {
  process.env.STANDARDS_DOH_URL = `http://localhost:${dns.port}/dns`
})
afterAll(() => {
  delete process.env.STANDARDS_DOH_URL
  dns.stop(true)
  web.stop(true)
})
const run = (domain: string) =>
  mtaSts(
    { asset: { id: 'site', kind: 'website', url: `https://www.${domain}/` } } as Context,
    d => `http://localhost:${web.port}/.well-known/mta-sts.txt?d=${d.split('.')[0]}`,
  )
const url = (label: string) => `http://localhost:${web.port}/.well-known/mta-sts.txt?d=${label}`

test('mx patterns match the host or one leftmost label', () => {
  expect(matches('*.mail.test', 'mx1.mail.test.')).toBe(true)
  expect(matches('*.mail.test', 'a.b.mail.test')).toBe(false)
  expect(matches('*.mail.test', 'mail.test')).toBe(false)
  expect(matches('mx1.mail.test', 'MX1.mail.test')).toBe(true)
  expect(parsePolicy('version: STSv1\nmode: enforce\nmode: none\nmx: a\nmx: b\nmax_age: 1')).toEqual({
    version: 'STSv1',
    mode: 'enforce',
    mx: ['a', 'b'],
    maxAge: '1',
  })
})

test('an enforce policy covering every MX passes', async () => {
  expect(await run('acme.test')).toEqual({
    state: 'pass',
    evidence: `${url('acme')}: mode enforce, mx *.mail.test covering mx1.mail.test, mx2.mail.test, max_age 604800`,
  })
})

test('a domain without MX, or with a null MX, receives no mail and is n/a', async () => {
  expect((await run('nomail.test')).state).toBe('na')
  expect((await run('null.test')).state).toBe('na')
})

test('no _mta-sts record fails', async () => {
  expect((await run('none.test')).evidence).toBe('no _mta-sts.none.test TXT record (v=STSv1), so senders may deliver to none.test without TLS')
})

test('junk: the record with a policy in testing mode fails, and a missing TLS-RPT is no excuse', async () => {
  expect(await run('testing.test')).toEqual({ state: 'fail', evidence: `${url('testing')}: mode is testing, so senders still deliver when TLS fails` })
})

test('junk: a policy that names one MX of two fails', async () => {
  expect((await run('narrow.test')).evidence).toContain('no mx line matches mx2.mail.test')
})

test('a redirect, an HTML page or a missing file fails', async () => {
  expect((await run('moved.test')).evidence).toBe(`${url('moved')} answered 301 (senders follow no redirect)`)
  expect((await run('html.test')).evidence).toContain('not text/plain')
  expect((await run('gone.test')).evidence).toBe(`${url('gone')} answered 404`)
})

const runAt = (policy: string) => mtaSts({ asset: { id: 'site', kind: 'website', url: 'https://www.acme.test/' } } as Context, () => policy)

test('a policy host that refuses connections fails: senders find no policy', async () => {
  const stopped = Bun.serve({ port: 0, fetch: () => new Response('x') })
  const port = stopped.port
  stopped.stop(true)
  expect(await runAt(`http://localhost:${port}/.well-known/mta-sts.txt`)).toEqual({
    state: 'fail',
    evidence: `http://localhost:${port}/.well-known/mta-sts.txt is not served (localhost:${port} refuses connections), so senders find no policy`,
  })
})

test("junk: the checker's own network failing on the policy (a reset, a timeout) is an error, not a fail", async () => {
  const reset = createServer(socket => socket.destroy())
  await new Promise<void>(done => reset.listen(0, done))
  try {
    const outcome = await runAt(`http://localhost:${(reset.address() as { port: number }).port}/.well-known/mta-sts.txt`)
    expect(outcome.state).toBe('error')
    expect(outcome.evidence).toContain('so whether acme.test publishes a policy is unknown')
  } finally {
    reset.close()
  }
})

test('a resolver failure (SERVFAIL) is an error, not "no MX" or "no record"', async () => {
  const outcome = await run('servfail.test')
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain('DNS status 2')
})

test("a policy host that refuses the checker is couldn't measure, never a missing policy", async () => {
  expect(await run('walled.test')).toMatchObject({ state: 'error', reason: 'refused' })
})
