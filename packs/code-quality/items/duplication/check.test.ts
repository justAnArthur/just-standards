import { afterAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import duplication, { jscpdCommand } from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const check = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return duplication(contextOf({ path: dir }))
}
// jscpd from PATH or bunx's cache only: the tests never fetch it.
const command = jscpdCommand(process.cwd())
const hasJscpd = command[0] !== 'bunx' || Bun.spawnSync(['bunx', '--no-install', 'jscpd', '--version'], { stdout: 'ignore', stderr: 'ignore' }).exitCode === 0

/** A function of `n` distinct lines, named `name`. */
const fn = (name: string, n = 24) =>
  `export function ${name}(a: number, b: number) {\n  let total = 0\n${Array.from({ length: n }, (_, i) => `  const v${i} = a * ${i} + b - ${i}; if (v${i} > 10) total += v${i}`).join('\n')}\n  return total\n}\n`

// Skipped, with bun's notice, only where jscpd is neither installed nor in bunx's cache.
describe('junk: the cheapest hacks fail', () => {
  test.skipIf(!hasJscpd)(
    'the same helper copied into two apps fails, naming the clone',
    async () => {
      const outcome = await check({ 'apps/a/src/math.ts': fn('sum'), 'apps/b/src/math.ts': fn('sum'), 'apps/a/src/page.ts': 'export const page = 1\n' })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toMatch(
        /^\d+ of \d+ lines \([\d.]+%\) in 1 clones across 3 source files are duplicated, over 5%; the largest: apps\/a\/src\/math.ts:1-\d+ ≈ apps\/b\/src\/math.ts:1-\d+ \(\d+ lines\)$/,
      )
    },
    120_000,
  )
})

test.skipIf(!hasJscpd)(
  'distinct code passes; build output and fixtures are never read',
  async () => {
    const outcome = await check({
      'src/a.ts': fn('one', 30),
      'src/b.ts': 'export const b = 2\n',
      'dist/a.js': fn('one', 30),
      'src/fixtures/a.ts': fn('one', 30),
    })
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toContain('in 0 clones across 2 source files are duplicated, within 5%')
  },
  120_000,
)

test('no source is n/a; no checkout is an error', async () => {
  expect((await check({ 'README.md': '# hi' })).state).toBe('na')
  expect((await duplication(contextOf({}))).state).toBe('error')
})
