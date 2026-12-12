import { afterAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
const manifest = JSON.stringify({
  scripts: { dev: 'next dev', build: 'cross-env NODE_OPTIONS=--no-deprecation next build', test: 'vitest run', lint: 'eslint .' },
})

test('no AGENTS.md or CLAUDE.md fails', async () => {
  expect((await run({ 'README.md': '# x' })).evidence).toStartWith('no AGENTS.md or CLAUDE.md')
})

test('junk: fences that merely mention npm commands, in a bun repo without a test script, fail', async () => {
  const scripts = JSON.stringify({ scripts: { dev: 'next dev', build: 'next build', lint: 'eslint .' } })
  const doc = '## Commands\n\n```sh\nnpm install\nnpm run dev\nnpm run build\nnpm run test\nnpm run lint\n```\n'
  const outcome = await run({ 'package.json': scripts, 'bun.lock': '', 'AGENTS.md': doc })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toBe(
    'AGENTS.md: `npm install` uses npm, but the repo locks its dependencies with bun; `npm run dev` uses npm, but the repo locks its dependencies with bun; `npm run build` uses npm, but the repo locks its dependencies with bun; `npm run test` uses npm, but the repo locks its dependencies with bun; `npm run lint` uses npm, but the repo locks its dependencies with bun',
  )
})

test('junk: a script or a program the repo does not have fails; nothing is run', async () => {
  const doc = '```bash\npnpm install\npnpm dev\npnpm run build && pnpm run e2e\nvitest run\npnpm lint\nturbo typecheck\n./scripts/seed.sh\nmake deploy\n```\n'
  const outcome = await run({ 'package.json': manifest, 'pnpm-lock.yaml': '', 'AGENTS.md': doc, Makefile: 'build:\n\tnext build\n' })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toBe(
    'AGENTS.md: `pnpm run e2e` runs a script e2e that the root package.json lacks; `turbo typecheck` runs turbo, which no script, dependency or file of the repo provides; `./scripts/seed.sh` runs ./scripts/seed.sh, which no script, dependency or file of the repo provides; `make deploy`: the Makefile has no deploy target',
  )
})

test('names each task the doc does not show, with the command to add', async () => {
  const outcome = await run({ 'package.json': manifest, 'pnpm-lock.yaml': '', 'AGENTS.md': 'Run `pnpm install`, then `pnpm dev`.\n' })
  expect(outcome).toEqual({
    state: 'fail',
    evidence: "AGENTS.md: doesn't show how to build (`pnpm run build`), test (`pnpm run test`), lint (`pnpm run lint`)",
  })
})

test('follows CLAUDE.md imports, and accepts a script by its command; a workspace filter finds any package’s script', async () => {
  const doc =
    '## Commands\n\n```sh\n$ bun install\nbun run dev\nbun --filter web build\nNODE_ENV=test bun run test # the suite\n```\n\nTests: `vitest run`. Lint: `bun run lint`.\n'
  const outcome = await run({ 'package.json': manifest, 'bun.lock': '', 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': doc })
  expect(outcome).toEqual({ state: 'pass', evidence: expect.stringContaining('CLAUDE.md shows how to') })
  expect(outcome.evidence).toEndWith("and its 6 commands resolve to the repo's scripts and tools")
})

test('prose is not a command', async () => {
  const outcome = await run({ 'package.json': manifest, 'AGENTS.md': 'We use npm to install, build, test and lint.\n' })
  expect(outcome.evidence).toContain('install (`npm install`)')
})

test('without a package.json, each task needs a command in code', async () => {
  const outcome = await run({ 'AGENTS.md': '```\nuv sync\nmake test\nruff check\nmake build\n```\n' })
  expect(outcome).toEqual({ state: 'fail', evidence: "AGENTS.md: doesn't show how to run" })
})

test('a workspace command runs the first word after its flags; the words after it are that script arguments', async () => {
  const root = JSON.stringify({ scripts: { dev: 'turbo dev', build: 'turbo build', test: 'turbo test', lint: 'turbo lint' } })
  const app = JSON.stringify({ name: '@acme/www', scripts: { 'migrate:create': 'payload migrate:create', build: 'next build' } })
  const doc = (line: string) => `## Commands\n\n\`\`\`sh\npnpm install\npnpm dev\npnpm build\npnpm test\npnpm lint\n${line}\n\`\`\`\n`
  const files = { 'package.json': root, 'apps/www/package.json': app, 'pnpm-lock.yaml': '' }
  // (npm's -w takes the workspace's name; pnpm's -w is the workspace root and takes none)
  for (const line of [
    'pnpm --filter @acme/www migrate:create add_branch_hours',
    'pnpm --filter=@acme/www run migrate:create add_branch_hours',
    'pnpm -r build',
    'pnpm -w build',
    'npm -w @acme/www run migrate:create add_hours',
    'yarn workspace @acme/www migrate:create add_hours',
  ])
    expect((await run({ ...files, 'AGENTS.md': doc(line) })).state).toBe('pass')
  // junk: the arguments don't hide a script that doesn't exist
  const missing = await run({ ...files, 'AGENTS.md': doc('pnpm --filter @acme/www migrate:fresh add_branch_hours') })
  expect(missing).toMatchObject({ state: 'fail', evidence: expect.stringContaining('runs a script migrate:fresh that no package.json has') })
})

test("an app in a monorepo: `pnpm -w <script>` runs the root package.json's script", async () => {
  const dir = await gitRepo({
    'package.json': JSON.stringify({ scripts: { 'www:dev': 'pnpm --filter www dev', format: 'biome format' } }),
    'pnpm-lock.yaml': '',
    'apps/www/package.json': JSON.stringify({ scripts: { dev: 'next dev', build: 'next build', test: 'vitest run', lint: 'eslint .' } }),
    'apps/www/AGENTS.md': '## Commands\n\n```sh\npnpm install\npnpm dev\npnpm build\npnpm test\npnpm lint\npnpm -w www:dev\npnpm -w format\n```\n',
  })
  dirs.push(dir)
  expect((await check(contextOf({ path: `${dir}/apps/www` }))).state).toBe('pass')
  const missing = await gitRepo({
    'package.json': JSON.stringify({ scripts: {} }),
    'pnpm-lock.yaml': '',
    'apps/www/package.json': JSON.stringify({ scripts: { dev: 'next dev', build: 'next build', test: 'vitest run', lint: 'eslint .' } }),
    'apps/www/AGENTS.md': '## Commands\n\n```sh\npnpm install\npnpm dev\npnpm build\npnpm test\npnpm lint\npnpm -w www:dev\n```\n',
  })
  dirs.push(missing)
  expect(await check(contextOf({ path: `${missing}/apps/www` }))).toMatchObject({ state: 'fail', evidence: expect.stringContaining('www:dev') })
})

describe('a monorepo app: the nearest instruction file wins (agents.md)', () => {
  const app = JSON.stringify({ name: '@acme/www', scripts: { dev: 'next dev', build: 'next build', test: 'vitest run', lint: 'eslint .' } })
  const root = JSON.stringify({ scripts: { dev: 'turbo dev', seed: 'bun scripts/seed.ts' } })
  const rootDoc =
    '## Commands\n\n```sh\npnpm install\npnpm dev\n./scripts/setup.sh\nmake up\n```\n\n## apps/www\n\n```sh\npnpm --filter @acme/www dev\npnpm --filter @acme/www build\npnpm --filter @acme/www test\npnpm --filter @acme/www lint\n```\n'
  const at = async (files: Record<string, string>) => {
    const dir = await gitRepo({ 'package.json': root, 'pnpm-lock.yaml': '', 'apps/www/package.json': app, ...files })
    dirs.push(dir)
    return check(contextOf({ path: `${dir}/apps/www` }))
  }

  test('a root AGENTS.md that gives the app its commands passes for the app; its files and Makefile are the root folder’s', async () => {
    const outcome = await at({ 'AGENTS.md': rootDoc, 'scripts/setup.sh': 'echo', Makefile: 'up:\n\tdocker compose up\n' })
    expect(outcome).toMatchObject({ state: 'pass', evidence: expect.stringContaining('AGENTS.md (the nearest, 2 folders above the app)') })
  })

  test('junk: a root AGENTS.md that never mentions the app fails for it, though its commands resolve', async () => {
    const doc = '```sh\npnpm install\npnpm dev\npnpm -r build\npnpm -r test\npnpm -r lint\n```\n'
    const outcome = await at({ 'AGENTS.md': doc })
    expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining("doesn't mention `apps/www` or `@acme/www`") })
  })

  test("the app's own AGENTS.md beats the root's, and is held to the root's lockfile", async () => {
    const own = '```sh\npnpm install\npnpm dev\npnpm build\npnpm test\npnpm lint\n```\n'
    expect((await at({ 'AGENTS.md': '# nothing useful', 'apps/www/AGENTS.md': own })).state).toBe('pass')
    const npm = await at({ 'apps/www/AGENTS.md': own.replaceAll('pnpm', 'npm run').replace('npm run install', 'npm install') })
    expect(npm).toMatchObject({ state: 'fail', evidence: expect.stringContaining('the repo locks its dependencies with pnpm') })
  })

  test('junk: a root AGENTS.md about another app whose name starts the same (`apps/www-admin`) does not name this one', async () => {
    const doc = rootDoc.replaceAll('apps/www', 'apps/www-admin').replaceAll('@acme/www', '@acme/www-admin')
    const outcome = await at({ 'AGENTS.md': doc, 'scripts/setup.sh': 'echo', Makefile: 'up:\n\tdocker compose up\n' })
    expect(outcome).toMatchObject({ state: 'fail', evidence: expect.stringContaining("doesn't mention `apps/www` or `@acme/www`") })
  })

  test('a root CLAUDE.md naming the app, with tmux and a bare `pnpm run` in prose, passes (precision corpus, streamystats)', async () => {
    const doc = `${rootDoc}\nUse pnpm only (\`pnpm install\`, \`pnpm run\`).\n\n## Debugging with tmux\n\n\`\`\`bash\ntmux new-session -d -s dev\ntmux send-keys -t dev "pnpm dev" Enter\n\`\`\`\n`
    const outcome = await at({ 'CLAUDE.md': doc, 'scripts/setup.sh': 'echo', Makefile: 'up:\n\tdocker compose up\n' })
    expect(outcome).toMatchObject({ state: 'pass' })
    // junk: a program the repo doesn't provide and no machine has still fails
    const unknown = await at({
      'CLAUDE.md': `${doc}\n\`\`\`bash\nfrobnicate --all\n\`\`\`\n`,
      'scripts/setup.sh': 'echo',
      Makefile: 'up:\n\tdocker compose up\n',
    })
    expect(unknown).toMatchObject({ state: 'fail', evidence: expect.stringContaining('runs frobnicate') })
  })

  test('no instruction file in the app or above it fails', async () => {
    expect((await at({})).evidence).toContain("nor above it, up to the repo's root")
  })
})

test('an .env shown in a bash block runs nothing, and a dependency’s bin resolves (precision corpus, 2026-12-12)', async () => {
  const deps = JSON.stringify({ ...JSON.parse(manifest), devDependencies: { '@changesets/cli': '^2.29.0' } })
  const doc =
    '```bash\npnpm install\npnpm dev\npnpm build\npnpm test\npnpm lint\npnpm changeset\n```\n\n```bash\nAPP_URL=http://localhost:3000\nPAYLOAD_SECRET="change-me"\n```\n'
  expect(await run({ 'package.json': deps, 'pnpm-lock.yaml': '', 'AGENTS.md': doc })).toMatchObject({ state: 'pass' })
  // junk: a bin no dependency provides still fails
  const without = await run({ 'package.json': manifest, 'pnpm-lock.yaml': '', 'AGENTS.md': doc })
  expect(without).toMatchObject({ state: 'fail', evidence: expect.stringContaining('`pnpm changeset` runs changeset') })
})
