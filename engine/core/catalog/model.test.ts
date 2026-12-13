import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cellsOf } from '../checks/index.ts'
import { Item, loadWorkspace } from '../workspace/index.ts'
import { modelProblems } from './model.ts'

let dir = ''
const LAW = 'https://eur-lex.europa.eu/eli/reg/2016/679/oj'
const DOCS = 'https://nextjs.org/docs'
const lock = (urls: string[]) => JSON.stringify(Object.fromEntries(urls.map(url => [url, { sha256: 'x', checked_at: '2026-12-12T00:00:00Z', items: [] }])))
const source = (url: string, type: string) => `basis:\n  kind: source\n  sources:\n    - { title: T, url: "${url}", type: ${type} }\n`
const practice = (why = 'A visitor reads a site without one as unfinished and leaves.') => `basis:\n  kind: practice\n  why: ${why}\n`
const item = (id: string, extra: string, check = '{ kind: http, requests: [{ path: /, expect: [{ status: 200 }] }] }') =>
  `id: ${id}\nversion: 1\ntitle: ${id}\nwhy: x\napplies_to: [website]\ntags: [seo]\n${extra}check: ${check}\n`
const RUNS = 'runs_on: anonymous\ncost: free\ninterval: weekly\n'
const TESTS = "import { test } from 'bun:test'\ntest('met', () => 'pass')\ntest('junk: a copy fails', () => {})\n"

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-model-'))
  const w = (path: string, body: string) => Bun.write(join(dir, path), body)
  const pack = (id: string, area: string, items: string[], extra = '') =>
    w(`packs/${id}/pack.yml`, `id: ${id}\nversion: 1\ntitle: ${id}\n${area ? `area: ${area}\n` : ''}${extra}items: [${items.join(', ')}]\n`)

  await pack('law', 'lawful', ['ok', 'practised', 'docs-only', 'nowhere'], 'changelog:\n  - { version: 1, date: 2026-12-12, notes: first }\n')
  await w('packs/law/sources.lock.json', lock([LAW, DOCS]))
  await w('packs/law/items/ok/item.yml', item('ok', `${source(LAW, 'law')}jurisdictions: [eu, sk]\n${RUNS}`))
  await w('packs/law/items/practised/item.yml', item('practised', `${practice()}jurisdictions: [eu]\n${RUNS}`))
  await w('packs/law/items/docs-only/item.yml', item('docs-only', `${source(DOCS, 'official-docs')}jurisdictions: [eu]\n${RUNS}`))
  await w('packs/law/items/nowhere/item.yml', item('nowhere', `${source(LAW, 'law')}${RUNS}`))

  await pack(
    'look',
    'trustworthy',
    ['must-practice', 'unlocked', 'judged', 'older'],
    'changelog:\n  - { version: 1, date: 2026-11-01, notes: before the field }\n',
  )
  await w('packs/look/items/must-practice/item.yml', item('must-practice', `severity: must\n${practice()}${RUNS}`))
  await w('packs/look/items/unlocked/item.yml', item('unlocked', `${source(DOCS, 'official-docs')}runs_on: anonymous\ncost: free\n`))
  await w('packs/look/items/judged/item.yml', item('judged', `${practice()}${RUNS}`, '{ kind: script }'))
  await w('packs/look/items/judged/check.ts', "import { ai } from 'just-standards/sdk'\nexport default () => ({ state: 'na', evidence: String(ai) })\n")
  await w('packs/look/items/judged/check.test.ts', TESTS)
  await w('packs/look/items/older/item.yml', item('older', `sources: [{ title: T, url: "${DOCS}" }]\n${RUNS}`))

  await pack('code', 'built-well', ['must-practice', 'levelless', 'quota'], 'verified: true\n')
  await w(
    'packs/code/items/must-practice/item.yml',
    item('must-practice', `severity: must\n${practice()}runs_on: source\ncost: free\nlevel: repo\ninterval: weekly\n`),
  )
  await w('packs/code/items/must-practice/check.test.ts', TESTS)
  await w(
    'packs/code/items/levelless/item.yml',
    item('levelless', `${practice()}stacks: [{ name: next, version: ">=15" }]\nruns_on: source\ncost: free\ninterval: weekly\n`),
  )
  await w('packs/code/items/quota/item.yml', item('quota', `${practice()}runs_on: anonymous\ncost: free\nlevel: app\ninterval: daily\n`, '{ kind: psi }'))

  await pack('bare', '', [])
})
afterAll(() => rm(dir, { recursive: true, force: true }))

