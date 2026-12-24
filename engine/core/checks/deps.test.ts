import { afterAll, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { refusedYarn } from '../install/index.ts'
import type { Business, Workspace } from '../workspace/index.ts'
import { cellsOf } from './cells.ts'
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

const COREPACK_HOME = process.env.COREPACK_HOME ?? join(process.env.HOME!, '.cache', 'node', 'corepack')
/** Whether a yarn is here already: corepack may not fetch one. */
const yarn = Bun.which('yarn')
  ? Bun.spawnSync(['yarn', '--version'], { cwd: tmpdir(), env: { ...process.env, COREPACK_HOME, COREPACK_ENABLE_NETWORK: '0' } }).success
  : false
if (!yarn) console.log('no yarn on this machine: its scripts are not tested')

/** A repo whose own postinstall, and a dependency's, each write into $HOME the token variables they see. */
async function hooked(manager: 'bun' | 'yarn', home: string) {
  const script = (name: string) =>
    `require('fs').writeFileSync(require('path').join(process.env.HOME, '${name}'), Object.entries(process.env).filter(([key, value]) => /token$|_auth/i.test(key) || value.includes('fake-token')).map(([key]) => key).join())`
  const packed = await repo({
    'package/package.json': JSON.stringify({ name: 'downloads', version: '1.0.0', scripts: { postinstall: 'node post.js' } }),
    'package/post.js': script('dependency'),
  })
  const dir = await repo({
    'package.json': JSON.stringify({
      name: 'app',
      dependencies: { downloads: 'file:./downloads.tgz' },
      trustedDependencies: ['downloads'],
      scripts: { postinstall: 'node post.js' },
    }),
    'post.js': script('root'),
  })
  Bun.spawnSync(['tar', 'czf', join(dir, 'downloads.tgz'), '-C', packed, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  const locked = Bun.spawnSync([manager, 'install', '--ignore-scripts'], {
    cwd: dir,
    env: { PATH: process.env.PATH!, HOME: home, COREPACK_HOME, COREPACK_ENABLE_NETWORK: '0' },
  })
  expect(locked.success).toBe(true)
  await rm(join(dir, 'node_modules'), { recursive: true, force: true })
  return dir
}

for (const manager of ['bun', 'yarn'] as const)
  test.skipIf(manager === 'yarn' && !yarn)(
    `a fix run's ${manager} scripts run with the user's home folder, so what they download stays, and see no token`,
    async () => {
      const home = await repo({ '.npmrc': '//npm.invalid/:_authToken=fake-token-npmrc\n' })
      const restore = setEnv({ HOME: home, COREPACK_HOME, GH_TOKEN: 'fake-token-host', NODE_AUTH_TOKEN: 'fake-token-node' })
      try {
        const dir = await hooked(manager, await repo({}))
        expect(await installDeps(dir, { scripts: true })).toEqual({ command: `${manager} install --frozen-lockfile`, ok: true })
        for (const name of ['root', 'dependency']) expect([name, await Bun.file(join(home, name)).text()]).toEqual([name, ''])
      } finally {
        restore()
      }
    },
    60_000,
  )

/** Berry from corepack's cache, pinned as a repo pins it: nothing is downloaded. */
const BERRY = 'yarn@4.9.2'
const probe = await repo({ 'package.json': JSON.stringify({ packageManager: BERRY }) })
const berryHere =
  !!Bun.which('yarn') &&
  Bun.spawnSync(['yarn', '--version'], { cwd: probe, env: { ...process.env, COREPACK_HOME, COREPACK_ENABLE_NETWORK: '0' } })
    .stdout.toString()
    .startsWith('4.')
if (!berryHere)
  console.warn(`NOT TESTED: no ${BERRY} through corepack on this machine, so Yarn Berry's install scripts are not checked (corepack install -g ${BERRY})`)

test.skipIf(!berryHere)(
  "Berry runs no script of the repo or a dependency in a check's install, and each of them once in a fix run's",
  async () => {
    // one place for every run, whatever home folder a step has
    const log = await repo({})
    const script = (name: string) => `require('fs').appendFileSync(${JSON.stringify(join(log, name))}, 'ran;')`
    const packed = await repo({
      'package/package.json': JSON.stringify({ name: 'downloads', version: '1.0.0', scripts: { postinstall: 'node post.js' } }),
      'package/post.js': script('dependency'),
    })
    const make = async (home: string) => {
      const dir = await repo({
        'package.json': JSON.stringify({
          name: 'app',
          packageManager: BERRY,
          dependencies: { downloads: 'file:./downloads.tgz' },
          scripts: { postinstall: 'node post.js' },
        }),
        'post.js': script('root'),
        '.yarnrc.yml': 'enableTelemetry: false\nenableGlobalCache: false\n',
      })
      Bun.spawnSync(['tar', 'czf', join(dir, 'downloads.tgz'), '-C', packed, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
      const locked = Bun.spawnSync(['yarn', 'install', '--mode=skip-build'], {
        cwd: dir,
        env: { PATH: process.env.PATH!, HOME: home, COREPACK_HOME, COREPACK_ENABLE_NETWORK: '0', YARN_ENABLE_IMMUTABLE_INSTALLS: 'false' },
      })
      expect([locked.success, locked.stdout.toString()]).toEqual([true, expect.any(String)])
      return dir
    }
    const ran = () =>
      Promise.all(
        ['root', 'dependency'].map(name =>
          Bun.file(join(log, name))
            .text()
            .catch(() => ''),
        ),
      )
    for (const [scripts, expected] of [
      [false, ['', '']],
      [true, ['ran;', 'ran;']],
    ] as const) {
      const home = await repo({})
      const restore = setEnv({ HOME: home, COREPACK_HOME })
      try {
        const dir = await make(await repo({}))
        expect(await installDeps(dir, { scripts })).toMatchObject({ ok: true })
        expect(await ran()).toEqual([...expected])
      } finally {
        restore()
      }
    }
  },
  60_000,
)

test("Yarn 2, not known to keep a workspace's scripts off, installs nothing and says which version and what to do", async () => {
  expect(['3.0.0', '4.9.2', '1.22.22'].map(refusedYarn)).toEqual([undefined, undefined, undefined])
  const bin = await repo({ yarn: '#!/bin/sh\nif [ "$1" = --version ]; then echo 2.4.3; else touch "$(dirname "$0")/installed"; fi\n' })
  await chmod(join(bin, 'yarn'), 0o755)
  const restore = setEnv({ PATH: `${bin}:${process.env.PATH}` })
  try {
    const setup = await installDeps(await repo({ 'package.json': '{}', 'yarn.lock': '__metadata:\n  version: 4\n' }), { scripts: false })
    expect(setup).toMatchObject({ ok: false, error: expect.stringMatching(/Yarn 2\.4\.3 .*Yarn 3 or newer/) })
    expect(await Bun.file(join(bin, 'installed')).exists()).toBe(false)
  } finally {
    restore()
  }
})

test('Yarn Berry skips scripts by --mode=skip-build, every other manager by --ignore-scripts', async () => {
  const berry = await repo({ 'yarn.lock': '__metadata:\n  version: 8\n' })
  expect(withoutScripts(managerOf(berry)!, berry)).toEqual({
    cmd: ['yarn', 'install', '--frozen-lockfile', '--mode=skip-build'],
    env: { YARN_ENABLE_SCRIPTS: 'false' },
  })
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
  expect(['next', 'react', 'odd', 'vue'].map(name => dependencyVersion(web, name, new Map()))).toEqual(['16.2.1', '19.1.0', '0.0.0', undefined])
  // a lockfile above the repo isn't its own
  const inner = await repo({
    'bun.lock': '{ "packages": { "next": ["next@15.0.0"] } }',
    'repo/.git/HEAD': '',
    'repo/package.json': '{"dependencies":{"next":"^14.1.0"}}',
  })
  expect(dependencyVersion(join(inner, 'repo'), 'next', new Map())).toBe('14.1.0')
})

test('the items chosen follow the lockfile as it is at each look', async () => {
  const lock = (version: string) => JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/next': { version } } })
  const dir = await repo({ '.git/HEAD': '', 'package.json': '{"dependencies":{"next":"*"}}', 'package-lock.json': lock('15.0.0') })
  const business = { id: 'acme', packs: ['house'], assets: [{ id: 'code', kind: 'repo', path: dir }] } as unknown as Business
  const item = { key: 'house/cache', since: 1, applies_to: ['repo'], stacks: [{ name: 'next', version: '>=16' }] }
  const ws = { packs: new Map([['house', { version: 1, entries: [item] }]]) } as unknown as Workspace
  expect(cellsOf(business, ws)).toEqual([])
  await Bun.write(join(dir, 'package-lock.json'), lock('16.0.0'))
  expect(cellsOf(business, ws)).toHaveLength(1)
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

test('a `yarn --version` that fails installs nothing, and the record names a proxy variable that was left out', async () => {
  const bin = await repo({ yarn: '#!/bin/sh\nif [ "$1" = --version ]; then echo broken >&2; exit 3; else touch "$(dirname "$0")/installed"; fi\n' })
  await chmod(join(bin, 'yarn'), 0o755)
  const restore = setEnv({ PATH: `${bin}:${process.env.PATH}`, https_proxy: 'http://me:secret@127.0.0.1:9', HTTPS_PROXY: '' })
  try {
    const setup = await installDeps(await repo({ 'package.json': '{}', 'yarn.lock': '__metadata:\n  version: 4\n' }), { scripts: false })
    expect(setup).toMatchObject({ ok: false, error: expect.stringContaining('`yarn --version` failed with exit code 3, so nothing is installed: broken') })
    expect(setup?.note).toBe("https_proxy was left out: it holds a sign-in, which a repo's programs don't get")
    expect(await Bun.file(join(bin, 'installed')).exists()).toBe(false)
  } finally {
    restore()
  }
})

test('without Yarn, the install says Yarn isn’t installed', async () => {
  const bin = await repo({})
  await symlink(Bun.which('git')!, join(bin, 'git'))
  const restore = setEnv({ PATH: bin })
  try {
    const setup = await installDeps(await repo({ 'package.json': '{}', 'yarn.lock': '__metadata:\n  version: 8\n' }), { scripts: false })
    expect(setup).toMatchObject({
      ok: false,
      error: expect.stringContaining("Yarn isn't installed (`yarn --version` couldn't start), so nothing is installed"),
    })
  } finally {
    restore()
  }
})
