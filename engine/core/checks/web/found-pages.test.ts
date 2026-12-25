import { expect, test } from 'bun:test'
import { assemble, type Finding } from '../../report/index.ts'
import { pagesFound } from './found-pages.ts'

const on = (n: number) => ({ page: { url: `https://acme.example/${n}#part` } })

test('each page once, in the order the evidence names them; twenty at most, and then how many there are', () => {
  expect(pagesFound([on(2), on(1), on(2)])).toEqual({ pages: ['https://acme.example/2', 'https://acme.example/1'] })
  expect(pagesFound(Array.from({ length: 21 }, (_, n) => on(n)))).toMatchObject({ pages: { length: 20 }, pages_total: 21 })
  expect(pagesFound([])).toEqual({})
})

test('the pages of all findings keep to their limit: the later ones say how many they have', () => {
  const pages = Array.from({ length: 20 }, (_, n) => `https://acme.example/${n}/${'p'.repeat(470)}`)
  const finding = (n: number): Finding => ({
    item: `seo/${n}`,
    title: '',
    area: 'found',
    severity: 'must',
    state: 'not_met',
    evidence: '',
    pages,
    ...(n === 5 ? { pages_total: 40 } : {}),
    basis: { type: 'practice', why: '' } as unknown as Finding['basis'],
    checked_at: '2026-12-25T12:00:00Z',
  })
  const jurisdiction = { applied: ['eu'], confidence: 'unclear' as const, detected_from: [], note: '' }
  const { findings } = assemble({
    url: 'https://acme.example/',
    checked_at: '2026-12-25T12:00:00Z',
    jurisdiction,
    findings: [1, 2, 3, 4, 5].map(finding),
    not_applicable: [],
  })
  expect(findings.map(one => [one.pages?.length, one.pages_total])).toEqual([
    [20, undefined],
    [20, undefined],
    [20, undefined],
    [undefined, 20],
    [undefined, 40],
  ])
})