test('validate holds every pack and item to the model: area, basis, jurisdictions, where and how it runs, typed changes', async () => {
  const ws = await loadWorkspace(dir, join(dir, 'no-bundled-packs'))
  const findings = await modelProblems(ws)
  const errors = findings.filter(finding => finding.strict).map(finding => `${finding.item}: ${finding.problem.split(/[:(]/)[0]}`)
  // packs load in directory order, which differs between filesystems
  expect(errors.sort()).toEqual(
    [
      'law: changelog 1 has no change',
      'law/practised: a Lawful item rests on the law',
      'law/docs-only: a Lawful item cites at least one law or regulator',
      'law/nowhere: a Lawful item names its jurisdictions',
      'look/must-practice: a practice is never must, except in Built well',
      "look/unlocked: cites a source its pack's sources.lock.json lacks",
      'look/unlocked: no interval',
      'look/judged: it asks the AI judge',
      'look/older: sources is the older field',
      // a verified pack outside just-standards, which isn't strict either
      'code: verified',
      'code: a verified pack is strict',
      'code/levelless: an item that reads the repo has a level',
      // its fixtures are errors in a verified pack
      'code/levelless: fixtures missing',
      'code/quota: level is only for items that read the repo ',
      'code/quota: a psi check never runs on an anonymous scan',
      'code/quota: fixtures missing',
      'bare: pack.yml has no area',
    ].sort(),
  )
  // an untyped entry from before the field is fine; a must practice is allowed in Built well
  expect(errors.some(error => error.startsWith('look: changelog') || error.startsWith('code/must-practice'))).toBe(false)
  // fixtures outside a verified pack are warnings: the AI-judged one returns na without a test of it
  const judged = findings.find(finding => finding.item === 'look/judged' && finding.problem.startsWith('fixtures'))
  expect(judged).toMatchObject({ strict: false, problem: 'fixtures missing: na (its script returns it)' })
})

test('sources stay what workers read: the cited sources of a basis, none for a practice, the older field as it was', async () => {
  const ws = await loadWorkspace(dir, join(dir, 'no-bundled-packs'))
  const of = (key: string) => [...ws.packs.values()].flatMap(pack => pack.entries).find(entry => entry.key === key)!
  expect(of('law/ok').sources).toEqual([{ title: 'T', url: LAW }])
  expect(of('look/must-practice').sources).toEqual([])
  expect(of('look/older').sources).toEqual([{ title: 'T', url: DOCS }])
  const both = Bun.YAML.parse(item('both', `${source(LAW, 'law')}sources: [{ title: T, url: "${LAW}" }]\n`))
  expect(Item.safeParse(both).success).toBe(false)
})

test('stacks keep an item to the checkouts that use the framework, in its range', async () => {
  const w = (path: string, body: string) => Bun.write(join(dir, path), body)
  await w('new/package.json', JSON.stringify({ dependencies: { next: '^16.0.0' } }))
  await w('old/package.json', JSON.stringify({ dependencies: { next: '14.2.0' } }))
  await w(
    'businesses/acme.yml',
    `id: acme\nname: Acme\nassets:\n  - { id: new, kind: website, path: ${join(dir, 'new')} }\n  - { id: old, kind: website, path: ${join(dir, 'old')} }\npacks: [code]\n`,
  )
  const ws = await loadWorkspace(dir, join(dir, 'no-bundled-packs'))
  const cells = cellsOf(ws.businesses[0]!, ws).filter(cell => cell.item.id === 'levelless')
  expect(cells.map(cell => cell.asset.id)).toEqual(['new'])
  await rm(join(dir, 'businesses'), { recursive: true })
})

test("a source basis carries the part of the check its sources don't set as a practice, its references watched", async () => {
  const { citedBy } = await import('./sources.ts')
  const withPractice = Bun.YAML.parse(
    item(
      'floor',
      `${source(DOCS, 'spec')}  practice:\n    why: The spec sets no measure, so the floor is ours, from these cases.\n    references: [{ title: R, url: "https://example.org/floor" }]\n`,
    ),
  )
  const parsed = Item.parse(withPractice)
  expect(parsed.basis).toMatchObject({ kind: 'source', practice: { why: expect.stringContaining('the floor is ours') } })
  expect(citedBy(parsed).map(link => link.url)).toEqual([DOCS, 'https://example.org/floor'])
  expect(Item.safeParse(Bun.YAML.parse(item('loose', `${source(DOCS, 'spec')}  practice: { why: x, extra: y }\n`))).success).toBe(false)
})
