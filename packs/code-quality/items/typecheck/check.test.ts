import { afterAll, describe, expect, test } from 'bun:test'
import { contextOf } from 'just-standards/sdk/testing/repo'
import { cleanUp, hasTools, project, tsconfig } from '../../project.ts'
import { tsconfigsOf } from '../../tsc.ts'
import typecheck from './check.ts'

afterAll(cleanUp)
const run = async (files: Record<string, string | null>) => typecheck(contextOf({ path: await project(files) }))
const LONG = 120_000

// Skipped, with bun's notice, only where tsc can't be found.
describe('junk: the cheapest hacks fail', () => {
  test.skipIf(!hasTools)(
    'junk: `"typecheck": "true"` is not run; tsc itself finds the error',
    async () => {
      const outcome = await run({ 'src/index.ts': "export const n: number = 'one'\n" })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toMatch(
        /^`tsc --noEmit` fails on tsconfig.json in a fresh worktree at \w{7}: src\/index.ts:1 TS2322 Type 'string' is not assignable to type 'number'.$/,
      )
    },
    LONG,
  )

  test.skipIf(!hasTools)(
    'junk: a tsconfig that checks nothing fails, with files: [] or include: []',
    async () => {
      const files = await run({ 'tsconfig.json': tsconfig({ files: [], include: undefined }), 'src/index.ts': "export const n: number = 'one'\n" })
      expect(files.state).toBe('fail')
      expect(files.evidence).toStartWith("tsconfig.json checks no file (tsconfig.json:1 TS18002 The 'files' list in config file 'tsconfig.json' is empty.)")
      const include = await run({ 'tsconfig.json': tsconfig({ include: [] }) })
      expect(include.state).toBe('fail')
      expect(include.evidence).toStartWith('tsconfig.json checks no file (')
    },
    LONG,
  )

  test.skipIf(!hasTools)(
    'junk: a tsconfig narrowed to one clean file leaves the rest unchecked',
    async () => {
      const outcome = await run({
        'tsconfig.json': tsconfig({ include: ['src/index.ts'] }),
        'src/lib/a.ts': "export const a: number = 'a'\n",
        'src/lib/b.ts': 'export const b = 1\n',
      })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain('the tsconfigs leave 2 of 3 TypeScript files unchecked')
      expect(outcome.evidence).toContain('src/lib/ (2)')
    },
    LONG,
  )
})

test.skipIf(!hasTools)(
  'clean code passes; a solution-style tsconfig is followed to its references',
  async () => {
    const outcome = await run({})
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toMatch(/^`tsc --noEmit` passed on tsconfig.json \(1 files, 1 of 1 tracked TypeScript files\) in a fresh worktree at \w{7}$/)
    const solution = await run({
      'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }),
      'tsconfig.app.json': tsconfig(),
    })
    expect(solution.state).toBe('pass')
    expect(solution.evidence).toStartWith('`tsc --noEmit` passed on tsconfig.app.json')
  },
  LONG,
)

test('the tsconfigs: the root one and each workspace package’s, never a generated folder’s', () => {
  expect(
    tsconfigsOf(['tsconfig.json', 'apps/web/tsconfig.json', 'apps/web/package.json', 'docs/tsconfig.json', 'dist/x/tsconfig.json', 'dist/x/package.json']),
  ).toEqual(['tsconfig.json', 'apps/web/tsconfig.json'])
})
