import { afterAll, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contextOf, setEnv } from 'just-standards/sdk/testing/repo'
import { firstErrors } from './errors.ts'
import typecheck from './items/typecheck/check.ts'
import { cleanUp, git, toolTest, project } from './project.ts'
import { missingWorkspaceModules, repoRun } from './repo-run.ts'

const dirs: string[] = []
afterAll(() => Promise.all([cleanUp(), ...dirs.map(dir => rm(dir, { recursive: true, force: true }))]))
const LONG = 120_000

const worktrees = (dir: string) =>
  git(dir, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter(line => line.startsWith('worktree ')).length

toolTest(
  'only committed code is checked, in a temporary worktree that is gone afterwards',
  async () => {
    const dir = await project({})
    await Bun.write(join(dir, 'src/index.ts'), "export const n: number = 'uncommitted'\n")
    expect(await typecheck(contextOf({ path: dir }))).toMatchObject({ state: 'pass' })
    expect(worktrees(dir)).toBe(1)
    expect(existsSync(join(dir, '.worktrees'))).toBe(false)
  },
  LONG,
)

toolTest(
  "a run's own worktree is checked in place, without another worktree",
  async () => {
    const dir = await project({ 'src/index.ts': "export const n: number = 'one'\n" })
    await mkdir(join(dir, '.worktrees'))
    const run = join(dir, '.worktrees', 'std-code-typecheck')
    git(dir, 'worktree', 'add', '-q', '--detach', run, 'HEAD')
    await Bun.write(join(run, 'src/index.ts'), 'export const n: number = 2\n')
    git(run, 'commit', '-q', '-am', 'fix the type')
    const outcome = await typecheck(contextOf({ path: run }))
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toContain('in the run’s worktree')
    expect(worktrees(dir)).toBe(2)
  },
  LONG,
)

toolTest(
  "junk: a git hook the checkout tracks (husky's) isn't run by making the worktree",
  async () => {
    const dir = await project({
      '.gitattributes': 'src/* filter=seen\n',
      '.husky/post-checkout': '#!/bin/sh\ntouch "$(git rev-parse --git-common-dir)/hook-ran"\n',
    })
    await chmod(join(dir, '.husky/post-checkout'), 0o755)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'hook')
    git(dir, 'config', 'core.hooksPath', '.husky')
    // a filter of the user's own config runs, as LFS's must, but sees no token of the host's
    await Bun.write(join(dir, '.git', 'smudge.sh'), '#!/bin/sh\nenv > "$(git rev-parse --git-common-dir)/filter-env"\ncat\n')
    const userConfig = join(dir, '.git', 'user-gitconfig')
    await Bun.write(userConfig, '')
    git(dir, 'config', '--file', userConfig, 'filter.seen.smudge', `sh ${join(dir, '.git', 'smudge.sh')}`)
    const restore = setEnv({ GH_TOKEN: 'ghs_test_hook', GIT_CONFIG_GLOBAL: userConfig })
    try {
      await repoRun(contextOf({ path: dir }))
    } finally {
      restore()
    }
    expect(await Bun.file(join(dir, '.git', 'hook-ran')).exists()).toBe(false)
    const seen = await Bun.file(join(dir, '.git', 'filter-env')).text()
    expect(seen).toContain('PATH=')
    expect(seen).not.toContain('ghs_test_hook')
  },
  120_000,
)

test('no checkout is an error', async () => {
  expect((await typecheck(contextOf({}))).state).toBe('error')
})

test("a monorepo whose packages are typed from their builds: the workspace packages tsc couldn't find", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-mono-'))
  dirs.push(dir)
  await Bun.write(join(dir, 'package.json'), JSON.stringify({ name: 'root', workspaces: ['lib', 'ui'] }))
  await Bun.write(join(dir, 'lib/package.json'), JSON.stringify({ name: '@acme/lib' }))
  await Bun.write(join(dir, 'ui/package.json'), JSON.stringify({ name: 'acme-ui' }))
  git(dir, 'init', '-q')
  git(dir, 'add', '-A')
  const output = [
    "ui check: a.ts(1,20): error TS2307: Cannot find module '@acme/lib/config' or its corresponding type declarations.",
    "ui check: b.ts(2,20): error TS2307: Cannot find module 'acme-ui' or its corresponding type declarations.",
    "ui check: c.ts(3,20): error TS2307: Cannot find module 'left-pad' or its corresponding type declarations.",
  ].join('\n')
  expect(await missingWorkspaceModules(output, dir)).toEqual(['@acme/lib', 'acme-ui'])
  expect(await missingWorkspaceModules("x.ts(1,1): error TS2322: Type 'string' is not assignable to type 'number'.", dir)).toEqual([])
})

test('the first errors of tsc, ESLint and Biome', () => {
  expect(firstErrors("/w/src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.\n", '/w')).toEqual([
    "src/a.ts:3 TS2322 Type 'string' is not assignable to type 'number'.",
  ])
  expect(firstErrors("src/a.ts:3:5 - error TS2304: Cannot find name 'x'.\n", '/w')).toEqual(["src/a.ts:3 TS2304 Cannot find name 'x'."])
  expect(
    firstErrors(
      "\n/w/app/page.tsx\n  12:5  error  'x' is assigned a value but never used  @typescript-eslint/no-unused-vars\n  13:1  warning  Unexpected console  no-console\n",
      '/w',
    ),
  ).toEqual(["app/page.tsx:12 'x' is assigned a value but never used (@typescript-eslint/no-unused-vars)"])
  expect(firstErrors('src/a.ts:3:7 lint/correctness/noUnusedVariables  FIXABLE  ━━━━━━━━━━\n\n  ✖ This variable is unused.\n', '/w')).toEqual([
    'src/a.ts:3 lint/correctness/noUnusedVariables This variable is unused.',
  ])
  expect(firstErrors('\x1b[31mSomething broke\x1b[0m\nfor good\n', '/w')).toEqual(['Something broke', 'for good'])
})
