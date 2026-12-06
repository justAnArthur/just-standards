import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo, setEnv } from 'just-standards/sdk/testing/repo'
import depsCurrent, { behind, nodeMajor, unpinned } from './check.ts'

// A fake registry: each package's latest version (names unique to this file, as npmLatest remembers them per process).
const LATEST: Record<string, string> = { 'dc-next': '16.2.0', 'dc-react': '19.1.0', 'dc-old': '5.0.0', 'dc-zero': '0.9.0', '@types/node': '25.0.0' }
const registry = Bun.serve({
  port: 0,
  fetch(request) {
    const name = decodeURIComponent(new URL(request.url).pathname.slice(1).replace(/\/latest$/, ''))
    return LATEST[name] ? Response.json({ name, version: LATEST[name] }) : new Response('not found', { status: 404 })
  },
})
const restore = setEnv({ STANDARDS_NPM_REGISTRY: registry.url.origin })
const dirs: string[] = []
afterAll(async () => {
  registry.stop(true)
  restore()
  await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true })))
})
const check = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return depsCurrent(contextOf({ path: dir }))
}
const lockOf = (packages: Record<string, string>) =>
  JSON.stringify({
    lockfileVersion: 3,
    packages: { '': { name: 'app' }, ...Object.fromEntries(Object.entries(packages).map(([name, version]) => [`node_modules/${name}`, { version }])) },
  })

test('junk: a range that pins nothing ("latest", "*") fails', async () => {
  const outcome = await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-next': 'latest', 'dc-react': '*' } }), 'package-lock.json': lockOf({}) })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('dc-next "latest" pins no version (package.json); dc-react "*" pins no version (package.json)')
})

test('junk: a current range over an old locked version fails: the lockfile is read, not only the range', async () => {
  const outcome = await check({
    'package.json': JSON.stringify({ dependencies: { 'dc-next': '>=14', 'dc-react': '^19.0.0' } }),
    'package-lock.json': lockOf({ 'dc-next': '14.2.3', 'dc-react': '19.0.0' }),
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence: '1 of 2 direct dependencies are more than 1 major behind npm latest or unpinned: dc-next 14.2.3 → 16.2.0 (package.json)',
  })
})

test('within one major passes; 0.x counts minors; a workspace package and a git dependency are skipped', async () => {
  const outcome = await check({
    'package.json': JSON.stringify({
      workspaces: ['ui'],
      dependencies: { 'dc-next': '^15.0.0', '@acme/ui': 'workspace:*', 'from-git': 'github:o/r' },
      devDependencies: { 'dc-zero': '^0.8.0' },
    }),
    'ui/package.json': JSON.stringify({ name: '@acme/ui' }),
    'package-lock.json': lockOf({ 'dc-next': '15.3.0', 'dc-zero': '0.8.1' }),
  })
  expect(outcome).toEqual({ state: 'pass', evidence: 'all 2 direct dependencies are within 1 major of npm latest, as locked' })
})

test('without a lockfile the range is read and said so; no dependencies is n/a', async () => {
  const outcome = await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-old': '^2.0.0' } }) })
  expect(outcome.evidence).toContain('dc-old 2.0.0 → 5.0.0 (package.json, from its range: no lockfile pins it)')
  expect((await check({ 'package.json': '{}' })).state).toBe('na')
})

test('the release-line distance and unpinned ranges', () => {
  expect(behind('14.2.0', '16.0.0')).toBe(2)
  expect(behind('0.7.0', '0.9.1')).toBe(2)
  expect(behind('0.9.0', '1.0.0')).toBe(1)
  for (const range of ['latest', '*', 'x', '', 'canary', '>=0', 'x.x.x', '>= 0.0.0', 'X.x']) expect(unpinned(range)).toBe(true)
  for (const range of ['^16.0.0', '~1.2', '>=14 <17', '16.2.0', '>=14', '0.x']) expect(unpinned(range)).toBe(false)
  expect(nodeMajor('>=20.11', undefined)).toBe(20)
  expect(nodeMajor(undefined, 'v22.3.0\n')).toBe(22)
  expect(nodeMajor(undefined, 'lts/iron')).toBeUndefined()
})

test('junk: ">=0" and "x.x.x" pin nothing either', async () => {
  const outcome = await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-next': '>=0', 'dc-react': 'x.x.x' } }), 'package-lock.json': lockOf({}) })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('dc-next ">=0" pins no version (package.json); dc-react "x.x.x" pins no version (package.json)')
})

test('junk: more than a few failed lookups is an error, not a pass over what was left', async () => {
  const missing = Object.fromEntries(['a', 'b', 'c', 'd'].map(name => [`dc-gone-${name}`, '^1.0.0']))
  const outcome = await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-next': '^16.0.0', ...missing } }), 'package-lock.json': lockOf({}) })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toStartWith('the npm registry could not be asked about 4 of 5 dependencies')
})

test('@types/node follows the Node the app runs on, not npm latest', async () => {
  const lock = lockOf({ '@types/node': '22.10.0' })
  const node22 = await check({
    'package.json': JSON.stringify({ engines: { node: '>=22' }, devDependencies: { '@types/node': '^22.0.0' } }),
    'package-lock.json': lock,
  })
  expect(node22).toEqual({ state: 'pass', evidence: 'all 1 direct dependencies are within 1 major of npm latest, as locked' })
  const nvmrc = await check({ '.nvmrc': '20\n', 'package.json': JSON.stringify({ devDependencies: { '@types/node': '^22.0.0' } }), 'package-lock.json': lock })
  expect(nvmrc.state).toBe('fail')
  expect(nvmrc.evidence).toContain('@types/node 22.10.0 types another Node than the 20 it runs on (package.json)')
  const unknown = await check({ 'package.json': JSON.stringify({ devDependencies: { '@types/node': '^22.0.0' } }), 'package-lock.json': lock })
  expect(unknown.state).toBe('pass')
  expect(unknown.evidence).toEndWith('@types/node not compared (no engines.node or .nvmrc says which Node it types)')
})
