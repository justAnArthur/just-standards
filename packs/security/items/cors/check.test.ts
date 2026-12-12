import { afterAll, expect, test } from 'bun:test'
import { createServer } from 'node:net'
import type { Context } from 'just-standards/sdk'
import cors, { corsProblem, PROBE_ORIGIN } from './check.ts'

const servers: ReturnType<typeof Bun.serve>[] = []
afterAll(() => {
  for (const server of servers) server.stop(true)
})
function serve(headersFor: (path: string, origin: string) => Record<string, string>) {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      return new Response('ok', { status: pathname === '/' ? 200 : 404, headers: headersFor(pathname, request.headers.get('origin') ?? '') })
    },
  })
  servers.push(server)
  return { asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}/` } } as Context
}

test('the rule: only an echoed or null origin with credentials is a problem', () => {
  expect(corsProblem(new Headers({ 'access-control-allow-origin': '*' }))).toBeUndefined()
  expect(corsProblem(new Headers({ 'access-control-allow-origin': '*', 'access-control-allow-credentials': 'true' }))).toBeUndefined()
  expect(corsProblem(new Headers({ 'access-control-allow-origin': 'https://acme.test', 'access-control-allow-credentials': 'true' }))).toBeUndefined()
  expect(corsProblem(new Headers({ 'access-control-allow-origin': PROBE_ORIGIN }))).toBeUndefined()
  expect(corsProblem(new Headers({ 'access-control-allow-origin': 'null', 'access-control-allow-credentials': 'true' }))).toContain('sandboxed frame')
})

test('a site without CORS, or with a public *, passes', async () => {
  expect((await cors(serve(() => ({})))).state).toBe('pass')
  const outcome = await cors(serve(() => ({ 'access-control-allow-origin': '*' })))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toMatch(/^no credentialed access for a foreign Origin \(\/ 200, \/api\/ 404, \/standards-cors-\w+ 404\)$/)
})

test('junk: echoing the Origin with credentials only on the API and error paths fails', async () => {
  const outcome = await cors(
    serve((path, origin): Record<string, string> =>
      path === '/' ? {} : { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' },
    ),
  )
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/api/: it echoes any Origin')
})

test("a bot filter's 403 on the home page that echoes the origin is an error, not a finding", async () => {
  const echo = (origin: string) => ({ 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' })
  const server = Bun.serve({ port: 0, fetch: request => new Response('blocked', { status: 403, headers: echo(request.headers.get('origin') ?? '') }) })
  servers.push(server)
  const outcome = await cors({ asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}/` } } as Context)
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toEndWith("answered 403 to the checker, so its real headers couldn't be read")
})

test('a probe that gets no answer is listed as not read, so the pass says what was judged', async () => {
  // the home page answers; every other path drops the connection
  const site = createServer(socket =>
    socket.once('data', request => {
      if (request.toString().startsWith('GET / ')) socket.end('HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok')
      else socket.destroy()
    }),
  )
  await new Promise<void>(done => site.listen(0, done))
  try {
    const outcome = await cors({ asset: { id: 'site', kind: 'website', url: `http://localhost:${(site.address() as { port: number }).port}/` } } as Context)
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toMatch(/^no credentialed access for a foreign Origin \(\/ 200; not read: \/api\/ unanswered, \/standards-cors-\w+ unanswered\)$/)
  } finally {
    site.close()
  }
})
