import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { installDeps, managerOf, withoutScripts } from './deps.ts'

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
