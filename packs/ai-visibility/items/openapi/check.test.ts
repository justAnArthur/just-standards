import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import { parseDescription } from '../../api.ts'
import openapi, { descriptionProblems } from './check.ts'

const sites: ReturnType<typeof site>[] = []
const run = (routes: Parameters<typeof site>[0]) => {
  const served = site(routes)
  sites.push(served)
  return openapi(served.ctx())
}
const home = (links = '') =>
  html('<title>Acme</title>', `<main><h1>Acme</h1><p>Cars for hire in Bratislava, with insurance and winter tyres.</p>${links}</main>`)
const docs = (body = '') => home(`<a href="/">Home</a><h1>Our API</h1><p>Send a request with your key and read the answer: GET /v1/cars</p>${body}`)
const file =
  (value: unknown, type = 'application/json') =>
  () =>
    new Response(typeof value === 'string' ? value : JSON.stringify(value), { headers: { 'content-type': type } })
const good = {
  openapi: '3.1.0',
  info: { title: 'Acme', version: '1.0.0' },
  paths: {
    '/cars': { get: { operationId: 'listCars', summary: 'The cars for hire', responses: { 200: { description: 'The cars' } } } },
    '/cars/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true }],
      get: { operationId: 'getCar', summary: 'One car', responses: { 200: { description: 'The car' }, 404: { description: 'No such car' } } },
    },
  },
}
const yaml =
  'openapi: 3.0.3\ninfo:\n  title: Acme\n  version: "1"\npaths:\n  /cars:\n    get:\n      summary: The cars\n      responses:\n        "200":\n          description: ok\n'
afterAll(() => sites.forEach(({ server }) => server.stop(true)))

describe('a description found from the site is met', () => {
  test('at /openapi.json', async () => expect((await run({ '/': home(), '/openapi.json': file(good) })).state).toBe('pass'))
  test('by the docs, in YAML', async () =>
    expect(
      (
        await run({
          '/': home('<a href="/docs/api">API docs</a>'),
          '/docs/api': docs('<a href="/spec/openapi.yaml">Download</a>'),
          '/spec/openapi.yaml': file(yaml, 'text/yaml'),
        })
      ).state,
    ).toBe('pass'))
  test('by a docs page’s own viewer', async () =>
    expect(
      (
        await run({
          '/': home('<a href="/docs/api">API</a>'),
          '/docs/api': docs('<script>SwaggerUIBundle({ url: "/v2/swagger.json" })</script>'),
          '/v2/swagger.json': file(good),
        })
      ).state,
    ).toBe('pass'))
  test('by the API catalog', async () =>
    expect(
      (
        await run({
          '/': home(),
          '/.well-known/api-catalog': file({ linkset: [{ anchor: '/api', 'service-desc': [{ href: '/api/description' }] }] }, 'application/linkset+json'),
          '/api/description': file(good),
        })
      ).state,
    ).toBe('pass'))
})
test('a site without an API owes none', async () => {
  expect((await run({ '/': home('<a href="/rooms">Rooms</a>') })).state).toBe('na')
  expect(
    (await run({ '/': home('<a href="/blog/api">What an API is and why hotels need one</a><a href="https://stripe.example/docs">API docs</a>') })).state,
  ).toBe('na')
  // a router that answers a page, or its own data, at any address
  expect((await run({ '/': home(), '/openapi.json': home() })).state).toBe('na')
  expect((await run({ '/': home(), '/openapi.json': file({ ok: true }) })).state).toBe('na')
})
test('junk: docs without a description, an empty one and one that says nothing are not met', async () => {
  expect((await run({ '/': home('<a href="/docs/api">API documentation</a>'), '/docs/api': docs() })).state).toBe('fail')
  expect((await run({ '/': home(), '/openapi.json': file({ openapi: '3.1.0' }) })).state).toBe('fail')
  expect(
    (await run({ '/': home(), '/openapi.json': file({ ...good, paths: { '/cars/{id}': { get: { parameters: [{}], responses: { 200: {} } } } } }) })).state,
  ).toBe('fail')
})
test('a library’s reference goes to a person', async () =>
  expect(
    (
      await run({
        '/': home('<a href="/docs/api">API</a>'),
        '/docs/api': home('<h2>createStore(options)</h2><p>Returns a store. Its router registers your endpoints under a base URL. Call get() to read it.</p>'),
      })
    ).state,
  ).toBe('manual'))
test('a hostile file is told from a description in good time', () => {
  for (const part of ['#\n', 'openapi', '{']) parseDescription(part.repeat(500_000 / part.length))
})
test('docs drawn by scripts, and GraphQL, go to a person', async () => {
  expect(
    (await run({ '/': home('<a href="/docs/api">API</a>'), '/docs/api': html('<title>API</title>', '<div id="root"></div><script src="/a.js"></script>') }))
      .state,
  ).toBe('manual')
  expect((await run({ '/': home('<a href="/docs/api">API</a>'), '/docs/api': docs('<p>One GraphQL endpoint.</p>') })).state).toBe('manual')
})
test('an operation that cannot fail by its caller needs no error, and ids are used once', () => {
  expect(descriptionProblems(good)).toEqual([])
  expect(descriptionProblems({ ...good, security: [{ key: [] }] })[0]).toContain('GET /cars')
  const twice = structuredClone(good)
  twice.paths['/cars'].get.operationId = 'getCar'
  expect(descriptionProblems(twice)).toEqual(['the operationId getCar is used more than once'])
})
test('only an OpenAPI document is read as one', () => {
  expect(parseDescription(yaml)).toMatchObject({ openapi: '3.0.3' })
  expect(parseDescription('# API\n\npaths are described below')).toBeUndefined()
  expect(parseDescription('[]')).toBeUndefined()
})
