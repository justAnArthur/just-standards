import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scopeOf, strictProblems } from './strict.ts'
import { Check, loadWorkspace } from '../workspace/index.ts'

let dir = ''
const RECIPE = '## Done when\nThe check passes, and every page has its own title.\n\n## Hand off only when\nNever.\n'
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-strict-'))
  const w = (path: string, body: string) => Bun.write(join(dir, path), body)
  for (const [pack, strict] of [
    ['loose', false],
    ['tight', true],
  ] as const) {
    await w(`packs/${pack}/pack.yml`, `id: ${pack}\nversion: 1\ntitle: ${pack}\nstrict: ${strict}\nitems: [titles, robots]\n`)
    const item = (id: string, why: string, check: string) =>
      `id: ${id}\nversion: 1\ntitle: ${id}\nwhy: ${why}\napplies_to: [website]\ncategory: seo\ncheck: ${check}\n`
    await w(
      `packs/${pack}/items/titles/item.yml`,
      item('titles', 'search results show it', "{ kind: http, requests: [{ path: /, expect: [{ select: 'head > title' }] }] }"),
    )
    await w(`packs/${pack}/items/titles/recipe.md`, RECIPE)
    await w(`packs/${pack}/items/robots/item.yml`, item('robots', 'crawlers read it', "{ kind: crawl, expect: [{ select: 'head > title' }] }"))
    await w(`packs/${pack}/items/robots/recipe.md`, `${RECIPE}\n## Owning layer\nThe site.\n\n## Forbidden shortcuts\n- none\n`)
    await w(`packs/${pack}/items/robots/check.test.ts`, "import { test } from 'bun:test'\ntest('junk: a title of spaces fails', () => {})\n")
  }
})
afterAll(() => rm(dir, { recursive: true, force: true }))

test('a strict pack is held to junk fixtures, a check as wide as its claim, and the new recipe sections; others are warned', async () => {
  const ws = await loadWorkspace(dir, join(dir, 'no-bundled-packs'))
  const findings = await strictProblems(ws)
  const tight = findings.filter(finding => finding.item.startsWith('tight/'))
  expect(tight.every(finding => finding.strict)).toBe(true)
  expect(tight.map(finding => `${finding.item}: ${finding.problem.split(/[:(]/)[0]}`)).toEqual([
    'tight/titles: no junk fixture',
    'tight/titles: its recipe claims every page ',
    'tight/titles: recipe.md has no "## Owning layer" or "## Forbidden shortcuts"',
  ])
  expect(findings.filter(finding => finding.item.startsWith('loose/')).map(finding => finding.strict)).toEqual([false, false, false])
})

test('a check reads the home page, a list of pages, the crawl, or a repo', () => {
  const scope = (check: unknown) => scopeOf(Check.parse(check))
  expect(scope({ kind: 'http', requests: [{ path: '/', expect: [{ status: 200 }] }] })).toBe('home')
  expect(scope({ kind: 'http', requests: [{ path: '/robots.txt', expect: [{ status: 200 }] }] })).toBe('pages')
  expect(scope({ kind: 'browser', sample: 3 })).toBe('crawl')
  expect(scope({ kind: 'crawl', expect: [{ status: 200 }] })).toBe('crawl')
  expect(scope({ kind: 'repo', expect: [{ file: 'a' }] })).toBe('repo')
})
