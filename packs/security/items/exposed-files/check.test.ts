import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import exposedFiles from './check.ts'

const page = html('<title>Acme</title>', '<h1>Acme</h1>')
const text =
  (body: string | Uint8Array, type = 'text/plain') =>
  () =>
    new Response(body, { headers: { 'content-type': type } })

// A soft 404: every path answers the home page with 200.
const soft = site({ '/': page }, [])
const softAll = Bun.serve({ port: 0, fetch: () => new Response(page, { headers: { 'content-type': 'text/html' } }) })
const leaky = site({
  '/': page,
  '/.git/HEAD': text('ref: refs/heads/main\n'),
  '/.env': text('DATABASE_URL=postgres://u:p@db/x\nSTRAPI_TOKEN=abc\n'),
  '/.DS_Store': text(new Uint8Array([0, 0, 0, 1, 66, 117, 100, 49, 0, 0]), 'application/octet-stream'),
  // an HTML page at a JSON path is a soft 404, not the settings file
  '/.vscode/settings.json': text('<!doctype html><html><body>404</body></html>', 'text/html'),
})
const forbidden = Bun.serve({ port: 0, fetch: () => new Response('Forbidden', { status: 403 }) })
// /.env and /.git/HEAD blocked, but a copy of .env, the git index and a backup named after the host still served
const copies = site({
  '/': page,
  '/.env': () => new Response('Not found', { status: 404 }),
  '/.git/HEAD': () => new Response('Forbidden', { status: 403 }),
  '/.env.bak': text('STRIPE_SECRET_KEY=sk_live_x\n'),
  '/.git/index': text(new Uint8Array([0x44, 0x49, 0x52, 0x43, 0, 0, 0, 2]), 'application/octet-stream'),
  '/localhost.zip': text(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 20, 0]), 'application/zip'),
})
// a plain-text soft 404 is no Subversion working copy
const plain = Bun.serve({ port: 0, fetch: () => new Response('404\n') })
afterAll(() => {
  for (const server of [soft.server, softAll, leaky.server, forbidden, copies.server, plain]) server.stop(true)
})

const ctx = (url: string) => ({ ...soft.ctx(), asset: { id: 'site', kind: 'website' as const, url } })

test('404s and soft 404 pages pass', async () => {
  expect((await exposedFiles(soft.ctx())).state).toBe('pass')
  const outcome = await exposedFiles(ctx(`http://localhost:${softAll.port}`))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain("answered 200 with a page that isn't the file")
})

test('a host refusing the home page too is an error, never met', async () => {
  expect(await exposedFiles(ctx(`http://localhost:${forbidden.port}`))).toMatchObject({ state: 'error', reason: 'refused' })
})

/** A site whose home page answers, and `answer` for every other path. */
const host = async (answer: (path: string) => Response) => {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      return pathname === '/' ? new Response(page, { headers: { 'content-type': 'text/html' } }) : answer(pathname)
    },
  })
  const outcome = await exposedFiles(ctx(`http://localhost:${server.port}`))
  server.stop(true)
  return outcome
}
const notFound = () => new Response('Not found', { status: 404 })
const denied = (headers: Record<string, string> = {}) => new Response('Forbidden', { status: 403, headers })

test("Apache's default, 403 on dotfiles and 404 elsewhere, passes", async () => {
  const outcome = await host(path => (path.startsWith('/.') ? denied() : notFound()))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('answered 403/404')
})

test("a firewall that refuses everything but the home page is couldn't measure", async () => {
  const outcome = await host(() => denied())
  expect(outcome).toMatchObject({ state: 'error', reason: 'refused' })
  expect(outcome.evidence).toContain('refused by the host')
  expect(outcome.evidence).toContain('/.env (403)')
})

test("a challenge on one path alone is couldn't measure, the path named", async () => {
  const outcome = await host(path => (path === '/.env' ? denied({ 'cf-mitigated': 'challenge' }) : path.startsWith('/.') ? denied() : notFound()))
  expect(outcome).toMatchObject({ state: 'error', reason: 'refused' })
  expect(outcome.evidence).toContain('/.env (403)')
  expect(outcome.evidence).not.toContain('/.git/HEAD (')
  expect(outcome.evidence).toContain("answered 401/403 as the path's own rule")
})

test('the real files fail, by their content', async () => {
  const outcome = await exposedFiles(leaky.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/.git/HEAD, /.env, /.DS_Store')
  expect(outcome.evidence).not.toContain('.vscode')
  expect(outcome.evidence).toContain('environment secrets')
})

test('junk: blocking /.env and /.git/HEAD while .env.bak, .git/index and a host-named backup are served fails', async () => {
  const outcome = await exposedFiles(copies.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/.git/index, /.env.bak, /localhost.zip')
  expect(outcome.evidence).toContain('a backup archive')
})

test('a plain-text 404 body on every path passes', async () => {
  expect((await exposedFiles(ctx(`http://localhost:${plain.port}`))).state).toBe('pass')
})

test('a site that does not answer is an error', async () => {
  expect((await exposedFiles(ctx('http://localhost:1'))).state).toBe('error')
})
