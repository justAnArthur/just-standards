import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import gitignore from './check.ts'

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
  expect(mono.evidence).toContain('the build output in apps/api (dist/, build/ or out/) is not ignored')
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
