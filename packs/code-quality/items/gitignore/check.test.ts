import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import gitignore, { probesFor } from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const check = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return gitignore(contextOf({ path: dir }))
}
const NEXT_APP = JSON.stringify({ dependencies: { next: '16.0.0' }, scripts: { build: 'next build' } })
const GOOD = 'node_modules/\n.next/\n.env*\n!.env.example\n.DS_Store\n'

test('junk: an empty .gitignore fails, naming what it lets in', async () => {
  const outcome = await check({ '.gitignore': '', 'package.json': NEXT_APP })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toBe(
    '.gitignore of ' +
      outcome.evidence.split(' of ')[1]!.split(':')[0] +
      ': .env is not ignored; .env.local is not ignored; .env.production is not ignored; node_modules/ is not ignored; .next/ is not ignored',
  )
})

test('junk: a .gitignore of IDE files only fails; ignoring only `.env` leaves .env.local in', async () => {
  const outcome = await check({ '.gitignore': '.idea/\n.DS_Store\n.env\nnode_modules\n', 'package.json': NEXT_APP })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('.env.local is not ignored; .env.production is not ignored; .next/ is not ignored')
})

test('a complete .gitignore passes; an app in a monorepo is held to its own build output', async () => {
  expect((await check({ '.gitignore': GOOD, 'package.json': NEXT_APP })).state).toBe('pass')
  const mono = await check({
    '.gitignore': GOOD,
    'package.json': JSON.stringify({ workspaces: ['apps/*'] }),
    'apps/web/package.json': NEXT_APP,
    'apps/api/package.json': JSON.stringify({ scripts: { build: 'tsup' } }),
  })
  expect(mono.state).toBe('fail')
  expect(mono.evidence).toContain('the build output in apps/api (dist/, build/, out/) is not ignored')
  expect((await check({ '.gitignore': `${GOOD}dist/\n`, 'apps/api/package.json': JSON.stringify({ scripts: { build: 'tsup' } }) })).state).toBe('pass')
})

test('no .gitignore fails; tracked dependencies fail', async () => {
  expect((await check({ 'README.md': '# x' })).evidence).toEndWith('has no .gitignore at its root')
  // tracked before the .gitignore came
  const dir = await gitRepo({ 'package.json': '{}', 'node_modules/left-pad/index.js': '' })
  dirs.push(dir)
  await Bun.write(`${dir}/.gitignore`, GOOD)
  Bun.spawnSync(['git', 'add', '.gitignore'], { cwd: dir })
  const tracked = await gitignore(contextOf({ path: dir }))
  expect(tracked.evidence).toContain('1 files of node_modules/ or .next/ are tracked (node_modules/left-pad/index.js)')
})

test('a JavaScript GitHub Action commits its dist/; a build that only delegates has no output of its own', async () => {
  const action = await check({
    '.gitignore': GOOD,
    'action.yml': 'runs:\n  using: node20\n  main: dist/index.js\n',
    'package.json': JSON.stringify({ scripts: { build: 'ncc build src/index.ts' } }),
  })
  expect(action.state).toBe('pass')
  for (const build of [
    'turbo build',
    'turbo run build',
    'bun --filter "*" build',
    'bun run --filter "./packages/*" build',
    'pnpm -r build',
    'nx run-many -t build',
  ])
    expect((await check({ '.gitignore': GOOD, 'package.json': JSON.stringify({ scripts: { build } }) })).state).toBe('pass')
})

test('junk: an app that builds to dist/ next to an action.yml elsewhere still must ignore it', async () => {
  const outcome = await check({
    '.gitignore': GOOD,
    'action/action.yml': 'runs:\n  using: node20\n',
    'package.json': JSON.stringify({ scripts: { build: 'tsup' } }),
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('the build output (dist/, build/, out/) is not ignored')
})

test('a build that names .output or lib/ may ignore that instead', async () => {
  expect(probesFor('', { scripts: { build: 'nuxt build && echo .output' } }).at(-1)?.what).toBe('the build output (dist/, build/, out/, .output/)')
  expect(probesFor('', { scripts: { build: 'tsc --outDir lib' } }).at(-1)?.what).toBe('the build output (dist/, build/, out/, lib/)')
  expect((await check({ '.gitignore': `${GOOD}lib/\n`, 'package.json': JSON.stringify({ scripts: { build: 'tsc --outDir lib' } }) })).state).toBe('pass')
  expect((await check({ '.gitignore': `${GOOD}lib/\n`, 'package.json': JSON.stringify({ scripts: { build: 'tsup' } }) })).state).toBe('fail')
})
