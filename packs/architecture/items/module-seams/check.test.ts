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
const many = (dir: string, count: number, ext = 'ts') => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${dir}/file${i}.${ext}`, `export const x${i} = ${i}\n`]))

test('an import past a module entry fails, naming the module whose seam it crosses', async () => {
  const outcome = await run({
    'core/fix/index.ts': "export { fix } from './fix.ts'\n",
    'core/fix/fix.ts': "import { load } from '../workspace/load.ts'\nexport const fix = load\n",
    'core/workspace/index.ts': "export { load } from './load.ts'\n",
    'core/workspace/load.ts': 'export const load = 1\n',
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence: "1 imports reach past a module's entry: core/fix/fix.ts → core/workspace/load.ts (behind core/workspace/'s entry)",
  })
})

test('a nested module counts as behind the outer one', async () => {
  const outcome = await run({
    'cli/main.ts': "import { visit } from '../core/checks/web/browser.ts'\nvisit\n",
    'core/checks/index.ts': "export { visit } from './web/index.ts'\n",
    'core/checks/web/index.ts': "export { visit } from './browser.ts'\n",
    'core/checks/web/browser.ts': 'export const visit = 1\n',
  })
  expect(outcome.evidence).toContain("behind core/checks/'s entry")
})

test('sibling folders that import each other fail as a cycle', async () => {
  const outcome = await run({
    'app/ui/pane.tsx': "import { open } from '../domain/pr'\nexport type Pane = string\nopen\n",
    'app/domain/pr.ts': "import type { Pane } from '../ui/pane'\nexport const open = (p: Pane) => p\n",
  })
  expect(outcome).toEqual({ state: 'fail', evidence: 'sibling folders import each other: app/domain ↔ app/ui' })
})

test('imports through entries, one way, pass', async () => {
  const outcome = await run({
    'cli/main.ts': "import { fix } from '../core/fix/index.ts'\nfix\n",
    'core/fix/index.ts': "export { fix } from './fix.ts'\n",
    'core/fix/fix.ts': "import { load } from '../workspace'\nexport const fix = load\n",
    'core/fix/fix.test.ts': "import { fix } from './fix.ts'\nfix\n",
    'core/workspace/index.ts': "export { load } from './load.ts'\n",
    'core/workspace/load.ts': 'export const load = 1\n',
  })
  expect(outcome.evidence).toContain('3 modules entered only through their entry')
  expect(outcome.state).toBe('pass')
})

test('junk: re-exporting the internals from the entry still passes the seam, but a cycle through the entry still fails', async () => {
  const outcome = await run({
    'core/a/index.ts': "export * from './impl.ts'\n",
    'core/a/impl.ts': "import { b } from '../b/index.ts'\nexport const a = b\n",
    'core/b/index.ts': "export * from './impl.ts'\n",
    'core/b/impl.ts': "import { a } from '../a/index.ts'\nexport const b = a\n",
  })
  expect(outcome).toEqual({ state: 'fail', evidence: 'sibling folders import each other: core/a ↔ core/b' })
})

test('without a local checkout it says what it needs', async () => {
  expect(await check(contextOf({ repo: 'acme/widgets' }))).toMatchObject({ state: 'error' })
})
