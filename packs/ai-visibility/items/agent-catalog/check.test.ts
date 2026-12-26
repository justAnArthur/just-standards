import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import agentCatalog, { entryProblems } from './check.ts'

const sites: ReturnType<typeof site>[] = []
const run = (routes: Parameters<typeof site>[0]) => {
  const served = site({ '/': html('<title>Acme</title>', '<h1>Acme</h1>'), ...routes })
  sites.push(served)
  return agentCatalog(served.ctx())
}
const data =
  (value: unknown, type = 'application/json') =>
  () =>
    new Response(typeof value === 'string' ? value : JSON.stringify(value), { headers: { 'content-type': type } })
const entry = { identifier: 'urn:air:acme.example:cars', type: 'application/vnd.oai.openapi+json', url: '/openapi.json' }
const linkset = { linkset: [{ anchor: '/api', 'service-desc': [{ href: '/openapi.json' }], item: [{ href: '/api/orders' }] }] }
afterAll(() => sites.forEach(({ server }) => server.stop(true)))

test('well-formed catalogs whose addresses answer are met', async () => {
  const outcome = await run({
    '/.well-known/ard.json': data({ specVersion: '1.0', entries: [entry, { identifier: 'urn:air:acme.example:note', type: 'text/plain', data: 'hello' }] }),
    '/.well-known/api-catalog': data(linkset, 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"'),
    '/openapi.json': data({ openapi: '3.1.0' }),
  })
  expect(outcome).toMatchObject({ state: 'pass' })
})
test('an address that asks for a sign-in is there', async () => {
  expect((await run({ '/.well-known/ard.json': data({ entries: [entry] }), '/openapi.json': () => new Response('', { status: 401 }) })).state).toBe('pass')
})
test('a site without one owes none, and a page served for any address is none', async () => {
  expect((await run({})).state).toBe('na')
  expect((await run({ '/.well-known/ard.json': html('<title>Acme</title>'), '/.well-known/api-catalog': html('<title>Acme</title>') })).state).toBe('na')
})
test('junk: an empty catalog, a broken one, a dead address and a wrong type are not met', async () => {
  expect((await run({ '/.well-known/ard.json': data({ entries: [] }) })).state).toBe('fail')
  expect((await run({ '/.well-known/ard.json': data('{ entries: ') })).state).toBe('fail')
  expect(await run({ '/.well-known/ard.json': data({ entries: [entry] }) })).toMatchObject({ state: 'fail', evidence: expect.stringContaining('404') })
  expect(await run({ '/.well-known/api-catalog': data(linkset), '/openapi.json': data({}) })).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('linkset+json'),
  })
})
test('an address that answers a server error is not measured', async () => {
  expect((await run({ '/.well-known/ard.json': data({ entries: [entry] }), '/openapi.json': () => new Response('', { status: 503 }) })).state).toBe('error')
})
test('a host that gives any address the same words has no catalog', async () => {
  const served = Bun.serve({
    port: 0,
    fetch: request =>
      new URL(request.url).pathname === '/'
        ? new Response('<h1>Acme</h1>', { headers: { 'content-type': 'text/html' } })
        : Response.json({ error: 'not found', path: new URL(request.url).pathname }),
  })
  const { ctx, server } = site({})
  const outcome = await agentCatalog({ ...ctx(), asset: { ...ctx().asset, url: served.url.href } })
  server.stop(true)
  served.stop(true)
  expect(outcome.state).toBe('na')
})
test('an MCP server that answers only calls is not dead', async () =>
  expect(
    (await run({ '/.well-known/ard.json': data({ entries: [{ identifier: 'urn:air:acme.example:mcp', type: 'application/mcp+json', url: '/mcp' }] }) })).state,
  ).toBe('pass'))
test('an entry has an identifier, a type, and one of url and data', () => {
  expect(entryProblems(entry, 0)).toEqual([])
  expect(entryProblems({ ...entry, data: 1 }, 0)).toHaveLength(1)
  expect(entryProblems({}, 0)).toHaveLength(3)
})
