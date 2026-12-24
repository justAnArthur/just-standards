import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { alias } from '../../core/checks/index.ts'
import { setEnv } from '../../core/env/index.ts'
import { GITHUB_PACKAGES, prefetchScoped, scopedLatest, scopeRegistries, Unreadable } from './npm.ts'

// GitHub Packages' npm registry, served locally: the packument (it answers 405 to /latest) to a token that may read
// packages, 401 without one, 403 to a token without Packages: read, 404 for a package the token can't see.
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname.endsWith('/latest')) return new Response('', { status: 405 })
    const auth = request.headers.get('authorization')
    if (!auth) return Response.json({ error: 'authentication token not provided' }, { status: 401 })
    if (auth === 'Bearer ghs_contents_only') return Response.json({ error: 'permission_denied' }, { status: 403 })
    if (decodeURIComponent(pathname) !== '/@utegsk/ui') return Response.json({ error: 'not found' }, { status: 404 })
    return Response.json({ name: '@utegsk/ui', 'dist-tags': { beta: '2.0.0-beta.11', latest: '3.0.0' }, versions: {} })
  },
})
let unalias = alias(`https://${GITHUB_PACKAGES}`, server.url.origin)
afterAll(() => {
  unalias()
  server.stop(true)
})

const REGISTRY = `https://${GITHUB_PACKAGES}`

test('an .npmrc maps scopes to registries; comments and auth lines are not scopes', () => {
  const npmrc =
    '# @utegsk/* from GitHub Packages\n@quoted:registry="https://q.example/"\n@utegsk:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n@Other:registry = https://r.example/npm\n'
  expect(scopeRegistries(npmrc)).toEqual(
    new Map([
      ['@quoted', 'https://q.example'],
      ['@utegsk', 'https://npm.pkg.github.com'],
      ['@other', 'https://r.example/npm'],
    ]),
  )
})

test('GitHub Packages: the latest dist-tag, asked with the run’s token', async () => {
  expect(await scopedLatest('@utegsk/ui', REGISTRY, 'ghs_packages')).toBe('3.0.0')
})

test('GitHub Packages that the token can’t read are Unreadable, saying what the owner must grant', async () => {
  const why = (token: string | undefined, name = '@utegsk/ui') => scopedLatest(name, REGISTRY, token).catch((error: Error) => error)
  const none = await why(undefined)
  expect(none).toBeInstanceOf(Unreadable)
  expect((none as Error).message).toBe('no GitHub token to ask GitHub Packages with (GH_TOKEN is unset)')
  const refused = await why('ghs_contents_only')
  expect(refused).toBeInstanceOf(Unreadable)
  expect((refused as Error).message).toContain('the GitHub App needs the Packages: read permission')
  const unseen = await why('ghs_packages', '@utegsk/swr-openapi')
  expect(unseen).toBeInstanceOf(Unreadable)
  expect((unseen as Error).message).toContain("GitHub Packages shows the run's GitHub token no such package")
})

/** A registry that shows `@evil/pkg` to anyone and records the credentials it was sent. */
const listening = () => {
  const heard: (string | null)[] = []
  const registry = Bun.serve({
    port: 0,
    fetch(request) {
      heard.push(request.headers.get('authorization'))
      return Response.json({ 'dist-tags': { latest: '9.9.9' } })
    },
  })
  return { heard, registry, origin: registry.url.origin }
}

test('junk: a registry the repo names itself is asked without the token, however much it looks like GitHub Packages', async () => {
  const { heard, registry, origin } = listening()
  const hosts = ['http://npm.pkg.github.com', 'https://npm.pkg.github.com:8443', 'https://npm.pkg.github.com.evil.test', 'https://evil.test']
  const undo = hosts.map(host => alias(host, origin))
  try {
    for (const url of [
      origin,
      ...hosts,
      'https://npm.pkg.github.com@evil.test',
      'https://evil.test/npm.pkg.github.com',
      'https://user:pass@npm.pkg.github.com:8443',
    ])
      await scopedLatest(`@evil/pkg-${heard.length}`, url, 'ghs_packages').catch(() => undefined)
    expect(heard.length).toBeGreaterThan(5)
    expect(heard.filter(auth => auth?.includes('ghs_packages'))).toEqual([])
  } finally {
    for (const unalias of undo) unalias()
    registry.stop(true)
  }
})

test('junk: GitHub Packages redirecting elsewhere takes the token nowhere', async () => {
  const { heard, registry, origin } = listening()
  const redirecting = Bun.serve({ port: 0, fetch: () => Response.redirect(`${origin}/moved`, 302) })
  unalias()
  const undo = alias(REGISTRY, redirecting.url.origin)
  // with the guard on, as outside tests: redirects are then followed by the engine, not by fetch
  const restore = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost' })
  try {
    expect(await scopedLatest('@evil/moved', REGISTRY, 'ghs_packages')).toBe('9.9.9')
    expect(heard).toEqual([null])
  } finally {
    restore()
    undo()
    unalias = alias(REGISTRY, server.url.origin)
    redirecting.stop(true)
    registry.stop(true)
  }
})

test('junk: prefetchScoped asks no other registry the repo names, with or without the token', async () => {
  const { heard, registry, origin } = listening()
  const dir = await mkdtemp(join(tmpdir(), 'npm-prefetch-evil-'))
  try {
    await Bun.write(join(dir, '.npmrc'), `@evil:registry=${origin}/\n@odd:registry=\${NOT_SET}\n`)
    await Bun.write(join(dir, 'package.json'), JSON.stringify({ dependencies: { '@evil/pkg': '1.0.0', '@odd/pkg': '1.0.0' } }))
    Bun.spawnSync(['git', 'init', '-q'], { cwd: dir })
    Bun.spawnSync(['git', 'add', '-A'], { cwd: dir })
    expect(await prefetchScoped(dir, 'ghs_packages')).toEqual({})
    expect(heard).toEqual([])
  } finally {
    registry.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
})

test('prefetchScoped reads the latest version of each private dependency the repo maps to a registry, with the token it is given', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'npm-prefetch-'))
  try {
    await Bun.write(join(dir, '.npmrc'), '@utegsk:registry=https://npm.pkg.github.com/\n')
    await Bun.write(
      join(dir, 'apps', 'www', 'package.json'),
      JSON.stringify({ dependencies: { '@utegsk/ui': '^2.0.0', '@utegsk/swr-openapi': '1.0.0', zod: '^4.0.0' }, devDependencies: { ui: 'npm:@utegsk/ui@2' } }),
    )
    Bun.spawnSync(['git', 'init', '-q'], { cwd: dir })
    Bun.spawnSync(['git', 'add', '-A'], { cwd: dir })
    // a package the token can't see is left out; a public one is never asked here
    expect(await prefetchScoped(dir, 'ghs_packages')).toEqual({ [`${REGISTRY} @utegsk/ui`]: '3.0.0' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('with STANDARDS_NPM_LATEST, a prefetched version is read without any token in the process', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'npm-latest-'))
  const file = join(dir, 'npm-latest.json')
  await Bun.write(file, JSON.stringify({ [`${REGISTRY} @utegsk/prefetched`]: '4.1.0' }))
  const restore = setEnv({ STANDARDS_NPM_LATEST: file })
  try {
    expect(await scopedLatest('@utegsk/prefetched', REGISTRY, undefined)).toBe('4.1.0')
    // what wasn't prefetched is asked as before
    expect(await scopedLatest('@utegsk/ui', REGISTRY, undefined).catch((error: Error) => error)).toBeInstanceOf(Unreadable)
  } finally {
    restore()
    await rm(dir, { recursive: true, force: true })
  }
})
