import { afterAll, describe, expect, test } from 'bun:test'
import { lstat, mkdtemp, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exec } from '../shell/index.ts'
import { githubPackages, isolated, userRegistries } from './index.ts'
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
    const at = loopback([githubPackages(TOKEN)], ask)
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
    const at = loopback([githubPackages(TOKEN)], ask)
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
    const at = loopback([githubPackages(TOKEN)])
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
      expect(() => loopback([{ url: 'http://registry.test', authorization: 'Bearer x' }])).toThrow('gets no token')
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
