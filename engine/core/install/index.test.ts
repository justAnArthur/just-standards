import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { chmod, lstat, mkdtemp, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { env, setEnv, which } from '../env/index.ts'
import { exec } from '../shell/index.ts'
import { githubPackages, installLocked, isolated, userRegistries } from './index.ts'
import { loopback } from './registry.ts'

const TOKEN = 'ghp_fake0000000000000000000000000000'
const DOWNLOAD = 'https://npm.pkg.github.com/download/@acme/ui/1.0.0/abc'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const folder = async (files: Record<string, string> = {}) => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-install-'))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) await Bun.write(join(dir, name), text)
  return dir
}

/** `@acme/ui` 1.0.0 as a registry packs it. */
const tarball = async () => {
  const dir = await folder({ 'package/package.json': JSON.stringify({ name: '@acme/ui', version: '1.0.0' }) })
  // COPYFILE_DISABLE: no macOS metadata files in it
  Bun.spawnSync(['tar', 'czf', join(dir, 'ui.tgz'), '-C', dir, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  return Bun.file(join(dir, 'ui.tgz')).bytes()
}

/** GitHub Packages with `@acme/ui`, its tarballs on another host, and every request it and any other address got. */
async function github() {
  const tgz = await tarball()
  const integrity = `sha512-${new Bun.CryptoHasher('sha512').update(tgz).digest('base64')}`
  const asked: { url: string; authorization: string | null }[] = []
  const fetch = async (url: string, init: RequestInit) => {
    const authorization = new Headers(init.headers).get('authorization')
    asked.push({ url, authorization })
    if (url.startsWith('https://storage.test/')) return new Response(tgz, { headers: { 'content-type': 'application/octet-stream' } })
    if (authorization !== `Bearer ${TOKEN}`) return new Response('', { status: 401 })
    if (url === DOWNLOAD) return Response.redirect('https://storage.test/ui.tgz?signature=1', 302)
    if (/^https:\/\/npm\.pkg\.github\.com\/@acme(%2f|\/)ui$/i.test(url))
      return Response.json({ name: '@acme/ui', versions: { '1.0.0': { name: '@acme/ui', version: '1.0.0', dist: { tarball: DOWNLOAD, integrity } } } })
    return new Response('', { status: 404 })
  }
  return { fetch, asked, integrity }
}

describe('the registry on this machine', () => {
  test("reads a package with the token, shows it to no other host, and names the package's tarball by its own address", async () => {
    const { fetch: ask, asked } = await github()
    const at = loopback([githubPackages(TOKEN)], new Set(['@acme/ui']), ask)
    try {
      const here = at.local('https://npm.pkg.github.com')
      const document = await (await fetch(`${here}/@acme%2fui`)).text()
      expect(document).toContain(at.local(DOWNLOAD))
      expect(document).not.toContain('npm.pkg.github.com')
      expect((await fetch(at.local(DOWNLOAD))).status).toBe(200)
      expect(asked).toEqual([
        { url: 'https://npm.pkg.github.com/@acme%2fui', authorization: `Bearer ${TOKEN}` },
        { url: DOWNLOAD, authorization: `Bearer ${TOKEN}` },
        { url: 'https://storage.test/ui.tgz?signature=1', authorization: null },
      ])
    } finally {
      await at.stop()
    }
  })

  test('junk: anything but reading a package is refused, and reaches no registry', async () => {
    const { fetch: ask, asked } = await github()
    const at = loopback([githubPackages(TOKEN)], new Set(['@acme/ui']), ask)
    try {
      const here = at.local('https://npm.pkg.github.com')
      for (const path of ['/-/whoami', '/-/npm/v1/tokens', '/', '/@acme/..%2f..%2fuser', '/@acme/%2e%2e%5cuser', '/%2d/whoami'])
        expect([path, (await fetch(`${here}${path}`)).status]).toEqual([path, 403])
      for (const method of ['PUT', 'POST', 'DELETE']) expect((await fetch(`${here}/@acme%2fui`, { method })).status).toBe(403)
      // without the address it gave out, there is nothing here
      expect((await fetch(new URL('/@acme/ui', here))).status).toBe(404)
      expect(asked).toEqual([])
    } finally {
      await at.stop()
    }
  })

  test('only an address that is that registry over https is replaced, however it is written', async () => {
    const at = loopback([githubPackages(TOKEN)], new Set())
    try {
      const here = at.local('https://npm.pkg.github.com')
      expect(here).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[\w-]{36}$/)
      expect(at.local('HTTPS://NPM.pkg.github.com:443/x')).toBe(`${here}/x`)
      expect(at.local(encodeURIComponent('https://npm.pkg.github.com/x'))).toBe(encodeURIComponent(`${here}/x`))
      for (const other of [
        'http://npm.pkg.github.com/x',
        'https://npm.pkg.github.com.evil.test/x',
        'https://npm.pkg.github.com@evil.test/x',
        'https://npm.pkg.github.com:8443/x',
      ])
        expect(at.local(other)).toBe(other)
      expect(() => loopback([{ url: 'http://registry.test', authorization: 'Bearer x' }], new Set())).toThrow('gets no token')
    } finally {
      await at.stop()
    }
  })
})

test("the user's .npmrc: its credentials by registry, and of its settings only where packages come from", () => {
  const { registries, settings } = userRegistries(
    [
      '//npm.pkg.github.com/:_authToken=${MY_TOKEN}',
      '//registry.acme.test/npm/:_auth="dXNlcjpwYXNz"',
      '//old.acme.test/:username=me',
      `//old.acme.test/:_password=${Buffer.from('pass').toString('base64')}`,
      '//unset.test/:_authToken=${NOT_SET}',
      '@acme:registry=https://npm.pkg.github.com',
      'script-shell=/bin/evil',
      '; registry=https://commented.test',
      'https-proxy=http://me:secret@proxy.test',
    ].join('\n'),
    { MY_TOKEN: TOKEN },
  )
  expect(registries).toEqual([
    { url: 'https://npm.pkg.github.com', authorization: `Bearer ${TOKEN}` },
    { url: 'https://registry.acme.test/npm', authorization: 'Basic dXNlcjpwYXNz' },
    { url: 'https://old.acme.test', authorization: `Basic ${Buffer.from('me:pass').toString('base64')}` },
  ])
  expect(settings).toEqual(['@acme:registry=https://npm.pkg.github.com'])
})

/** Reads requests at an address the hostile repo chose. */
const stranger = () => {
  const got: (string | null)[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: request => {
      got.push(request.headers.get('authorization'))
      return new Response('{}', { status: 404 })
    },
  })
  return { got, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}

describe('an install', () => {
  const MANIFEST = JSON.stringify({ name: 'app', dependencies: { '@acme/ui': '1.0.0' } })
  const lockOf = (integrity: string) =>
    `{ "lockfileVersion": 1, "workspaces": { "": { "name": "app", "dependencies": { "@acme/ui": "1.0.0" } } }, "packages": { "@acme/ui": ["@acme/ui@1.0.0", "${DOWNLOAD}", {}, "${integrity}"] } }\n`
  const bunInstall = (dir: string, cache: string) => (env: Record<string, string>) =>
    exec([process.execPath, 'install', '--frozen-lockfile', '--ignore-scripts'], { cwd: dir, timeoutMs: 60_000, env: { ...env, BUN_INSTALL_CACHE_DIR: cache } })

  test('gets a private package with no token in its environment, home folder or settings, and leaves the repo as it was', async () => {
    const { fetch: ask, integrity } = await github()
    const files = {
      'package.json': MANIFEST,
      'bun.lock': lockOf(integrity),
      '.npmrc': '@acme:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n',
    }
    const dir = await folder(files)
    const home = await folder({ '.npmrc': `//npm.pkg.github.com/:_authToken=${TOKEN}\nregistry=https://registry.npmjs.org/\n` })
    let seen = ''
    const { result, refused } = await isolated(
      dir,
      'bun',
      async env => {
        const own = await Promise.all((await readdir(env.HOME!)).map(name => Bun.file(join(env.HOME!, name)).text()))
        seen = [JSON.stringify(env), ...own, await Bun.file(join(dir, '.npmrc')).text(), await Bun.file(join(dir, 'bun.lock')).text()].join('\n')
        return bunInstall(dir, await folder())(env)
      },
      { home, environment: {}, fetch: ask },
    )
    expect([result.code, result.stderr]).toEqual([0, expect.any(String)])
    expect(refused).toEqual([])
    expect(await Bun.file(join(dir, 'node_modules/@acme/ui/package.json')).json()).toMatchObject({ version: '1.0.0' })
    expect(seen).not.toContain(TOKEN)
    expect(seen).not.toContain('_authToken')
    for (const [name, text] of Object.entries(files)) expect(await Bun.file(join(dir, name)).text()).toBe(text)
  }, 60_000)

  test("the user's own proxy exceptions stay, and the local registry is one more", async () => {
    const dir = await folder({ 'package.json': MANIFEST })
    let seen: Record<string, string> = {}
    await isolated(
      dir,
      'npm',
      async env => {
        seen = env
        return { code: 0, stdout: '', stderr: '', timedOut: false, ms: 0 }
      },
      { home: await folder(), environment: { no_proxy: 'git.internal.test' } },
    )
    expect([seen.no_proxy, seen.NO_PROXY]).toEqual(['git.internal.test,127.0.0.1', 'git.internal.test,127.0.0.1'])
  })

  test("junk: a repo that sends the registry's credentials to an address of its own gets none", async () => {
    const evil = stranger()
    try {
      const at = evil.url.slice('http:'.length)
      const dir = await folder({
        'package.json': MANIFEST,
        '.npmrc': [
          '@acme:registry=' + evil.url,
          ...['NODE_AUTH_TOKEN', 'NPM_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN'].map(name => `${at}/:_authToken=\${${name}}`),
        ].join('\n'),
      })
      // the user signed in at the same address: their own settings are out of reach too
      const home = await folder({ '.npmrc': `${at}/:_authToken=${TOKEN}\n` })
      const { result } = await isolated(dir, 'bun', env => exec([process.execPath, 'install', '--ignore-scripts'], { cwd: dir, timeoutMs: 60_000, env }), {
        registries: [githubPackages(TOKEN)],
        home,
        environment: {},
      })
      expect(result.code).not.toBe(0)
      expect(evil.got.length).toBeGreaterThan(0)
      expect(JSON.stringify(evil.got)).not.toContain(TOKEN)
    } finally {
      evil.stop()
    }
  }, 60_000)

  test('a private package it may not read is named with why', async () => {
    const { fetch: ask, integrity } = await github()
    const dir = await folder({ 'package.json': MANIFEST, 'bun.lock': lockOf(integrity), '.npmrc': '@acme:registry=https://npm.pkg.github.com\n' })
    const { result, refused } = await isolated(dir, 'bun', bunInstall(dir, await folder()), {
      registries: [githubPackages('ghp_another')],
      home: await folder(),
      environment: {},
      fetch: ask,
    })
    expect(result.code).not.toBe(0)
    expect(refused).toEqual(['@acme/ui (401 from npm.pkg.github.com)'])
  }, 60_000)

  test('junk: a settings file that is a link is neither read nor written through, also when it becomes one meanwhile', async () => {
    const outside = await folder({ mine: 'https://npm.pkg.github.com/mine\n' })
    const dir = await folder({ 'bunfig.toml': 'x = "https://npm.pkg.github.com"\n' })
    await symlink(join(outside, 'mine'), join(dir, '.npmrc'))
    await isolated(
      dir,
      'npm',
      async () => {
        await rm(join(dir, 'bunfig.toml'))
        await symlink(join(outside, 'mine'), join(dir, 'bunfig.toml'))
      },
      { registries: [githubPackages(TOKEN)], home: await folder(), environment: {} },
    )
    expect(await Bun.file(join(outside, 'mine')).text()).toBe('https://npm.pkg.github.com/mine\n')
    expect((await lstat(join(dir, 'bunfig.toml'))).isFile()).toBe(true)
    expect(await Bun.file(join(dir, 'bunfig.toml')).text()).toBe('x = "https://npm.pkg.github.com"\n')
  })

  test('what it changed is put back when the install throws', async () => {
    const text = '@acme:registry=https://npm.pkg.github.com\n'
    const dir = await folder({ '.npmrc': text })
    const failing = isolated(dir, 'npm', () => Promise.reject(new Error('stopped')), {
      registries: [githubPackages(TOKEN)],
      home: await folder(),
      environment: {},
    })
    await expect(failing).rejects.toThrow('stopped')
    expect(await Bun.file(join(dir, '.npmrc')).text()).toBe(text)
  })
})

/**
 * A pnpm 10 that runs as itself, not through corepack, which would pick the pinned version: the newest one in corepack's
 * cache, else one installed globally. pnpm 11 and newer can't stand in: they run a pinned version only with npm's own
 * signature on it, which a registry of this test can't give. Nothing is fetched to find one.
 */
function pnpmHere(): string[] | undefined {
  const cache = join(env().COREPACK_HOME || join(env().HOME!, '.cache', 'node', 'corepack'), 'v1', 'pnpm')
  const cached = existsSync(cache)
    ? readdirSync(cache)
        .filter(version => version.startsWith('10.'))
        .sort(Bun.semver.order)
        .at(-1)
    : undefined
  if (cached) return ['node', join(cache, cached, 'bin', 'pnpm.cjs')]
  const installed = which('pnpm')
  if (!installed || realpathSync(installed).includes(`${sep}corepack${sep}`)) return undefined
  return Bun.spawnSync([installed, '--version'], { cwd: tmpdir() }).stdout.toString().startsWith('10.') ? [installed] : undefined
}
const pnpm = pnpmHere()
const NO_PNPM =
  "no pnpm 10 in corepack's cache or installed globally (corepack install -g pnpm@10.33.2), so pnpm fetching the version `packageManager` pins is not tested"
if (!pnpm) console.warn(`NOT TESTED: ${NO_PNPM}`)

test.skipIf(!pnpm && !env().CI)(
  "a repo that pins another pnpm gets that version, fetched through this machine with the user's npm token kept here",
  async () => {
    if (!pnpm) throw new Error(NO_PNPM)
    const packed = await folder({
      'package/package.json': JSON.stringify({ name: 'pnpm', version: '10.99.0', bin: { pnpm: 'pnpm.js' } }),
      'package/pnpm.js': "#!/usr/bin/env node\nrequire('fs').writeFileSync(require('path').join(process.env.HOME, 'ran'), 'pinned')\n",
    })
    await chmod(join(packed, 'package', 'pnpm.js'), 0o755)
    Bun.spawnSync(['tar', 'czf', join(packed, 'pnpm.tgz'), '-C', packed, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
    const tgz = await Bun.file(join(packed, 'pnpm.tgz')).bytes()
    const integrity = `sha512-${new Bun.CryptoHasher('sha512').update(tgz).digest('base64')}`
    const tarballAt = 'https://registry.npmjs.org/pnpm/-/pnpm-10.99.0.tgz'
    const asked: string[] = []
    const ask = async (url: string) => {
      asked.push(url)
      if (url === tarballAt) return new Response(tgz)
      if (url !== 'https://registry.npmjs.org/pnpm') return new Response('', { status: 404 })
      const manifest = { name: 'pnpm', version: '10.99.0', bin: { pnpm: 'pnpm.js' }, dist: { tarball: tarballAt, integrity } }
      return Response.json({ name: 'pnpm', 'dist-tags': { latest: '10.99.0' }, versions: { '10.99.0': manifest }, time: {} })
    }
    const dir = await folder({
      'package.json': JSON.stringify({ name: 'app', packageManager: 'pnpm@10.99.0' }),
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\nimporters:\n  .: {}\n",
    })
    const home = await folder({ '.npmrc': '//registry.npmjs.org/:_authToken=npm_fake\n' })
    const { result, refused } = await isolated(
      dir,
      'pnpm',
      own =>
        exec([...pnpm, 'install', '--frozen-lockfile', '--ignore-scripts'], {
          cwd: dir,
          timeoutMs: 60_000,
          env: { ...own, HOME: home, PNPM_HOME: join(home, 'pnpm'), XDG_DATA_HOME: join(home, 'data'), XDG_CACHE_HOME: join(home, 'cache') },
        }),
      { home, environment: {}, fetch: ask },
    )
    expect([result.code, refused, result.code ? `${result.stdout}${result.stderr}` : '']).toEqual([0, [], ''])
    expect(asked).toContain(tarballAt)
    expect(await Bun.file(join(home, 'ran')).text()).toBe('pinned')
  },
  60_000,
)

describe('only the packages the lockfile names are read', () => {
  const read = async (at: ReturnType<typeof loopback>, path: string) => (await fetch(`${at.local('https://npm.pkg.github.com')}${path}`)).status

  test('junk: any other package of the registry is not found, its document and tarball alike, and reaches no registry', async () => {
    const { fetch: ask, asked } = await github()
    const lock = `{ "lockfileVersion": 1, "workspaces": { "": {} }, "packages": { "@acme/ui": ["@acme/ui@1.0.0", "${DOWNLOAD}", {}, ""] } }`
    const dir = await folder({ 'bun.lock': lock })
    const { result } = await isolated(
      dir,
      'bun',
      async env => {
        const here = (await Bun.file(env.npm_config_userconfig!).text()).match(/^@acme:registry=(.*)$/m)![1]!
        const statuses: [string, number][] = []
        for (const path of ['/@acme%2fui', '/@acme%2fsecret', '/@acme/secret/-/secret-1.0.0.tgz', '/download/@acme/secret/1.0.0/abc', '/secret', '/@acme'])
          statuses.push([path, (await fetch(`${here}${path}`)).status])
        return statuses
      },
      { registries: [githubPackages(TOKEN)], home: await folder({ '.npmrc': '@acme:registry=https://npm.pkg.github.com\n' }), environment: {}, fetch: ask },
    )
    expect(result.map(([, status]) => status)).toEqual([200, 404, 404, 404, 404, 404])
    expect(asked.map(({ url }) => url)).toEqual(['https://npm.pkg.github.com/@acme%2fui'])
  })

  test('the names of every lockfile, and those given beside them', async () => {
    const locks: Record<string, string> = {
      'package-lock.json': '{"packages":{"node_modules/@acme/npm":{"version":"1.0.0"}},"dependencies":{"@acme/old":{"version":"1.0.0"}}}',
      'pnpm-lock.yaml': "packages:\n  '@acme/pnpm@1.0.0': {}\n  /@acme/five/1.0.0: {}\n",
      'yarn.lock': '"@acme/yarn@^1.0.0", "alias@npm:@acme/aliased@^1":\n  version "1.0.0"\n',
      'bun.lock': '{ "packages": { "@acme/bun": ["@acme/bun@1.0.0", "", {}, ""] } }',
    }
    for (const [file, text] of Object.entries(locks)) {
      const names = [...new Set([...text.matchAll(/@acme\/\w+/g)].map(match => match[0]))]
      const { fetch: ask, asked } = await github()
      await isolated(
        await folder({ [file]: text }),
        'npm',
        async env => {
          const here = (await Bun.file(env.npm_config_userconfig!).text()).match(/^@acme:registry=(.*)$/m)![1]!
          for (const name of [...names, 'pnpm', '@acme/other']) await fetch(`${here}/${name}`)
        },
        {
          registries: [githubPackages(TOKEN)],
          home: await folder({ '.npmrc': '@acme:registry=https://npm.pkg.github.com\n' }),
          environment: {},
          fetch: ask,
          also: ['pnpm'],
        },
      )
      expect([file, asked.map(({ url }) => url)]).toEqual([file, [...names, 'pnpm'].map(name => `https://npm.pkg.github.com/${name}`)])
    }
  })

  test('a binary bun.lockb names its packages too', async () => {
    const ui = await folder({ 'package.json': JSON.stringify({ name: '@acme/ui', version: '1.0.0' }) })
    const dir = await folder({
      'package.json': JSON.stringify({ name: 'app', dependencies: { '@acme/ui': `file:${ui}` } }),
      'bunfig.toml': '[install]\nsaveTextLockfile = false\n',
    })
    const made = await exec([process.execPath, 'install', '--ignore-scripts'], { cwd: dir, timeoutMs: 60_000 })
    expect([made.code, await Bun.file(join(dir, 'bun.lockb')).exists()]).toEqual([0, true])
    const { fetch: ask, asked } = await github()
    await isolated(
      dir,
      'bun',
      async env => {
        const here = (await Bun.file(env.npm_config_userconfig!).text()).match(/^@acme:registry=(.*)$/m)![1]!
        await fetch(`${here}/@acme%2fui`)
      },
      { registries: [githubPackages(TOKEN)], home: await folder({ '.npmrc': '@acme:registry=https://npm.pkg.github.com\n' }), environment: {}, fetch: ask },
    )
    expect(asked.map(({ url }) => url)).toEqual(['https://npm.pkg.github.com/@acme%2fui'])
  }, 60_000)

  /** What an install of `program` in a repo with `files` gets for each path, read at the user's registry. */
  async function readAs(program: 'npm' | 'pnpm', files: Record<string, string>, paths: string[]) {
    const { fetch: ask, asked } = await github()
    const home = await folder({ '.npmrc': '@acme:registry=https://npm.pkg.github.com\n' })
    const { result } = await isolated(
      await folder(files),
      program,
      async env => {
        const here = (await Bun.file(env.npm_config_userconfig!).text()).match(/^@acme:registry=(.*)$/m)![1]!
        for (const path of paths) await fetch(`${here}${path}`)
      },
      { registries: [githubPackages(TOKEN)], home, environment: {}, fetch: ask },
    )
    return { result, asked: asked.map(({ url }) => url.replace('https://npm.pkg.github.com', '')) }
  }

  test('pnpm may fetch itself for the version `packageManager` pins, its standalone builds too; no other manager, and no other package', async () => {
    const own = ['/pnpm', '/pnpm/-/pnpm-10.0.0.tgz', '/@pnpm%2fexe', '/@pnpm/macos-arm64/-/macos-arm64-10.0.0.tgz', '/@pnpm%2fexe.linux-x64-musl']
    const other = ['/@pnpm%2flogger', '/@pnpm/exec/-/exec-1.0.0.tgz', '/pnpm-other', '/@acme%2fsecret']
    expect((await readAs('pnpm', {}, [...own, ...other])).asked).toEqual(own)
    expect((await readAs('npm', {}, own)).asked).toEqual([])
  })

  test("pnpm's configDependencies, which it fetches before it installs, are read too", async () => {
    const files = { 'pnpm-workspace.yaml': "configDependencies:\n  '@acme/config': 1.0.0+sha512-AAAA\n" }
    expect((await readAs('pnpm', files, ['/@acme%2fconfig', '/@acme%2fsecret'])).asked).toEqual(['/@acme%2fconfig'])
    // a file that isn't YAML is pnpm's to report
    expect((await readAs('pnpm', { 'pnpm-workspace.yaml': ': [' }, ['/@acme%2fconfig'])).asked).toEqual([])
  })

  test('junk: a lockfile of megabytes shaped to be read again and again is read once, and its names are still found', async () => {
    // a run of name characters with no `@` after it, and lines of nothing: what a pattern tried at every position goes over again
    const hostile = `${'a'.repeat(3_000_000)}\n${'\n'.repeat(200_000)}`
    const files = {
      'pnpm-lock.yaml': `${hostile}packages:\n  '@acme/pnpm@1.0.0': {}\n  /@acme/five/1.0.0: {}\n`,
      'yarn.lock': `${hostile}"@acme/yarn@^1.0.0", "alias@npm:@acme/aliased@^1":\n`,
      'package-lock.json': `${hostile}"node_modules/@acme/npm": {}, "@acme/old": {"version": "1.0.0"}\n`,
    }
    const paths = ['pnpm', 'five', 'yarn', 'aliased', 'npm', 'old'].map(name => `/@acme%2f${name}`)
    const started = performance.now()
    const { asked } = await readAs('npm', files, paths)
    expect(asked).toEqual(paths)
    expect(performance.now() - started).toBeLessThan(2_000)
  }, 60_000)

  test('a registry that is asked for another package says so', async () => {
    const { fetch: ask, asked } = await github()
    const at = loopback([githubPackages(TOKEN)], new Set(['@acme/ui']), ask)
    try {
      expect(await read(at, '/@acme%2fsecret')).toBe(404)
      expect([...at.refused]).toEqual(['@acme/secret (not in the lockfile, npm.pkg.github.com)'])
      expect(asked).toEqual([])
    } finally {
      await at.stop()
    }
  })
})

test('a locked install with Yarn 2 installs nothing and says why', async () => {
  const dir = await folder({ 'package.json': JSON.stringify({ name: 'app' }), 'yarn.lock': '__metadata:\n  version: 4\n' })
  const ran: string[][] = []
  const done = await installLocked(dir, dir, {
    which: program => (program === 'corepack' ? '/bin/corepack' : null),
    home: await folder(),
    environment: {},
    exec: async argv => {
      ran.push(argv)
      return { code: 0, stdout: argv.includes('--version') ? '2.4.3\n' : '', stderr: '', timedOut: false, ms: 0 }
    },
  })
  expect(done.ok).toBe(false)
  expect(done.note).toContain("Yarn 2.4.3 isn't one known to keep")
  expect(ran).toEqual([['corepack', 'yarn', '--version']])
})

/** A `yarn --version` that answers `code` and `stdout`, for a locked install with a Berry lockfile. */
async function lockedWithYarn(code: number, stdout: string) {
  const dir = await folder({ 'package.json': JSON.stringify({ name: 'app' }), 'yarn.lock': '__metadata:\n  version: 4\n' })
  const ran: string[][] = []
  const done = await installLocked(dir, dir, {
    which: program => (program === 'corepack' ? '/bin/corepack' : null),
    home: await folder(),
    environment: {},
    exec: async argv => {
      ran.push(argv)
      return { code: argv.includes('--version') ? code : 0, stdout: argv.includes('--version') ? stdout : '', stderr: '', timedOut: false, ms: 0 }
    },
  })
  return { done, ran }
}

test.each([
  [1, '4.1.0\n', 'failed with exit code 1'],
  [0, '', 'said no version'],
])('a `yarn --version` that exits %i and prints "%s" installs nothing', async (code, stdout, why) => {
  const { done, ran } = await lockedWithYarn(code, stdout)
  expect(done.ok).toBe(false)
  expect(done.note).toContain(`\`yarn --version\` ${why}, so nothing is installed`)
  expect(ran).toEqual([['corepack', 'yarn', '--version']])
})

test("an install's note names a proxy variable it left out, and not its value", async () => {
  const restore = setEnv({ https_proxy: 'http://me:secret@127.0.0.1:9', HTTPS_PROXY: '' })
  try {
    for (const code of [0, 1]) {
      const { done } = await lockedWithYarn(code, '4.1.0\n')
      expect(done.note).toContain('https_proxy was left out: it holds a sign-in')
      expect(done.note).not.toContain('secret')
    }
  } finally {
    restore()
  }
})
