import { afterAll, describe, expect, test } from 'bun:test'
import { contextOf } from 'just-standards/sdk/testing/repo'
import { cleanUp, toolTest, project, tsconfig } from '../../project.ts'
import { CONFIG_FILE, inScope, nearestTsconfig, scopeOf, tsconfigsOf } from '../../tsc.ts'
import typecheck from './check.ts'

afterAll(cleanUp)
const run = async (files: Record<string, string | null>) => typecheck(contextOf({ path: await project(files) }))
const LONG = 120_000

// Skipped, with bun's notice, where tsc can't be found; failed there on CI.
describe('junk: the cheapest hacks fail', () => {
  toolTest(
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

  toolTest(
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

  toolTest(
    'junk: noCheck in the tsconfig (tsc then exits 0 on a type error) fails',
    async () => {
      const outcome = await run({ 'tsconfig.json': tsconfig({}, { noCheck: true }), 'src/index.ts': "export const n: number = 'one'\n" })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toStartWith('tsconfig.json sets noCheck: tsc reports no type error at all')
    },
    LONG,
  )

  toolTest(
    'junk: a nested tsconfig that checks nothing does not excuse its folder',
    async () => {
      const outcome = await run({
        'tsconfig.json': tsconfig({ include: ['src/index.ts'] }),
        'src/lib/tsconfig.json': JSON.stringify({ files: [] }),
        'src/lib/a.ts': "export const a: number = 'a'\n",
        'src/lib/b.ts': 'export const b = 1\n',
      })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain('the tsconfigs leave 2 of 3 TypeScript files unchecked')
    },
    LONG,
  )

  toolTest(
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

toolTest(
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

toolTest(
  'config files, and scripts outside every include, are not counted; a folder with its own tsconfig is checked by it',
  async () => {
    const outcome = await run({
      'vite.config.ts': 'export default {}\n',
      'scripts/a.ts': 'export const a = 1\n',
      'scripts/b.ts': 'export const b = 2\n',
      'e2e/tsconfig.json': tsconfig({ include: ['.'] }),
      'e2e/home.spec.ts': 'export const home: string = "/"\n',
    })
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toStartWith('`tsc --noEmit` passed on tsconfig.json, e2e/tsconfig.json (')
    expect(outcome.evidence).toContain('2 of 2 tracked TypeScript files')
    const broken = await run({ 'e2e/tsconfig.json': tsconfig({ include: ['.'] }), 'e2e/home.spec.ts': 'export const home: number = "/"\n' })
    expect(broken.state).toBe('fail')
    expect(broken.evidence).toContain('e2e/home.spec.ts:1 TS2322')
  },
  LONG,
)

toolTest(
  'project references: the referenced project is built (tsc -b) first, so an import of it is no TS6305',
  async () => {
    const lib = { compilerOptions: { composite: true, strict: true, outDir: 'dist', rootDir: 'src', module: 'ESNext', moduleResolution: 'Bundler', types: [] } }
    const outcome = await run({
      'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './packages/lib' }, { path: './packages/app' }] }),
      'packages/lib/package.json': JSON.stringify({ name: 'lib' }),
      'packages/lib/tsconfig.json': JSON.stringify({ ...lib, include: ['src'] }),
      'packages/lib/src/index.ts': 'export const x: number = 1\n',
      'packages/app/package.json': JSON.stringify({ name: 'app' }),
      'packages/app/tsconfig.json': tsconfig({ include: ['src'], references: [{ path: '../lib' }] }),
      'packages/app/src/index.ts': "import { x } from '../../lib/src/index'\nexport const y: number = x\n",
      'src/index.ts': null,
    })
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toStartWith('`tsc --noEmit` passed on packages/app/tsconfig.json, packages/lib/tsconfig.json (2 files')
  },
  LONG,
)

test('where a tsconfig claims files, and which tsconfig a folder has', () => {
  expect(scopeOf(['src', 'src/**/*.ts', 'vite.config.ts', 'test/setup.ts', './*.ts'], '.')).toEqual([
    { path: 'src' },
    { path: 'src' },
    { path: 'vite.config.ts', file: true },
    { path: 'test' },
    { path: '' },
  ])
  expect(scopeOf(['src'], 'packages/ui')).toEqual([{ path: 'packages/ui/src' }])
  expect(inScope('src/a/b.ts', [{ path: 'src' }])).toBe(true)
  expect(inScope('scripts/a.ts', [{ path: 'src' }, { path: 'vite.config.ts', file: true }])).toBe(false)
  expect(nearestTsconfig('e2e/specs/a.ts', new Set(['tsconfig.json', 'e2e/tsconfig.json']))).toBe('e2e/tsconfig.json')
  expect(nearestTsconfig('scripts/a.ts', new Set(['e2e/tsconfig.json']))).toBeUndefined()
  for (const path of ['vite.config.ts', 'apps/web/next.config.mts', 'vitest.config.e2e.ts']) expect(CONFIG_FILE.test(path)).toBe(true)
  expect(CONFIG_FILE.test('src/config.ts')).toBe(false)
})

test('the tsconfigs: the root one and each workspace package’s, never a generated folder’s', () => {
  expect(
    tsconfigsOf(['tsconfig.json', 'apps/web/tsconfig.json', 'apps/web/package.json', 'docs/tsconfig.json', 'dist/x/tsconfig.json', 'dist/x/package.json']),
  ).toEqual(['tsconfig.json', 'apps/web/tsconfig.json'])
})
