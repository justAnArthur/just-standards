import { afterAll, describe, expect, test } from 'bun:test'
import { contextOf } from 'just-standards/sdk/testing/repo'
import { biomeOff } from '../../linters.ts'
import { cleanUp, eslintConfig, hasTools, project, rulesOff } from '../../project.ts'
import lint from './check.ts'

afterAll(cleanUp)
const run = async (files: Record<string, string | null>) => lint(contextOf({ path: await project(files) }))
const LONG = 120_000

// Skipped, with bun's notice, only where eslint or tsc can't be found.
describe('junk: the cheapest hacks fail', () => {
  test.skipIf(!hasTools)(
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

  test.skipIf(!hasTools)(
    'junk: a config that turns every rule off fails',
    async () => {
      const outcome = await run({ 'eslint.config.mjs': rulesOff })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain('eslint.config.mjs turns on 0 rules at error for src/index.ts')
    },
    LONG,
  )

  test.skipIf(!hasTools)(
    'junk: a config that ignores the source fails',
    async () => {
      const outcome = await run({ 'eslint.config.mjs': eslintConfig({}, "{ ignores: ['src/**'] }"), 'src/a.ts': 'export const a = 1\n' })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain('ESLint skips 2 of 3 source files (ignored, or not matched by eslint.config.mjs)')
      expect(outcome.evidence).toContain('src/ (2)')
    },
    LONG,
  )

  test.skipIf(!hasTools)(
    "junk: a Next app linted without Next's rules fails (absorbs nextjs/lint)",
    async () => {
      const outcome = await run({ 'apps/web/package.json': JSON.stringify({ dependencies: { next: '16.0.0' } }), 'apps/web/page.ts': 'export const p = 1\n' })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain("Next's rules don't run on apps/web (no @next/next/* rule on for apps/web/page.ts)")
    },
    LONG,
  )
})

test.skipIf(!hasTools)(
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

test('a Biome config with its linter or every rule off lints nothing', () => {
  expect(biomeOff({ linter: { enabled: false } })).toBe("turns Biome's linter off")
  expect(biomeOff({ linter: { rules: { recommended: false } } })).toBe('turns off the recommended rules and turns no rule on')
  expect(biomeOff({ linter: { rules: { recommended: false, suspicious: { noExplicitAny: 'error' } } } })).toBeUndefined()
  expect(biomeOff({})).toBeUndefined()
})
