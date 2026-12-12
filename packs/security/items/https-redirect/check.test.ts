import { afterAll, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import httpsRedirect, { httpAddresses } from './check.ts'

/** An http server per case; `answer` gets the path and the Host header. */
const servers: ReturnType<typeof Bun.serve>[] = []
afterAll(() => {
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
  expect((await run(port)).state).toBe('pass')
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
