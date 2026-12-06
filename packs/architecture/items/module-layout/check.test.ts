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
const many = (dir: string, count: number, ext = 'ts') =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`${dir}/file${i}.${ext}`, `export const x${i} = ${i}\n`]))

test('a flat folder fails, named with its count', async () => {
  const outcome = await run({ ...many('core', 13), ...many('cli', 2) })
  expect(outcome).toEqual({ state: 'fail', evidence: 'flat folders, over 12 source files each: core/ (13 files)' })
})

test('the same code in module folders passes', async () => {
  const outcome = await run({ ...many('core/workspace', 7), ...many('core/checks', 6), ...many('cli', 2) })
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toBe('15 source files in 3 folders, none with more than 12 of its own')
})

test("tests, fixtures, examples and generated files don't make a folder flat", async () => {
  const tests = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`core/t${i}.test.ts`, 'test']))
  const outcome = await run({
    ...many('core', 5),
    ...tests,
    ...many('examples/site/components', 30, 'tsx'),
    ...many('core/fixtures', 15),
    'src/payload-types.ts': 'x',
  })
  expect(outcome.state).toBe('pass')
})

test('junk: splitting a flat folder into numbered folders of 12 still counts files per folder', async () => {
  const outcome = await run({ ...many('core/a', 12), ...many('core/b', 13) })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('core/b/ (13 files)')
})

test('junk: a flat folder renamed fixtures/ or examples/ still counts when the source imports it', async () => {
  const hidden = many('src/fixtures', 20)
  const index = Object.keys(hidden)
    .map((path, i) => `import { x${i} } from './${path.slice(4).replace(/\.ts$/, '')}'`)
    .join('\n')
  const outcome = await run({ ...hidden, 'src/index.ts': `${index}\n` })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('src/fixtures/ (20 files)')
})

test('a repo with no source code is not applicable, not a pass', async () => {
  expect((await run({ 'README.md': '# docs only\n' })).state).toBe('na')
})
