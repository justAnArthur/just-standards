import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createServer } from 'node:net'
import type { Context } from 'just-standards/sdk'
import httpsRedirect, { httpAddresses } from './check.ts'

/** An http server per case; `answer` gets the path and the Host header. */
const servers: ReturnType<typeof Bun.serve>[] = []
/** DNS-over-HTTPS: `exists.standards.invalid` has an address (the checker's own resolver just can't see it), others none. */
const doh = Bun.serve({
  port: 0,
  fetch: request => {
    const params = new URL(request.url).searchParams
    if (params.get('name')?.includes('servfail.')) return Response.json({ Status: 2 })
    if (params.get('name')?.startsWith('exists.') && params.get('type') === 'A') return Response.json({ Status: 0, Answer: [{ type: 1, data: '192.0.2.1' }] })
    return Response.json({ Status: 3 })
  },
})
beforeAll(() => {
  process.env.STANDARDS_DOH_URL = `http://localhost:${doh.port}/dns`
})
afterAll(() => {
  delete process.env.STANDARDS_DOH_URL
  doh.stop(true)
  for (const server of servers) server.stop(true)
})
function serve(answer: (path: string, host: string) => Response) {
  const server = Bun.serve({ port: 0, fetch: request => answer(new URL(request.url).pathname, request.headers.get('host') ?? '') })
  servers.push(server)
  return server.port as number
}
const run = (port: number, url = 'https://localhost/') => httpsRedirect({ asset: { id: 'site', kind: 'website', url } } as Context, port)
const to = (location: string, status = 301) => new Response(null, { status, headers: { location } })

test('the twin of a host is its www or bare name', () => {
  expect(httpAddresses('https://www.acme.test/fleet')).toEqual({ own: 'http://www.acme.test/', twin: 'http://acme.test/' })
  expect(httpAddresses('https://localhost/', 8080)).toEqual({ own: 'http://localhost:8080/', twin: undefined })
})

test('a 301 to https:// on the same host passes', async () => {
  const port = serve(() => to('https://localhost/'))
  expect(await run(port)).toEqual({ state: 'pass', evidence: `http://localhost:${port}/ → https://localhost/` })
})

test('a relative http hop before https is followed; leaving the host first is a note, not a fail', async () => {
  const port = serve(path => (path === '/' ? to('/start', 302) : to('https://www.elsewhere.test/')))
  const outcome = await run(port)
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain(`http://localhost:${port}/start → https://www.elsewhere.test/`)
  expect(outcome.evidence).toContain('To improve: ')
})

test('nothing listening on http:// is as safe as a redirect', async () => {
  const port = serve(() => new Response('x'))
  servers.at(-1)?.stop(true)
  expect(await run(port)).toEqual({ state: 'pass', evidence: `http://localhost:${port}/ is not served (localhost:${port} refuses connections)` })
})

test('a host with no address in DNS, which DNS-over-HTTPS confirms, is not served', async () => {
  expect(await run(80, 'https://www.gone.standards.invalid/')).toEqual({
    state: 'pass',
    evidence:
      'http://www.gone.standards.invalid:80/ is not served (www.gone.standards.invalid has no address in DNS); http://gone.standards.invalid:80/ is not served (gone.standards.invalid has no address in DNS)',
  })
})

test("junk: the checker's own resolver failing on a name that exists is an error, not a pass", async () => {
  const outcome = await run(80, 'https://exists.standards.invalid/')
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain('http://exists.standards.invalid:80/')
})

test('junk: a resolver failure (SERVFAIL) on a name the system resolver misses is an error, not "not served"', async () => {
  const outcome = await run(80, 'https://servfail.standards.invalid/')
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain('DNS status 2')
})

test('junk: a checker with no DNS-over-HTTPS either (offline) gets an error, not a pass', async () => {
  process.env.STANDARDS_DOH_URL = 'http://127.0.0.1:1/dns'
  try {
    expect((await run(80, 'https://gone.standards.invalid/')).state).toBe('error')
  } finally {
    process.env.STANDARDS_DOH_URL = `http://localhost:${doh.port}/dns`
  }
})

test('junk: a connection reset (or a timeout) on http:// is an error, not a pass', async () => {
  const reset = createServer(socket => socket.destroy())
  await new Promise<void>(done => reset.listen(0, '127.0.0.1', done))
  try {
    expect((await run((reset.address() as { port: number }).port)).state).toBe('error')
  } finally {
    reset.close()
  }
})

test('the page served over http:// fails', async () => {
  const port = serve(() => new Response('<!doctype html><title>Acme</title>', { headers: { 'content-type': 'text/html' } }))
  expect(await run(port)).toEqual({ state: 'fail', evidence: `http://localhost:${port}/ answers 200 over http:// instead of redirecting to https://` })
})

test('junk: a 200 page with a meta refresh and a script to https:// fails', async () => {
  const port = serve(
    () =>
      new Response('<meta http-equiv="refresh" content="0;url=https://localhost/"><script>location="https://localhost/"</script>', {
        headers: { 'content-type': 'text/html' },
      }),
  )
  expect((await run(port)).state).toBe('fail')
})

test('junk: a redirect to another http:// page fails, naming the hop', async () => {
  const port = serve(path => (path === '/' ? to('/home') : new Response('home')))
  expect((await run(port)).evidence).toBe(
    `http://localhost:${port}/, after http://localhost:${port}/home, answers 200 over http:// instead of redirecting to https://`,
  )
})

test('a redirect loop on http:// fails', async () => {
  const port = serve(path => to(path === '/' ? '/a' : '/'))
  expect((await run(port)).evidence).toContain('redirects 10 times without reaching https://')
})

test('a site whose own address is http:// fails', async () => {
  const port = serve(() => new Response('x'))
  expect((await run(port, `http://localhost:${port}/`)).state).toBe('fail')
})

test("the host's firewall challenging the checker is an error, not a finding", async () => {
  const port = serve(() => new Response('Just a moment...', { status: 403, headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' } }))
  expect((await run(port)).state).toBe('error')
})

test('a 302 to https:// meets the item, with a note asking for a permanent redirect (RFC 6797 §7.2)', async () => {
  const port = serve(() => to('https://localhost/', 302))
  expect(await run(port)).toEqual({
    state: 'pass',
    evidence: `http://localhost:${port}/ → https://localhost/. To improve: http://localhost:${port}/ answers 302, a temporary redirect: RFC 6797 §7.2 asks for a permanent one (301 or 308)`,
  })
})

test('a plain refusal (403 without a challenge header) is an error too, not a page served over http://', async () => {
  const port = serve(() => new Response('Access denied', { status: 403, headers: { 'content-type': 'text/html' } }))
  expect(await run(port)).toMatchObject({ state: 'error', evidence: expect.stringContaining('answered 403') })
})
