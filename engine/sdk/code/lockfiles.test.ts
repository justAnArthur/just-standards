import { describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { refuseRepoCode } from '../../core/shell/index.ts'
import { contextOf, gitRepo } from '../testing/repo.ts'
import { type Checkout, checkout } from './checkout.ts'
import { markDev, parseLockfile, readDirect } from './lockfiles.ts'

describe('lockfiles', () => {
  test('package-lock.json v3, with an alias, a nested copy, a workspace link and dev flags', () => {
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': { name: 'app' },
        'node_modules/next': { version: '15.1.0' },
        'node_modules/@scope/a': { version: '1.0.0', dev: true },
        'node_modules/@scope/a/node_modules/semver': { version: '5.7.1', dev: true },
        'node_modules/old': { name: 'real', version: '2.0.0' },
        'node_modules/local': { resolved: 'packages/local', link: true },
        'packages/local': { version: '0.0.1' },
      },
    }
    expect(parseLockfile('package-lock.json', JSON.stringify(lock))).toEqual([
      { name: 'next', version: '15.1.0', dev: false },
      { name: '@scope/a', version: '1.0.0', dev: true },
      { name: 'semver', version: '5.7.1', dev: true },
      { name: 'real', version: '2.0.0', dev: false },
    ])
  })
  test('production told from development by walking a lockfile that lists dependencies (bun, pnpm, yarn)', () => {
    const bun = `{
  "lockfileVersion": 1,
  "packages": {
    "next": ["next@16.4.6", "", { "dependencies": { "styled-jsx": "5.1.6", }, }, "sha512-x"],
    "styled-jsx": ["styled-jsx@5.1.6", "", {}, "sha512-y"],
    "vitest": ["vitest@3.0.0", "", { "dependencies": { "chai": "5.0.0" } }, "sha512-z"],
    "chai": ["chai@5.0.0", "", {}, "sha512-w"],
  },
}`
    const dev = (packages: { name: string; dev?: boolean }[]) => packages.filter(p => p.dev).map(p => p.name)
    expect(dev(markDev(parseLockfile('bun.lock', bun), ['next']))).toEqual(['vitest', 'chai'])
    const pnpm =
      "lockfileVersion: '9.0'\npackages:\n  next@16.2.6:\n    resolution: {integrity: sha512-y}\n  react@19.0.0:\n    resolution: {integrity: sha512-r}\n  vitest@3.0.0:\n    resolution: {integrity: sha512-v}\nsnapshots:\n  next@16.2.6(react@19.0.0):\n    dependencies:\n      react: 19.0.0\n  react@19.0.0: {}\n  vitest@3.0.0: {}\n"
    expect(dev(markDev(parseLockfile('pnpm-lock.yaml', pnpm), ['next']))).toEqual(['vitest'])
    const yarn = `# yarn lockfile v1\n\nnext@^16.0.0:\n  version "16.2.6"\n  dependencies:\n    "@next/env" "16.2.6"\n\n"@next/env@16.2.6":\n  version "16.2.6"\n\nvitest@^3:\n  version "3.0.0"\n`
    expect(dev(markDev(parseLockfile('yarn.lock', yarn), ['next']))).toEqual(['vitest'])
  })
  test('package-lock.json v1, nested dependencies and an npm: alias', () => {
    const lock = {
      lockfileVersion: 1,
      dependencies: { a: { version: '1.0.0', dependencies: { b: { version: '2.0.0', dev: true } } }, c: { version: 'npm:d@3.0.0' } },
    }
    expect(parseLockfile('package-lock.json', JSON.stringify(lock)).map(p => `${p.name}@${p.version}`)).toEqual(['a@1.0.0', 'b@2.0.0', 'd@3.0.0'])
  })
  test('pnpm-lock.yaml v9, v6 and v5 keys', () => {
    const v9 =
      "lockfileVersion: '9.0'\npackages:\n  '@acemir/cssom@0.9.31':\n    resolution: {integrity: sha512-x}\n  next@16.2.6:\n    resolution: {integrity: sha512-y}\n  tarball@https://x.dev/t.tgz:\n    resolution: {tarball: https://x.dev/t.tgz}\n"
    expect(parseLockfile('pnpm-lock.yaml', v9).map(p => `${p.name}@${p.version}`)).toEqual(['@acemir/cssom@0.9.31', 'next@16.2.6'])
    const v6 =
      "lockfileVersion: '6.0'\npackages:\n  /@babel/core@7.24.0(supports-color@7.2.0):\n    resolution: {integrity: sha512-x}\n  /react@18.2.0:\n    dev: false\n"
    expect(parseLockfile('pnpm-lock.yaml', v6).map(p => `${p.name}@${p.version}`)).toEqual(['@babel/core@7.24.0', 'react@18.2.0'])
    const v5 = 'lockfileVersion: 5.4\npackages:\n  /@types/node/18.0.0:\n    dev: true\n  /ws/8.0.0_bufferutil@4.0.0:\n    dev: false\n'
    expect(parseLockfile('pnpm-lock.yaml', v5).map(p => `${p.name}@${p.version}`)).toEqual(['@types/node@18.0.0', 'ws@8.0.0'])
  })
  test('pnpm 11+: two documents, pnpm’s own binaries then the project’s; only the project’s packages count', () => {
    const two =
      "---\nlockfileVersion: '9.0'\nimporters:\n  .:\n    packageManagerDependencies:\n      pnpm:\n        specifier: 12.4.2\n        version: 12.4.2\npackages:\n  '@pnpm/exe.linux-x64@12.4.2':\n    resolution: {integrity: sha512-a}\n---\nlockfileVersion: '9.0'\npackages:\n  next@16.2.6:\n    resolution: {integrity: sha512-y}\n"
    expect(parseLockfile('pnpm-lock.yaml', two).map(p => `${p.name}@${p.version}`)).toEqual(['next@16.2.6'])
  })
  test('package-lock.json: a git or tarball-URL dependency is no registry release', () => {
    const v3 = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'app' },
        'node_modules/left-pad': { version: '1.3.0', resolved: 'git+ssh://git@github.com/o/left-pad.git#abc' },
        'node_modules/react': { version: '19.0.0', resolved: 'https://registry.npmjs.org/react/-/react-19.0.0.tgz' },
      },
    })
    expect(parseLockfile('package-lock.json', v3).map(p => `${p.name}@${p.version}`)).toEqual(['react@19.0.0'])
    const v1 = JSON.stringify({
      lockfileVersion: 1,
      dependencies: { 'left-pad': { version: 'github:o/left-pad#abc', resolved: 'github:o/left-pad#abc' }, react: { version: '19.0.0' } },
    })
    expect(parseLockfile('package-lock.json', v1).map(p => `${p.name}@${p.version}`)).toEqual(['react@19.0.0'])
  })
  test('bun.lock: trailing commas, workspaces and git dependencies skipped', () => {
    const lock = `{
  "lockfileVersion": 1,
  "workspaces": { "": { "name": "app", }, },
  "packages": {
    "@modo/ui": ["@modo/ui@workspace:ui"],
    "next": ["next@16.4.6", "", { "dependencies": { "react": "19.3.0", }, }, "sha512-x"],
    "aliased": ["real-name@1.2.3", "", {}, "sha512-y"],
    "gitdep": ["gitdep@github:o/r#abc", {}, "abc"],
  },
}`
    expect(parseLockfile('bun.lock', lock).map(p => `${p.name}@${p.version}`)).toEqual(['next@16.4.6', 'real-name@1.2.3'])
  })
  test('yarn.lock classic and Berry', () => {
    const classic = `# yarn lockfile v1\n\n"@babel/code-frame@^7.0.0", "@babel/code-frame@^7.10.4":\n  version "7.12.13"\n  resolved "https://registry.yarnpkg.com/@babel/code-frame/-/code-frame-7.12.13.tgz#abc"\n\nalias@npm:lodash@^4:\n  version "4.17.20"\n`
    expect(parseLockfile('yarn.lock', classic).map(p => `${p.name}@${p.version}`)).toEqual(['@babel/code-frame@7.12.13', 'lodash@4.17.20'])
    const git = `# yarn lockfile v1\n\n"left-pad@github:o/left-pad#abc":\n  version "1.3.0"\n  resolved "https://codeload.github.com/o/left-pad/tar.gz/abc"\n\n"right-pad@git+https://github.com/o/r.git":\n  version "2.0.0"\n  resolved "git+https://github.com/o/r.git#def"\n\nreact@^19.0.0:\n  version "19.0.0"\n  resolved "https://npm.acme.dev/react/-/react-19.0.0.tgz"\n`
    expect(parseLockfile('yarn.lock', git).map(p => `${p.name}@${p.version}`)).toEqual(['react@19.0.0'])
    const berry = `__metadata:\n  version: 8\n\n"@babel/code-frame@npm:^7.0.0, @babel/code-frame@npm:^7.10.4":\n  version: 7.12.13\n  resolution: "@babel/code-frame@npm:7.12.13"\n\n"app@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "app@workspace:."\n`
    expect(parseLockfile('yarn.lock', berry).map(p => `${p.name}@${p.version}`)).toEqual(['@babel/code-frame@7.12.13'])
  })
})

test('a bun.lockb is printed by a bun started outside the checked repo: the guard that refuses a program started inside one lets it through', async () => {
  const dir = await gitRepo({
    'package.json': '{"name":"app","dependencies":{"dep":"file:./dep"}}',
    'dep/package.json': '{"name":"dep","version":"1.0.0"}',
    'bunfig.toml': '[install]\nsaveTextLockfile = false\n',
  })
  try {
    // a bun.lockb, as an older bun wrote it
    const install = Bun.spawnSync([process.execPath, 'install', '--no-progress'], { cwd: dir, timeout: 30_000 })
    expect(install.exitCode).toBe(0)
    // the guard every engine command passes refuses a program started in a checked repo
    refuseRepoCode([dir])
    const co = (await checkout(contextOf({ path: dir }))) as Checkout
    // read, not a reason it couldn't be
    const read = await readDirect(co, 'bun.lockb')
    expect(typeof read === 'string' ? read : 'read').toBe('read')
  } finally {
    refuseRepoCode([])
    await rm(dir, { recursive: true, force: true })
  }
})
