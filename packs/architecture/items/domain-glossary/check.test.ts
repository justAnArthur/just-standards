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

const glossary = (terms: string[]) => `# Standards\n\nWhat a business holds its assets to.\n\n## Language\n\n${terms.map(t => `**${t}**:\nA thing.\n_Avoid_: stuff\n`).join('\n')}`
const code = {
  'core/pack.ts': 'export interface LoadedPack {}\nexport const packSources = []\nexport function checkBusiness() {}\n',
  'core/cell.ts': 'export type CellStatus = string\nconst fix_run = 1\nconst asset = {}\n',
}

test('no glossary fails', async () => {
  expect(await run(code)).toEqual({ state: 'fail', evidence: 'no GLOSSARY.md at the root' })
})

test('a glossary whose terms the code uses passes, across camelCase, snake_case and plurals', async () => {
  const outcome = await run({ ...code, 'GLOSSARY.md': glossary(['Pack', 'Pack source', 'Business', 'Cell', 'Fix run', 'Asset']) })
  expect(outcome).toEqual({ state: 'pass', evidence: 'GLOSSARY.md: 6 terms, 6 used in the code' })
})

test('too few terms fail', async () => {
  expect((await run({ ...code, 'GLOSSARY.md': glossary(['Pack', 'Cell']) })).evidence).toBe('GLOSSARY.md defines 2 terms as `**Term**:`; a domain needs at least 5')
})

test('junk: a glossary of words the code never says fails', async () => {
  const outcome = await run({ ...code, 'GLOSSARY.md': glossary(['Order', 'Invoice', 'Customer', 'Shipment', 'Pack']) })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toStartWith('only 1 of 5 glossary terms appear in the code; missing: Order, Invoice, Customer, Shipment')
})

test('junk: a term only found inside a longer word does not count', async () => {
  const outcome = await run({ 'src/x.ts': 'const packaging = 1\nconst cellar = 2\nconst assetsManifest = 3\n', 'GLOSSARY.md': glossary(['Pack', 'Cell', 'Age', 'Man', 'Fest']) })
  expect(outcome.state).toBe('fail')
})

test('a GLOSSARY-MAP.md points to the glossaries of each context', async () => {
  const outcome = await run({
    ...code,
    'GLOSSARY-MAP.md': '# Glossary Map\n\n- [Packs](./core/GLOSSARY.md): packs and items\n',
    'core/GLOSSARY.md': glossary(['Pack', 'Business', 'Cell', 'Fix run', 'Asset']),
  })
  expect(outcome.state).toBe('pass')
})
