import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { alias, contextOf, gitRepo, setEnv } from 'just-standards/sdk/testing/repo'
import depsCurrent, { askedOf, behind, floorOf, nodeMajor, unpinned } from './check.ts'

// A fake registry: each package's latest version (names unique to this file, as npmLatest remembers them per process).
const LATEST: Record<string, string> = {
  'dc-next': '16.2.0',
  'dc-react': '19.1.0',
  'dc-old': '5.0.0',
  'dc-zero': '0.9.0',
  'dc-odd': 'v9.0.0',
  'dc-empty': '',
  '@types/node': '25.0.0',
}
const registry = Bun.serve({
  port: 0,
  fetch(request) {
    const name = decodeURIComponent(new URL(request.url).pathname.slice(1).replace(/\/latest$/, ''))
    if (name.startsWith('dc-gone')) return new Response('down', { status: 500 })
    return name in LATEST ? Response.json({ name, version: LATEST[name] }) : new Response('not found', { status: 404 })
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
  expect(outcome).toEqual({
    state: 'pass',
    evidence: "all 2 direct dependencies are within 1 major of npm latest, as locked; not from npm's registry, so not held to its latest: from-git",
  })
})

test('without a lockfile the range is read and said so; no dependencies is n/a', async () => {
  const outcome = await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-old': '^2.0.0' } }) })
  expect(outcome.evidence).toContain('dc-old 2.0.0 → 5.0.0 (package.json, from its range: no lockfile pins it)')
  expect((await check({ 'package.json': '{}' })).state).toBe('na')
})

const lockedFor = (dependencies: Record<string, string>, locked: Record<string, string>, more: Record<string, string> = {}) =>
  check({ 'package.json': JSON.stringify({ dependencies }), 'package-lock.json': lockOf(locked), ...more })

test("junk: another copy that is current, locked for something else, doesn't stand in for the one asked for", async () => {
  // a transitive copy, where the lockfile holds none the range allows
  const left = { lockfileVersion: 3, packages: { 'node_modules/x/node_modules/dc-next': { version: '16.0.0' } } }
  expect((await lockedFor({ 'dc-next': '^12.0.0' }, {}, { 'package-lock.json': JSON.stringify(left) })).state).toBe('error')
  // another app's lockfile
  const apps = await check({
    'a/package.json': JSON.stringify({ dependencies: { 'dc-next': '>=12' } }),
    'a/package-lock.json': lockOf({ 'dc-next': '12.0.0' }),
    'b/package.json': JSON.stringify({ dependencies: { 'dc-next': '^16.0.0' } }),
    'b/package-lock.json': lockOf({ 'dc-next': '16.0.0' }),
  })
  expect(apps.state).toBe('fail')
  expect(apps.evidence).toContain('dc-next 12.0.0 → 16.2.0 (a/package.json)')
  // two copies its range allows, one of them behind
  const both = { lockfileVersion: 3, packages: { 'node_modules/dc-next': { version: '12.0.0' }, 'node_modules/x/node_modules/dc-next': { version: '16.0.0' } } }
  expect((await lockedFor({ 'dc-next': '>=12' }, {}, { 'package-lock.json': JSON.stringify(both) })).state).toBe('fail')
})

test('a catalog range is read from the catalog; a catalog name is no version', async () => {
  const pnpm = (yaml: string, range: string) => check({ 'package.json': JSON.stringify({ dependencies: { 'dc-next': range } }), 'pnpm-workspace.yaml': yaml })
  expect((await pnpm('catalog:\n  dc-next: ^16.0.0\n', 'catalog:')).state).toBe('pass')
  expect((await pnpm('catalogs:\n  next16:\n    dc-next: ^12.0.0\n', 'catalog:next16')).state).toBe('fail')
  expect((await pnpm('catalog: {}\n', 'catalog:next16')).state).toBe('error')
  const bun = await check({
    'package.json': JSON.stringify({ workspaces: { packages: [], catalog: { 'dc-next': '^12.0.0' } }, dependencies: { 'dc-next': 'catalog:' } }),
  })
  expect(bun.state).toBe('fail')
})

test('junk: a registry answer that is no version, or a package.json that is no JSON, is said, never passed over', async () => {
  for (const name of ['dc-empty', 'dc-odd']) {
    const outcome = await lockedFor({ 'dc-next': '^16.0.0', [name]: '^1.0.0' }, {})
    expect(outcome.state).toBe('error')
    expect(outcome.evidence).toContain(`${name} (the npm registry could not be asked)`)
  }
  const broken = { 'app/package.json': '{ "dependencies": { "dc-next": "^12.0.0" }, }' }
  expect((await lockedFor({ 'dc-next': '^16.0.0' }, {}, broken)).evidence).toContain('what app/package.json asks for (too large, or not a JSON object)')
  expect((await check(broken)).state).toBe('error')
})

/** A lockfile of each manager where the app asks for an old dc-next and something else brought a new one, or the reverse. */
const LOCKS: Record<string, (own: string, other: string) => string> = {
  'package-lock.json': (own, other) =>
    JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/dc-next': { version: own }, 'node_modules/x/node_modules/dc-next': { version: other } } }),
  'pnpm-lock.yaml': (own, other) =>
    `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      dc-next:\n        specifier: '>=12'\n        version: ${own}(dc-react@19.0.0)\npackages:\n  dc-next@${own}: {}\n  dc-next@${other}: {}\n`,
  'bun.lock': (own, other) =>
    `{ "lockfileVersion": 1, "workspaces": { "": { "name": "app" } }, "packages": { "dc-next": ["dc-next@${own}", "", {}, ""], "x/dc-next": ["dc-next@${other}", "", {}, ""], } }`,
  'yarn.lock': (own, other) => `dc-next@>=12:\n  version "${own}"\n\ndc-next@>=1:\n  version "${other}"\n`,
}
for (const [file, lock] of Object.entries(LOCKS))
  test(`${file} says which version is the app's own, whatever copy something else brought in`, async () => {
    const asks = { 'package.json': JSON.stringify({ name: 'app', dependencies: { 'dc-next': '>=12' } }) }
    const old = await check({ ...asks, [file]: lock('12.0.0', '16.0.0') })
    expect(old.state).toBe('fail')
    expect(old.evidence).toContain('dc-next 12.0.0 → 16.2.0 (package.json)')
    expect((await check({ ...asks, [file]: lock('16.0.0', '12.0.0') })).state).toBe('pass')
    // a lockfile that pins nothing is no proof of anything
    expect((await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-next': '^16.0.0' } }), [file]: '{}' })).state).toBe('error')
  })

test("junk: a package.json of the repo with a dependency's name doesn't hide it: only one the lockfile links does", async () => {
  const demo = { 'demo/package.json': JSON.stringify({ name: 'dc-next', version: '12.0.0' }) }
  const old = await lockedFor({ 'dc-next': '^12.0.0' }, { 'dc-next': '12.0.0' }, demo)
  expect(old.state).toBe('fail')
  expect(old.evidence).toContain('dc-next 12.0.0 → 16.2.0')
  // no lockfile, and no workspaces to link it
  expect((await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-next': '^12.0.0' } }), ...demo })).state).toBe('fail')
})

test('without the lockfile’s word, only a manifest in a declared workspace is the repo’s own package', async () => {
  const root = (more: object) => JSON.stringify({ name: 'app', dependencies: { 'dc-next': '^12.0.0' }, ...more })
  const named = JSON.stringify({ name: 'dc-next', version: '12.0.0' })
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' }, 'node_modules/dc-react': { version: '19.0.0' } } })
  const of = (files: Record<string, string>) => check({ 'package-lock.json': lock, ...files })
  const outside = { 'docs/package.json': named, 'packages/ui/package.json': '{"name":"ui"}' }
  for (const more of [{ workspaces: ['packages/*'] }, { workspaces: { packages: ['./packages/**'] } }, { workspaces: ['*/**', '!docs'] }])
    expect([more, (await of({ 'package.json': root(more), ...outside })).state]).toEqual([more, 'fail'])
  const pnpm = { 'pnpm-workspace.yaml': 'packages:\n  - packages/*\n' }
  expect((await check({ 'package.json': root({}), ...pnpm, ...outside })).state).toBe('fail')
  // inside one, it is
  const inside = { 'packages/next/package.json': named }
  expect((await of({ 'package.json': root({ workspaces: ['packages/*'] }), ...inside })).state).toBe('na')
  expect((await check({ 'package.json': root({}), ...pnpm, ...inside })).state).toBe('na')
})

const LINKS: Record<string, string> = {
  'package-lock.json': JSON.stringify({
    lockfileVersion: 3,
    packages: { 'node_modules/dc-ui': { resolved: 'ui', link: true }, 'node_modules/dc-react': { version: '19.0.0' } },
  }),
  'pnpm-lock.yaml':
    "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      dc-ui:\n        specifier: '*'\n        version: link:ui\n      dc-react:\n        specifier: ^19.0.0\n        version: 19.0.0\npackages:\n  dc-react@19.0.0: {}\n",
  'bun.lock':
    '{ "lockfileVersion": 1, "workspaces": { "": { "name": "app" } }, "packages": { "dc-ui": ["dc-ui@workspace:ui"], "dc-react": ["dc-react@19.0.0", "", {}, ""], } }',
  'yarn.lock':
    '"dc-ui@*, dc-ui@workspace:ui":\n  version: 0.0.0-use.local\n  resolution: "dc-ui@workspace:ui"\n\n"dc-react@npm:^19.0.0":\n  version: 19.0.0\n  resolution: "dc-react@npm:19.0.0"\n',
}
for (const [file, lock] of Object.entries(LINKS))
  test(`a workspace ${file} links is the repo's own, whatever range asks for it`, async () => {
    const outcome = await check({
      'package.json': JSON.stringify({ name: 'app', workspaces: ['ui'], dependencies: { 'dc-ui': '*', 'dc-react': '^19.0.0' } }),
      'ui/package.json': JSON.stringify({ name: 'dc-ui' }),
      [file]: lock,
    })
    expect(outcome).toEqual({ state: 'pass', evidence: 'all 1 direct dependencies are within 1 major of npm latest, as locked' })
  })

test("a package npm's registry doesn't have is said to be unpublished or private, not the registry to be down", async () => {
  const outcome = await lockedFor({ 'dc-next': '^16.0.0', 'dc-ours': '^1.0.0' }, { 'dc-next': '16.0.0', 'dc-ours': '1.0.0' })
  expect([outcome.state, outcome.reason]).toEqual(['error', 'prerequisite'])
  expect(outcome.evidence).toContain("dc-ours (npm's registry has no such package: it is unpublished, or private")
})

test('an override counts as what it installs', async () => {
  expect((await lockedFor({ 'dc-next': '^16.0.0' }, { 'dc-next': '12.0.0' })).state).toBe('fail')
})

test("an app's lockfile above its folder is read, though a subfolder has its own", async () => {
  const dir = await gitRepo({
    'app/package.json': JSON.stringify({ dependencies: { 'dc-next': '>=15' } }),
    'app/tools/package.json': JSON.stringify({ dependencies: { 'dc-react': '^19.0.0' } }),
    'app/tools/package-lock.json': lockOf({ 'dc-react': '19.0.0' }),
    'pnpm-lock.yaml':
      "lockfileVersion: '9.0'\nimporters:\n  app:\n    dependencies:\n      dc-next:\n        specifier: '>=15'\n        version: 12.0.0\npackages:\n  dc-next@12.0.0: {}\n",
  })
  dirs.push(dir)
  const outcome = await depsCurrent(contextOf({ path: `${dir}/app` }))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('dc-next 12.0.0 → 16.2.0 (package.json)')
})

test('what each way of writing a range asks npm for', async () => {
  expect(askedOf('next', 'npm:^16.0.0')).toEqual({ name: 'next', range: '^16.0.0' })
  expect(askedOf('old', 'npm:@acme/next@^12')).toEqual({ name: '@acme/next', range: '^12' })
  expect(askedOf('next', 'patch:next@npm%3A12.0.0#~/.yarn/patches/next.patch')).toEqual({ name: 'next', range: '12.0.0' })
  const elsewhere = await check({ 'package.json': JSON.stringify({ dependencies: { a: 'jsr:^1.0.0', b: 'ssh://git@h.test/x.git', 'dc-next': 16 } }) })
  expect(elsewhere.state).toBe('pass')
  expect(elsewhere.evidence).toEndWith("not from npm's registry, so not held to its latest: a, b")
})

test("a template's package.json is no manifest", async () => {
  const outcome = await lockedFor({ 'dc-next': '^16.0.0' }, { 'dc-next': '16.0.0' }, { 'templates/a/package.json': '{ "name": {{name}} }' })
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toEndWith("; not read, a template's: templates/a/package.json")
  // blanks make no template of a package.json anywhere else, nor does a template alone make nothing to judge
  const app = await lockedFor({ 'dc-next': '^16.0.0' }, { 'dc-next': '16.0.0' }, { 'app/package.json': '{ "name": "{{name}}", }' })
  expect(app.state).toBe('error')
  expect(app.evidence).toContain('what app/package.json asks for')
  expect((await check({ 'templates/a/package.json': '{ "name": {{name}} }' })).state).toBe('error')
})

test('the lowest version a range allows', () => {
  expect(['^14.2.0', '~1.2', '>=14 <17', '^18 || ^16.1', '1.2 - 3', 'v2.1.0'].map(floorOf)).toEqual(['14.2.0', '1.2.0', '14.0.0', '16.1.0', '1.2.0', '2.1.0'])
  expect(['<17', 'catalog:next16', '^18 || <3', ''].map(floorOf)).toEqual([undefined, undefined, undefined, undefined])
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

test('junk: one failed lookup is an error that names it, not a pass over what was left', async () => {
  const files = {
    'package.json': JSON.stringify({ dependencies: { 'dc-next': '^16.0.0', 'dc-gone': '^1.0.0' } }),
    'package-lock.json': lockOf({ 'dc-next': '16.0.0' }),
  }
  expect(await check(files)).toEqual({
    state: 'error',
    evidence: "couldn't compare 1 of 2 direct dependencies: dc-gone (the npm registry could not be asked); nothing is behind among the 1 compared",
  })
})

test('what is behind or pins nothing fails whatever else could not be compared', async () => {
  const gone = Object.fromEntries(['a', 'b', 'c', 'd'].map(name => [`dc-gone-${name}`, '^1.0.0']))
  const stale = await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-next': '^14.0.0', ...gone } }), 'package-lock.json': lockOf({}) })
  expect(stale.state).toBe('fail')
  expect(stale.evidence).toContain('dc-next 14.0.0 → 16.2.0')
  expect(stale.evidence).toContain('; not compared: dc-gone-a, dc-gone-b, dc-gone-c, dc-gone-d (the npm registry could not be asked)')
  expect((await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-next': '*', ...gone } }) })).state).toBe('fail')
})

test('junk: a dependency whose installed version nothing says is not counted as current', async () => {
  const outcome = await check({ 'package.json': JSON.stringify({ dependencies: { 'dc-next': '^16.0.0', 'dc-react': 'catalog:' } }) })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain("dc-react (which version is installed can't be told from the lockfile and its range)")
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
  // no Node to compare with: said, not counted, and alone it is no pass
  const left = '@types/node not compared (no engines.node or .nvmrc says which Node it types)'
  const unknown = await check({
    'package.json': JSON.stringify({ dependencies: { 'dc-next': '^16.0.0' }, devDependencies: { '@types/node': '^22.0.0' } }),
    'package-lock.json': lock,
  })
  expect(unknown).toEqual({
    state: 'pass',
    evidence: `all 1 direct dependencies compared are within 1 major of npm latest, as locked; 1 read from their ranges (no lockfile pins them); ${left}`,
  })
  const alone = await check({ 'package.json': JSON.stringify({ devDependencies: { '@types/node': '^22.0.0' } }), 'package-lock.json': lock })
  expect(alone).toEqual({ state: 'error', reason: 'prerequisite', evidence: `nothing could be compared: ${left}` })
})

// A private registry a monorepo's .npmrc maps its scope to (GitHub Packages in life): it shows `@dc-priv/ui` to the
// run's token, and refuses `@dc-priv/hidden`.
const priv = Bun.serve({
  port: 0,
  fetch(request) {
    const name = decodeURIComponent(new URL(request.url).pathname.slice(1))
    if (request.headers.get('authorization') !== 'Bearer ghs_run') return new Response('{"error":"unauthorized"}', { status: 401 })
    return name === '@dc-priv/ui' ? Response.json({ name, 'dist-tags': { latest: '3.0.0' } }) : new Response('{}', { status: 403 })
  },
})
const unalias = alias('https://npm.pkg.github.com', priv.url.origin)
afterAll(() => {
  unalias()
  priv.stop(true)
})

const monorepo = async (token: string | undefined, packagesToken?: string, only?: string) => {
  const dir = await gitRepo({
    'frontend/.npmrc': `# private packages\n@dc-priv:registry=https://npm.pkg.github.com/\n`,
    'frontend/package.json': JSON.stringify({ name: 'mono', private: true, workspaces: ['apps/www'] }),
    'frontend/apps/www/package.json': JSON.stringify({
      dependencies: only ? { [only]: '^1.0.0' } : { 'dc-react': '^19.0.0', '@dc-priv/ui': '^2.0.0', '@dc-priv/hidden': '^1.0.0' },
    }),
    // the lockfile is the workspace's, above the app's folder
    'frontend/package-lock.json': lockOf({ 'dc-react': '19.0.0', '@dc-priv/ui': '2.1.0', '@dc-priv/hidden': '1.0.0' }),
  })
  dirs.push(dir)
  const undo = setEnv({ GH_TOKEN: '', GITHUB_TOKEN: '', NODE_AUTH_TOKEN: '' })
  delete process.env.GITHUB_TOKEN
  if (token) process.env.GH_TOKEN = token
  else delete process.env.GH_TOKEN
  if (packagesToken) process.env.NODE_AUTH_TOKEN = packagesToken
  else delete process.env.NODE_AUTH_TOKEN
  try {
    return await depsCurrent(contextOf({ path: `${dir}/frontend/apps/www` }))
  } finally {
    undo()
  }
}

const REFUSED = "GitHub Packages refused the run's GitHub token (403): the GitHub App needs the Packages: read permission"

test("junk: a private package the run's token may not read makes it couldn't-measure, naming it, never a pass", async () => {
  expect(await monorepo('ghs_run')).toEqual({
    state: 'error',
    reason: 'prerequisite',
    evidence: `couldn't compare 1 of 3 direct dependencies: @dc-priv/hidden (${REFUSED}); nothing is behind among the 2 compared`,
  })
})

test('a packages token in NODE_AUTH_TOKEN is asked before the repo token in GH_TOKEN', async () => {
  expect((await monorepo('ghs_repo_only', 'ghs_run')).evidence).toContain("couldn't compare 1 of 3 direct dependencies: @dc-priv/hidden")
})

test('without a token, every private package is named with why', async () => {
  const outcome = await monorepo(undefined)
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain(
    "couldn't compare 2 of 3 direct dependencies: @dc-priv/ui, @dc-priv/hidden (no GitHub token to ask GitHub Packages with (GH_TOKEN is unset))",
  )
})

test("junk: only private packages nobody could read is couldn't measure, not n/a", async () => {
  expect(await monorepo('ghs_run', undefined, '@dc-priv/hidden')).toMatchObject({ state: 'error', reason: 'prerequisite' })
})
