import { afterAll, beforeAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const registry = Bun.serve({
  port: 0,
  fetch: request => (new URL(request.url).pathname === '/next/latest' ? Response.json({ version: '16.4.6' }) : new Response('no', { status: 404 })),
})
const dirs: string[] = []
beforeAll(() => {
  process.env.STANDARDS_NPM_REGISTRY = `http://localhost:${registry.port}`
})
afterAll(async () => {
  registry.stop(true)
  delete process.env.STANDARDS_NPM_REGISTRY
  await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true })))
})
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

test('one major behind passes, two fail', async () => {
  expect(await run({ 'package.json': '{"dependencies":{"next":"^15.5.0"}}' })).toEqual({ state: 'pass', evidence: 'next ^15.5.0, latest 16.4.6' })
  expect(await run({ 'package.json': '{"dependencies":{"next":"13.4.19"}}' })).toEqual({
    state: 'fail',
    evidence: 'next 13.4.19 is 3 majors behind the latest 16.4.6',
  })
})

test('reads a pnpm catalog version, and names each app of a monorepo', async () => {
  const outcome = await run({
    'package.json': '{"private":true}',
    'pnpm-workspace.yaml': 'catalog:\n  next: 16.1.0\n',
    'apps/a/package.json': '{"dependencies":{"next":"catalog:"}}',
    'apps/b/package.json': '{"devDependencies":{"next":"14.2.0"}}',
  })
  expect(outcome).toEqual({ state: 'fail', evidence: 'apps/b: next 14.2.0 is 2 majors behind the latest 16.4.6' })
})

test('junk: a dist-tag with no lockfile fails, and "latest" resolved to an old major in the lockfile fails', async () => {
  expect(await run({ 'package.json': '{"dependencies":{"next":"canary"}}' })).toEqual({ state: 'fail', evidence: expect.stringContaining('dist-tag') })
  const locked = await run({
    'package.json': '{"dependencies":{"next":"latest"}}',
    'package-lock.json': JSON.stringify({ packages: { 'node_modules/next': { version: '13.5.6' } } }, null, 2),
  })
  expect(locked).toEqual({ state: 'fail', evidence: 'next 13.5.6 (package-lock.json; package.json says latest) is 3 majors behind the latest 16.4.6' })
})

test('pnpm: the importer’s next, never a scoped @payloadcms/next or a peer suffix that mentions next', async () => {
  // uteg-www's lockfile (v9), cut down: a plugin's peer suffix names @payloadcms/next@3.94.1 before next itself
  const lock = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@justanarthur/payload-plugin-seo':
        specifier: ^4.2.0
        version: 4.2.0(@payloadcms/next@3.94.1(next@16.4.6(react@19.3.1))(react@19.3.1))
      '@payloadcms/next':
        specifier: 3.94.1
        version: 3.94.1(next@16.4.6(react@19.3.1))(react@19.3.1)
      next:
        specifier: 16.4.6
        version: 16.4.6(react@19.3.1)

packages:

  '@payloadcms/next@3.94.1':
    resolution: {integrity: sha512-x}

  next@16.4.6:
    resolution: {integrity: sha512-y}

snapshots:

  '@payloadcms/next@3.94.1(next@16.4.6(react@19.3.1))(react@19.3.1)':
    dependencies:
      next: 16.4.6(react@19.3.1)
`
  expect(await run({ 'package.json': '{"dependencies":{"next":"16.4.6","@payloadcms/next":"3.94.1"}}', 'pnpm-lock.yaml': lock })).toEqual({
    state: 'pass',
    evidence: 'next 16.4.6 (pnpm-lock.yaml; package.json says 16.4.6), latest 16.4.6',
  })
  // a monorepo app's importer, not the root's or another app's
  const workspace = lock.replace('  .:\n', '  apps/old:\n    dependencies:\n      next:\n        specifier: 13.5.6\n        version: 13.5.6\n\n  apps/web:\n')
  const app = await run({
    'package.json': '{"private":true}',
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
    'apps/web/package.json': '{"dependencies":{"next":"^16.0.0"}}',
    'pnpm-lock.yaml': workspace,
  })
  expect(app).toEqual({ state: 'pass', evidence: 'next 16.4.6 (pnpm-lock.yaml; package.json says ^16.0.0), latest 16.4.6' })
})
