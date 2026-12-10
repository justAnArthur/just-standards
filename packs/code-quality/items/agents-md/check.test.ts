import { afterAll, expect, test } from 'bun:test'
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
