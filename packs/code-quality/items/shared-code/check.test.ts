import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import sharedCode, { relativeImports } from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const check = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return sharedCode(contextOf({ path: dir }))
}
const MONO = {
  'package.json': JSON.stringify({ private: true, workspaces: ['apps/*', 'packages/*'] }),
  'apps/a/package.json': JSON.stringify({ name: 'a', dependencies: { '@acme/lib': 'workspace:*' } }),
  'apps/b/package.json': JSON.stringify({ name: 'b' }),
  'packages/lib/package.json': JSON.stringify({ name: '@acme/lib' }),
  'packages/lib/src/format.ts': 'export const format = (n: number) => n.toFixed(2)\n',
}
const helper = Array.from({ length: 20 }, (_, i) => `export const rate${i} = (n: number) => n * ${i}`).join('\n')

test('junk: one app importing another app’s code by relative path fails', async () => {
  const outcome = await check({
    ...MONO,
    'apps/a/src/page.ts': "import { price } from '../../b/src/price'\nexport default price\n",
    'apps/b/src/price.ts': 'export const price = 1\n',
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('cross-package import: apps/a/src/page.ts imports ../../b/src/price (inside apps/b)')
})

test('junk: the same import hidden behind a tsconfig paths alias fails', async () => {
  const outcome = await check({ ...MONO, 'apps/a/tsconfig.json': '{ "compilerOptions": { "paths": { "@b/*": ["../b/src/*"], "@/*": ["./src/*"] } } }' })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('cross-package import: apps/a/tsconfig.json maps @b/* to ../b/src/* (outside apps/a)')
  expect(outcome.evidence).not.toContain('@/*')
})

test('junk: the same helper copied whole into two apps fails', async () => {
  const outcome = await check({ ...MONO, 'apps/a/src/rates.ts': helper, 'apps/b/lib/rates.ts': `// copied\n${helper}` })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('copied helper: apps/a/src/rates.ts = apps/b/lib/rates.ts')
})

test('packages imported by name, relative imports within a package: passes; a single package is n/a', async () => {
  const outcome = await check({
    ...MONO,
    'apps/a/src/page.ts': "import { format } from '@acme/lib'\nimport { x } from './x'\nexport default [format, x]\n",
    'apps/a/src/x.ts': 'export const x = 1\n',
  })
  expect(outcome).toEqual({ state: 'pass', evidence: '3 workspace packages import each other by name only, and share no copied helper (3 source files)' })
  expect((await check({ 'package.json': '{}', 'src/a.ts': "import '../b'\n" })).state).toBe('na')
})

test('relative specifiers in imports, re-exports, dynamic imports and require', () => {
  expect(
    relativeImports("import a from './a'\nexport { b } from '../b'\nconst c = await import('./c')\nrequire('../d')\nimport 'left-pad'\nimport './e.css'\n"),
  ).toEqual(['./a', '../b', './c', '../d', './e.css'])
})
