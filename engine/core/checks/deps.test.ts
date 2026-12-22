import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { dependencyVersion, installDeps, managerOf, withoutScripts } from './deps.ts'

const dirs: string[] = []
async function repo(files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), 'standards-deps-'))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) await Bun.write(join(dir, name), text)
  return dir
}
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

test('the lockfile names the package manager, and what the worker may run', async () => {
  expect(managerOf(await repo({ 'pnpm-lock.yaml': '' }))?.install).toEqual(['pnpm', 'install', '--frozen-lockfile'])
  expect(managerOf(await repo({ 'package-lock.json': '{}' }))?.tools).toEqual(['Bash(npm *)', 'Bash(npx *)'])
  expect(managerOf(await repo({ 'bun.lock': '', 'package-lock.json': '{}' }))?.lock).toBe('bun.lock')
  expect(managerOf(await repo({ 'package.json': '{}' }))).toBeUndefined()
})

test('installs from the lockfile; nothing to do without one; a failure keeps the end of the output', async () => {
  expect(await installDeps(await repo({ 'package.json': '{}' }), { scripts: false })).toBeUndefined()

  // bun deletes a lockfile with no packages, so npm stands in for a clean install
  const lock = '{"name":"empty","lockfileVersion":3,"requires":true,"packages":{"":{"name":"empty"}}}'
  const empty = await repo({ 'package.json': '{"name":"empty"}', 'package-lock.json': lock })
  expect(await installDeps(empty, { scripts: true })).toEqual({ command: 'npm ci', ok: true })

  const broken = await repo({
    'package.json': '{"name":"broken","dependencies":{"left-pad":"1.3.0"}}',
    'bun.lock': '{"lockfileVersion":1,"workspaces":{"":{"name":"broken"}},"packages":{}}',
  })
  const setup = await installDeps(broken, { scripts: false })
  expect(setup).toMatchObject({ command: 'bun install --frozen-lockfile --ignore-scripts', ok: false })
  expect(setup?.error).toMatch(/lockfile/i)
})

test("a check's install runs none of the repo's scripts, a fix run's does; neither sees the host's tokens", async () => {
  const lock = '{"name":"hooked","lockfileVersion":3,"requires":true,"packages":{"":{"name":"hooked"}}}'
  // the script writes what it can see of the environment: a leaked token would be in it
  const script = `node -e "require('fs').writeFileSync('ran.txt', process.env.STANDARDS_TEST_TOKEN || 'no token')"`
  const files = { 'package.json': JSON.stringify({ name: 'hooked', scripts: { postinstall: script } }), 'package-lock.json': lock }
  const restore = setEnv({ STANDARDS_TEST_TOKEN: 'host-secret' })
  try {
    const check = await repo(files)
    expect(await installDeps(check, { scripts: false })).toEqual({ command: 'npm ci --ignore-scripts', ok: true })
    expect(await Bun.file(join(check, 'ran.txt')).exists()).toBe(false)
    const fix = await repo(files)
    expect(await installDeps(fix, { scripts: true })).toEqual({ command: 'npm ci', ok: true })
    expect(await Bun.file(join(fix, 'ran.txt')).text()).toBe('no token')
  } finally {
    restore()
  }
})

test('Yarn Berry skips scripts by its setting, every other manager by --ignore-scripts', async () => {
  const berry = await repo({ 'yarn.lock': '__metadata:\n  version: 8\n' })
  expect(withoutScripts(managerOf(berry)!, berry)).toEqual({ cmd: ['yarn', 'install', '--frozen-lockfile'], env: { YARN_ENABLE_SCRIPTS: 'false' } })
  const classic = await repo({ 'yarn.lock': '# yarn lockfile v1\n' })
  expect(withoutScripts(managerOf(classic)!, classic).cmd).toEqual(['yarn', 'install', '--frozen-lockfile', '--ignore-scripts'])
})

test("a dependency's version without an install: the lockfile's at or above its folder, else its range's, else only that it is used", async () => {
  const lock =
    "lockfileVersion: '9.0'\nimporters:\n  apps/web:\n    dependencies:\n      next:\n        specifier: 'catalog:'\n        version: 16.2.1(react@19.0.0)\n"
  const dir = await repo({
    '.git/HEAD': '',
    'pnpm-lock.yaml': lock,
    'apps/web/package.json': JSON.stringify({ dependencies: { next: 'catalog:', react: '^19.1.0', odd: 'catalog:' } }),
  })
  const web = join(dir, 'apps/web')
  expect(['next', 'react', 'odd', 'vue'].map(name => dependencyVersion(web, name))).toEqual(['16.2.1', '19.1.0', '0.0.0', undefined])
  // a lockfile above the repo isn't its own
  const inner = await repo({
    'bun.lock': '{ "packages": { "next": ["next@15.0.0"] } }',
    'repo/.git/HEAD': '',
    'repo/package.json': '{"dependencies":{"next":"^14.1.0"}}',
  })
  expect(dependencyVersion(join(inner, 'repo'), 'next')).toBe('14.1.0')
})

test("private packages come from the registry the user's own .npmrc signs in to, and one that can't be read is named", async () => {
  const home = await repo({ '.npmrc': '//npm.invalid/:_authToken=fake\n' })
  const dir = await repo({
    'package.json': '{"name":"app","dependencies":{"@acme/ui":"1.0.0"}}',
    '.npmrc': '@acme:registry=https://npm.invalid/\n',
    'bun.lock':
      '{ "lockfileVersion": 1, "workspaces": { "": { "name": "app", "dependencies": { "@acme/ui": "1.0.0" } } }, "packages": { "@acme/ui": ["@acme/ui@1.0.0", "https://npm.invalid/@acme/ui/-/ui-1.0.0.tgz", {}, ""] } }',
  })
  const restore = setEnv({ HOME: home })
  try {
    const setup = await installDeps(dir, { scripts: false })
    expect(setup?.ok).toBe(false)
    // asked here, not there: the install was given this machine's address
    expect(setup?.error).toContain('127.0.0.1')
  } finally {
    restore()
  }
}, 60_000)
