import { afterAll, describe, expect, test } from 'bun:test'
import { html } from 'just-standards/sdk/testing/web'
import mcp from './check.ts'

const servers: { stop(now?: boolean): unknown }[] = []
const tool = { name: 'find_car', description: 'Finds a car for hire by date', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } }
type Rpc = { id?: number; method: string }
const result = (id: unknown, value: unknown, headers: Record<string, string> = {}) => Response.json({ jsonrpc: '2.0', id, result: value }, { headers })
/** The current revision: no handshake, the version on each request. */
const current =
  (tools: unknown[]) =>
  ({ id, method }: Rpc) =>
    method === 'tools/list' ? result(id, { resultType: 'complete', tools }) : new Response('', { status: 404 })
/** An older one: tools only inside a session, answered as a stream that stays open. */
const older =
  (tools: unknown[]) =>
  ({ id, method }: Rpc, request: Request) => {
    if (method === 'initialize') return result(id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: {} }, { 'mcp-session-id': 's1' })
    if (method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (request.headers.get('mcp-session-id') !== 's1')
      return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'no session' } }, { status: 400 })
    const stream = new ReadableStream({
      start: controller =>
        controller.enqueue(new TextEncoder().encode(`: hello\n\nevent: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result: { tools } })}\n\n`)),
    })
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
  }
async function run(
  answer: ((rpc: Rpc, request: Request) => Response) | undefined,
  { link = '<a href="/mcp">MCP server</a>', files = {} as Record<string, unknown> } = {},
) {
  const asked: string[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/') return new Response(html('<title>Acme</title>', `<h1>Acme</h1>${link}`), { headers: { 'content-type': 'text/html' } })
      if (pathname in files) return Response.json(files[pathname])
      if (pathname !== '/mcp') return new Response('', { status: 404 })
      if (request.method !== 'POST') return new Response(null, { status: request.method === 'DELETE' ? 204 : 405 })
      const rpc = (await request.json()) as Rpc
      asked.push(rpc.method)
      return answer?.(rpc, request) ?? new Response(html('<title>MCP</title>', 'What MCP is'), { headers: { 'content-type': 'text/html' } })
    },
  })
  servers.push(server)
  const outcome = await mcp({
    business: { id: 'acme' },
    asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` },
    item: {},
  } as unknown as Parameters<typeof mcp>[0])
  return { ...outcome, asked }
}
afterAll(() => servers.forEach(server => server.stop(true)))

describe('a server that lists described tools is met', () => {
  test('of the current revision', async () => expect(await run(current([tool]))).toMatchObject({ state: 'pass', asked: ['tools/list'] }))
  test('of an older one, over a stream left open', async () =>
    expect(await run(older([tool]))).toMatchObject({ state: 'pass', asked: ['tools/list', 'initialize', 'notifications/initialized', 'tools/list'] }))
  test('that asks for a sign-in first', async () =>
    expect((await run(() => new Response('', { status: 401, headers: { 'www-authenticate': 'Bearer' } }))).state).toBe('pass'))
  test('that a catalog for agents lists', async () => {
    const files = { '/.well-known/ard.json': { entries: [{ identifier: 'urn:air:acme:mcp', type: 'application/mcp-server+json', url: '/mcp' }] } }
    expect((await run(current([tool]), { link: '', files })).state).toBe('pass')
  })
})
test('a site without a server owes none, nor does a page about MCP', async () => {
  expect((await run(undefined, { link: '<a href="https://other.example/mcp">MCP</a>' })).state).toBe('na')
  expect((await run(undefined)).state).toBe('na')
})
test('junk: tools without a description or a schema, and a listed server that is none, are not met', async () => {
  expect((await run(current([{ name: 'find_car' }]))).state).toBe('fail')
  expect((await run(older([{ ...tool, description: 'find car' }]))).state).toBe('fail')
  const files = { '/.well-known/ard.json': { entries: [{ identifier: 'urn:air:acme:mcp', type: 'application/mcp-server+json', url: '/mcp' }] } }
  expect((await run(undefined, { link: '', files })).state).toBe('fail')
})
test('a rate limit is not measured', async () =>
  expect(await run(() => new Response('', { status: 429 }))).toMatchObject({ state: 'error', reason: 'refused' }))
test('a server in trouble is not measured, and a page behind a login is no server', async () => {
  expect(await run(() => new Response('', { status: 503 }))).toMatchObject({ state: 'error', reason: 'unavailable' })
  expect((await run(() => new Response('', { status: 401 }))).state).toBe('na')
})
test('a stream of nothing in small parts ends in good time', async () => {
  const empty = () => new Response('\n\n'.repeat(1_000_000), { headers: { 'content-type': 'text/event-stream' } })
  expect((await run(empty)).state).not.toBe('pass')
})
