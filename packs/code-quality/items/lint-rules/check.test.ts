import { afterAll, describe, expect, test } from 'bun:test'
import { contextOf } from 'just-standards/sdk/testing/repo'
import { biomeGaps, disables, eslintGaps } from '../../lint-rules.ts'
import { cleanUp, eslintConfig, toolTest, project, tsconfig } from '../../project.ts'
import lintRules from './check.ts'

afterAll(cleanUp)
const run = async (files: Record<string, string | null>) => lintRules(contextOf({ path: await project(files) }))
const LONG = 120_000
// Built at run time, so this file holds no disable comment the repo's own check would read.
const disable = (rules = '') => `/* ${['eslint', 'disable'].join('-')}${rules ? ` ${rules}` : ''} */`

// Skipped, with bun's notice, where eslint or tsc can't be found; failed there on CI.
describe('junk: the cheapest hacks fail', () => {
  toolTest(
    'junk: the presets on, with no-explicit-any turned off and empty catch allowed, fail',
    async () => {
      const outcome = await run({
        'eslint.config.mjs': eslintConfig({ '@typescript-eslint/no-explicit-any': 'off', 'no-empty': ['error', { allowEmptyCatch: true }] }),
      })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain('src/index.ts: @typescript-eslint/no-explicit-any is off, no-empty allows an empty catch (eslint.config.mjs)')
    },
    LONG,
  )

  toolTest(
    'junk: the rules on, then switched off for the source folder, or for a file by comment',
    async () => {
      const override = await run({ 'eslint.config.mjs': eslintConfig({}, `{ files: ['src/**'], rules: { '@typescript-eslint/no-explicit-any': 'warn' } }`) })
      expect(override.evidence).toContain('src/index.ts: @typescript-eslint/no-explicit-any is warn')
      const comment = await run({ 'src/any.ts': `${disable('@typescript-eslint/no-explicit-any')}\nexport const a: any = 1\n` })
      expect(comment.state).toBe('fail')
      expect(comment.evidence).toContain('src/any.ts:1 disables @typescript-eslint/no-explicit-any for the file')
    },
    LONG,
  )

  toolTest(
    'junk: strict off in the tsconfig allows implicit any',
    async () => {
      const outcome = await run({ 'tsconfig.json': tsconfig({}, { strict: false }) })
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain('tsconfig.json has neither strict nor noImplicitAny')
    },
    LONG,
  )
})

toolTest(
  'both rules at error, strict on, no opt-out: passes',
  async () => {
    const outcome = await run({})
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toStartWith('eslint.config.mjs forbids explicit `any` and an empty catch at error, tsc forbids implicit `any`')
  },
  LONG,
)

test('the effective rules, by severity and option', () => {
  expect(eslintGaps({ '@typescript-eslint/no-explicit-any': [2], 'no-empty': [2, { allowEmptyCatch: false }] }, true)).toEqual([])
  expect(eslintGaps({ '@typescript-eslint/no-explicit-any': 'warn', 'no-empty': ['error', { allowEmptyCatch: true }] }, true)).toEqual([
    '@typescript-eslint/no-explicit-any is warn',
    'no-empty allows an empty catch',
  ])
  expect(eslintGaps({ 'no-empty': 'error' }, false)).toEqual([])
})

test('Biome: both rules at error, and no override turning them down', () => {
  const on = { suspicious: { noExplicitAny: 'error', noEmptyBlockStatements: { level: 'error' } } }
  expect(biomeGaps({ linter: { rules: on } })).toEqual([])
  expect(biomeGaps({ linter: { rules: { recommended: true } } })).toEqual([
    'suspicious.noExplicitAny is not set to error',
    'suspicious.noEmptyBlockStatements is not set to error',
  ])
  expect(biomeGaps({ linter: { rules: on }, overrides: [{ includes: ['src/**'], linter: { rules: { suspicious: { noExplicitAny: 'off' } } } }] })).toEqual([
    'an override for src/** turns noExplicitAny down',
  ])
})

test('junk: a blanket line disable, a file disable over several lines, and a type error silenced without a reason', () => {
  const nextLine = `// ${['eslint', 'disable', 'next', 'line'].join('-')}`
  const sameLine = `// ${['eslint', 'disable', 'line'].join('-')}`
  const multi = `/*\n  ${['eslint', 'disable'].join('-')}\n  @typescript-eslint/no-explicit-any\n*/`
  const ignore = `// @${['ts', 'ignore'].join('-')}`
  const expectError = `// @${['ts', 'expect', 'error'].join('-')}`
  expect(
    disables(
      [
        nextLine,
        `const a = 1 ${sameLine}`,
        multi,
        ignore,
        `${ignore} the SDK's types are wrong here`,
        expectError,
        `${expectError} -- the fixture is malformed on purpose`,
        `${nextLine} no-console -- a CLI prints`,
      ].join('\n'),
    ),
  ).toEqual([
    ':1 disables every ESLint rule on a line',
    ':2 disables every ESLint rule on a line',
    ':3 disables @typescript-eslint/no-explicit-any for the file',
    ':7 silences a type error (@ts-ignore) without a reason',
    ':9 silences a type error (@ts-expect-error) without a reason',
  ])
})

test('comments that switch the rules off', () => {
  const line = `// ${['eslint', 'disable', 'next', 'line'].join('-')} @typescript-eslint/no-explicit-any`
  expect(disables(`${disable()}\n${line}\n${line} -- the SDK types it any\n// @ts-nocheck\n${disable('no-console')}\n`)).toEqual([
    ':1 disables every ESLint rule for the file',
    ':2 disables @typescript-eslint/no-explicit-any without a reason',
    ':4 turns type checking off (@ts-nocheck)',
  ])
})

test('a repo with a linter config but no JavaScript or TypeScript source is na', async () => {
  const outcome = await run({ 'src/index.ts': null, 'eslint.config.mjs': null, 'tsconfig.json': null, 'biome.json': '{}', 'main.py': 'print(1)\n' })
  expect(outcome).toMatchObject({ state: 'na', evidence: expect.stringContaining('no JavaScript or TypeScript source') })
}, 60_000)
