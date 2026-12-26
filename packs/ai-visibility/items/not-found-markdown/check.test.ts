import { afterAll, expect, test } from 'bun:test'
import { html } from 'just-standards/sdk/testing/web'
import notFoundMarkdown, { bodyProblem } from './check.ts'

const page = html('<title>Acme</title>', '<h1>Acme</h1><a href="/">Home</a>')
const wants = (request: Request) => /text\/markdown/.test(request.headers.get('accept') ?? '')
const md = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/markdown; charset=utf-8', vary: 'Accept' } })
const servers: { stop(now?: boolean): unknown }[] = []
/** A site that answers Markdown on its home page to an agent, and `missing` for every address it doesn't have. */
function acme(
  missing: (request: Request) => Response,
  home = (request: Request) => (wants(request) ? md('# Acme\n') : new Response(page, { headers: { 'content-type': 'text/html' } })),
) {
  const server = Bun.serve({ port: 0, fetch: request => (new URL(request.url).pathname === '/' ? home(request) : missing(request)) })
  servers.push(server)
  return { business: { id: 'acme' }, asset: { id: 'site', kind: 'website', url: `http://localhost:${server.port}` }, item: {} } as unknown as Parameters<
    typeof notFoundMarkdown
  >[0]
}
afterAll(() => servers.forEach(server => server.stop(true)))

test('a 404 in Markdown that says so and links on is met', async () => {
  const outcome = await notFoundMarkdown(
    acme(request =>
      wants(request)
        ? md('# Not found\n\nThis page is not here. See [the home page](/) or [llms.txt](/llms.txt).\n', 404)
        : new Response(page, { status: 404 }),
    ),
  )
  expect(outcome.state).toBe('pass')
})

test('a site without Markdown for agents owes none', async () => {
  const outcome = await notFoundMarkdown(
    acme(
      () => new Response(page, { status: 404, headers: { 'content-type': 'text/html' } }),
      () => new Response(page, { headers: { 'content-type': 'text/html' } }),
    ),
  )
  expect(outcome.state).toBe('na')
})

test('junk: Markdown with 200, an HTML page, and a bare "404" are not met', async () => {
  const soft = await notFoundMarkdown(acme(() => md('# Not found\n\nThis page is not here. [Home](/)')))
  expect(soft).toMatchObject({ state: 'fail', evidence: expect.stringContaining('200') })
  const web = await notFoundMarkdown(acme(() => new Response(page, { status: 404, headers: { 'content-type': 'text/html' } })))
  expect(web).toMatchObject({ state: 'fail', evidence: expect.stringContaining('text/html') })
  expect((await notFoundMarkdown(acme(() => md('404', 404)))).state).toBe('fail')
  expect((await notFoundMarkdown(acme(() => md('# Error', 500)))).state).toBe('fail')
})

test('a refusal or a rate limit is not measured', async () => {
  expect(await notFoundMarkdown(acme(() => new Response('', { status: 403 })))).toMatchObject({ state: 'error', reason: 'refused' })
})

test('what a Markdown 404 says is read in any script', () => {
  expect(bodyProblem('# ページが見つかりません\n\n[ホーム](/)')).toBeUndefined()
  expect(bodyProblem('# Stránka tu nie je\n\nhttps://acme.sk/')).toBeUndefined()
  expect(bodyProblem('# This page is not here')).toContain('links nowhere')
})
