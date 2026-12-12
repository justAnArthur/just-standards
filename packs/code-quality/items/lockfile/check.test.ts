import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const repo = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return dir
}
const run = async (files: Record<string, string>, at = '') => check(contextOf({ path: `${await repo(files)}${at}` }))

const manifest = JSON.stringify({
  name: 'site',
  dependencies: { next: '^16.0.0', react: '^19.0.0', ui: 'workspace:*' },
  devDependencies: { typescript: '^5.9.0' },
})
const npmLock = (names: string[]) =>
  JSON.stringify({
    name: 'site',
    lockfileVersion: 3,
    packages: {
      '': { name: 'site' },
      ...Object.fromEntries(
        names.map(name => [`node_modules/${name}`, { version: '1.0.0', resolved: `https://registry.npmjs.org/${name}/-/${name}-1.0.0.tgz` }]),
      ),
    },
  })
const pnpmLock = (names: string[]) =>
  `lockfileVersion: '9.0'\n\npackages:\n\n${names.map(name => `  ${name}@1.0.0:\n    resolution: {integrity: sha512-x}\n`).join('\n')}`

test('a committed lockfile pinning every package the manifest asks for passes; workspace links need no pin', async () => {
  const outcome = await run({ 'package.json': manifest, 'package-lock.json': npmLock(['next', 'react', 'typescript']) })
  expect(outcome).toMatchObject({ state: 'pass', evidence: expect.stringContaining('package-lock.json committed') })
})

test('no lockfile fails', async () => {
  expect(await run({ 'package.json': manifest })).toMatchObject({ state: 'fail', evidence: expect.stringContaining('no lockfile is committed') })
})

test('junk: an empty or copied-in lockfile that pins nothing the manifest asks for fails', async () => {
  const empty = await run({ 'package.json': manifest, 'package-lock.json': npmLock([]) })
  expect(empty).toMatchObject({ state: 'fail', evidence: expect.stringContaining('pins no version of next, react, typescript') })
  const stale = await run({ 'package.json': manifest, 'pnpm-lock.yaml': pnpmLock(['next', 'react']) })
  expect(stale).toMatchObject({ state: 'fail', evidence: expect.stringContaining('pins no version of typescript') })
})

test('junk: two package managers’ lockfiles side by side fail', async () => {
  const names = ['next', 'react', 'typescript']
  const outcome = await run({ 'package.json': manifest, 'package-lock.json': npmLock(names), 'pnpm-lock.yaml': pnpmLock(names) })
  expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining('lockfiles of 2 package managers') })
})

test('a monorepo app installs from the root lockfile above it, which must pin what the app asks for', async () => {
  const root = { 'package.json': JSON.stringify({ name: 'mono', private: true, devDependencies: { turbo: '^2.0.0' } }), 'apps/www/package.json': manifest }
  expect(await run({ ...root, 'pnpm-lock.yaml': pnpmLock(['turbo', 'next', 'react', 'typescript']) }, '/apps/www')).toMatchObject({ state: 'pass' })
  expect(await run({ ...root, 'pnpm-lock.yaml': pnpmLock(['turbo']) }, '/apps/www')).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('../../pnpm-lock.yaml pins no version of next, react, typescript, which package.json asks for'),
  })
})

test('a repo whose package.json asks for no registry package is na', async () => {
  expect(await run({ 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node t.js' } }) })).toMatchObject({ state: 'na' })
})

test('pnpm catalog: ranges are registry packages the lockfile must pin (precision corpus, 2026-12-12)', async () => {
  const catalog = JSON.stringify({ name: 'web', dependencies: { next: 'catalog:', react: 'catalog:react19' } })
  expect(await run({ 'package.json': catalog, 'pnpm-lock.yaml': pnpmLock(['next', 'react']) })).toMatchObject({ state: 'pass' })
  expect(await run({ 'package.json': catalog, 'pnpm-lock.yaml': pnpmLock(['next']) })).toMatchObject({ state: 'fail' })
})
