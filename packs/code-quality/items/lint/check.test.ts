import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contextOf } from 'just-standards/sdk/testing/repo'
import { biomeConfig, biomeOff, biomeProcessed, eslintArgs } from '../../linters.ts'
import { cleanUp, eslintConfig, toolTest, project, rulesOff } from '../../project.ts'
import lint from './check.ts'

afterAll(cleanUp)
const run = async (files: Record<string, string | null>) => lint(contextOf({ path: await project(files) }))
const LONG = 120_000

// Skipped, with bun's notice, where eslint or tsc can't be found; failed there on CI.
describe('junk: the cheapest hacks fail', () => {
  toolTest(
    'junk: `"lint": "true"` is not run; ESLint itself finds the error',
    async () => {
      const outcome = await run({ 'src/index.ts': 'var x = 1\nexport { x }\n' })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toMatch(
        /^ESLint found 1 errors in 2 files in a fresh worktree at \w{7}: src\/index.ts:1 Unexpected var, use let or const instead. \(no-var\)$/,
      )
    },
    LONG,
  )

  toolTest(
    'junk: a config that turns every rule off fails',
    async () => {
      const outcome = await run({ 'eslint.config.mjs': rulesOff })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain('eslint.config.mjs turns on 0 rules at error for src/index.ts')
    },
    LONG,
  )

  toolTest(
    'junk: a config that ignores the source fails',
    async () => {
      const outcome = await run({ 'eslint.config.mjs': eslintConfig({}, "{ ignores: ['src/**'] }"), 'src/a.ts': 'export const a = 1\n' })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain('ESLint skips 2 of 3 source files (ignored, or not matched by eslint.config.mjs)')
      expect(outcome.evidence).toContain('src/ (2)')
    },
    LONG,
  )

  toolTest(
    "junk: a Next app linted without Next's rules fails (absorbs nextjs/lint)",
    async () => {
      const outcome = await run({ 'apps/web/package.json': JSON.stringify({ dependencies: { next: '16.0.0' } }), 'apps/web/page.ts': 'export const p = 1\n' })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain("Next's rules don't run on apps/web (no @next/next/* rule on for apps/web/page.ts)")
    },
    LONG,
  )
})

toolTest(
  'clean code under a real config passes; no config fails',
  async () => {
    const outcome = await run({})
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toMatch(/^ESLint \(eslint.config.mjs, \d+ rules at error\) linted 2 of 2 source files clean in a fresh worktree at \w{7}$/)
    const none = await run({ 'eslint.config.mjs': null })
    expect(none.state).toBe('fail')
    expect(none.evidence).toStartWith('no ESLint or Biome config in the repo or above')
  },
  LONG,
)

test('a Biome config with its linter, every rule or every group off lints nothing', () => {
  expect(biomeOff({ linter: { enabled: false } })).toBe("turns Biome's linter off")
  expect(biomeOff({ linter: { rules: { recommended: false } } })).toBe('turns off the recommended rules and turns no rule on')
  expect(biomeOff({ linter: { rules: { recommended: false, suspicious: { noExplicitAny: 'error' } } } })).toBeUndefined()
  expect(biomeOff({})).toBeUndefined()
  const groups = ['a11y', 'complexity', 'correctness', 'performance', 'security', 'style', 'suspicious']
  expect(biomeOff({ linter: { rules: Object.fromEntries(groups.map(group => [group, 'off'])) } })).toBe('turns every rule group off')
  expect(biomeOff({ linter: { rules: Object.fromEntries(groups.map(group => [group, { recommended: false }])) } })).toBe('turns every rule group off')
  expect(biomeOff({ linter: { rules: { ...Object.fromEntries(groups.map(group => [group, 'off'])), correctness: 'error' } } })).toBeUndefined()
})

test('Biome counts only the source it lints: its verbose list of processed files, JSON and CSS left out', () => {
  const output = `src/a.ts:1:1 lint/x ━━━\n\n VERBOSE ━━━\n\n  i Files processed:\n  \n  - biome.json\n  - data.json\n  - s.css\n  - src/a.ts\n  - src/b.tsx\n  \n\n VERBOSE ━━━\n\n  i Files fixed:\n\n  ! The list is empty.\n\nChecked 5 files in 1ms.`
  expect(biomeProcessed(output)).toEqual(['biome.json', 'data.json', 's.css', 'src/a.ts', 'src/b.tsx'])
  expect(biomeProcessed('Checked 0 files in 1ms.')).toEqual([])
})

test("Biome's extends: a nested config's `//` is the root config, a path is read beside it", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-biome-'))
  try {
    await Bun.write(join(dir, 'biome.json'), JSON.stringify({ linter: { rules: { suspicious: { noExplicitAny: 'error' } } } }))
    await Bun.write(join(dir, 'base.json'), JSON.stringify({ linter: { rules: { suspicious: { noEmptyBlockStatements: 'error' } } } }))
    await Bun.write(join(dir, 'apps/web/biome.json'), JSON.stringify({ root: false, extends: ['//', '../../base.json'] }))
    expect((await biomeConfig(join(dir, 'apps/web/biome.json'), dir))?.linter?.rules).toEqual({
      suspicious: { noExplicitAny: 'error', noEmptyBlockStatements: 'error' },
    })
    await Bun.write(
      join(dir, 'apps/api/biome.jsonc'),
      '// off here\n{ "root": false, "extends": "//", "linter": { "rules": { "suspicious": { "noExplicitAny": "off" } } } }',
    )
    expect((await biomeConfig(join(dir, 'apps/api/biome.jsonc'), dir))?.linter?.rules).toEqual({ suspicious: { noExplicitAny: 'off' } })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('ESLint writes its report to a file; a legacy config lints every JavaScript and TypeScript extension, not only .js', () => {
  expect(eslintArgs({ kind: 'eslint', config: '/r/eslint.config.mjs', legacy: false }, '/t/r.json')).toEqual([
    '--format',
    'json',
    '--output-file',
    '/t/r.json',
    '.',
  ])
  expect(eslintArgs({ kind: 'eslint', config: '/r/.eslintrc.json', legacy: true }, '/t/r.json')).toEqual([
    '--format',
    'json',
    '--output-file',
    '/t/r.json',
    '--ext',
    '.js,.jsx,.ts,.tsx,.mjs,.cjs',
    '.',
  ])
})

test('a repo with a linter config but no JavaScript or TypeScript source is na', async () => {
  const outcome = await run({ 'src/index.ts': null, 'eslint.config.mjs': null, 'tsconfig.json': null, 'biome.json': '{}', 'main.py': 'print(1)\n' })
  expect(outcome).toMatchObject({ state: 'na', evidence: expect.stringContaining('no JavaScript or TypeScript source') })
}, 60_000)
