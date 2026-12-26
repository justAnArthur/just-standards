import { afterAll, describe, expect, test } from 'bun:test'
import { html } from 'just-standards/sdk/testing/web'
import apiErrors, { failingRead, serverOf } from './check.ts'

const servers: { stop(now?: boolean): unknown }[] = []
const read = { summary: 'One car', parameters: [{ name: 'id', in: 'path', required: true }], responses: { 200: {}, 404: {} } }
/** A site with a described API; `answer` is what it says of a car that doesn't exist. */
async function run(answer: (url: URL) => Response, description: Record<string, unknown> = {}) {
  const asked: string[] = []
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      asked.push(`${request.method} ${url.pathname}`)
      if (url.pathname === '/') return new Response(html('<title>Acme</title>', '<h1>Acme</h1>'), { headers: { 'content-type': 'text/html' } })
      if (url.pathname === '/openapi.json')
        return Response.json({
          openapi: '3.1.0',
          info: { title: 'Acme', version: '1' },
          servers: [{ url: '/api' }],
          paths: { '/cars/{id}': { get: read, delete: read } },
          ...description,
        })
      if (url.pathname.startsWith('/api/')) return answer(url)
      return new Response('', { status: 404 })
    },
  })
  servers.push(server)
  const outcome = await apiErrors({
    business: { id: 'acme' },
    asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` },
    item: {},
  } as unknown as Parameters<typeof apiErrors>[0])
  return { ...outcome, asked }
}
afterAll(() => servers.forEach(server => server.stop(true)))

describe('an error as data is met', () => {
  test('problem details', async () => {
    const outcome = await run(() =>
      Response.json({ title: 'No such car', status: 404 }, { status: 404, headers: { 'content-type': 'application/problem+json' } }),
    )
    expect(outcome.state).toBe('pass')
    // one read, and nothing that changes anything
    expect(outcome.asked.filter(line => line.includes('/api/'))).toEqual(['GET /api/cars/standards-check-missing-7f3a'])
  })
  test('a sign-in asked for in JSON, and XML', async () => {
    expect((await run(() => Response.json({ error: 'key required' }, { status: 401 }))).state).toBe('pass')
    expect((await run(() => new Response('<error>No such car</error>', { status: 404, headers: { 'content-type': 'application/xml' } }))).state).toBe('pass')
  })
})
test('junk: a web page, an empty body and a server error are not met', async () => {
  expect((await run(() => new Response(html('<title>404</title>', 'Not found'), { status: 404, headers: { 'content-type': 'text/html' } }))).state).toBe('fail')
  expect((await run(() => new Response(null, { status: 404 }))).state).toBe('fail')
  expect((await run(() => Response.json({ error: 'x' }, { status: 500 }))).state).toBe('fail')
})
test('a thing that is there after all goes to a person', async () => expect((await run(() => Response.json({ id: 1 }))).state).toBe('manual'))
test('an API without a read by id, or on another site, is not asked', async () => {
  const none = await run(() => new Response(''), { paths: { '/cars': { get: {}, post: {} } } })
  expect(none.state).toBe('na')
  const away = await run(() => new Response(''), { servers: [{ url: 'https://api.other.example' }] })
  expect(away.state).toBe('na')
  for (const { asked } of [none, away]) expect(asked.some(line => line.includes('/api/'))).toBe(false)
})
test('a rate limit is not measured', async () =>
  expect(await run(() => new Response('', { status: 429 }))).toMatchObject({ state: 'error', reason: 'refused' }))
test('the server and the request come from the description', () => {
  expect(serverOf({ url: 'https://acme.example/v2/swagger.json', value: { swagger: '2.0', basePath: '/v2' } })).toBe('https://acme.example/v2')
  expect(serverOf({ url: 'https://acme.example/openapi.json', value: { servers: [{ url: 'https://{region}.acme.example' }] } })).toBeUndefined()
  const paths = (...listed: [string, Record<string, unknown>][]) => ({ paths: Object.fromEntries(listed.map(([path, get]) => [path, { get }])) })
  expect(failingRead(paths(['/a/{b}/c/{d}', {}], ['/a/{b}', { parameters: [{ in: 'query', required: true }] }], ['/cars/{id}/photos', {}]))?.path).toBe(
    '/cars/standards-check-missing-7f3a/photos',
  )
  expect(failingRead(paths(['/cars', {}], ['/orders', { security: [{ key: [] }] }]))?.path).toBe('/orders')
  expect(failingRead(paths(['/orders', { security: [{ key: [] }, {}] }]))).toBeUndefined()
  expect(failingRead({ ...paths(['/orders', { security: [] }]), security: [{ key: [] }] })).toBeUndefined()
})
