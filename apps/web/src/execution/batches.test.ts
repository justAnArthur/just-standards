import { describe, expect, test } from 'bun:test'
import { builtinPacks } from '../catalog/index.ts'
import { BATCH_S, batchesOf, weightOf } from './batches.ts'

// Every built-in item and its check kind, as a run looks them up.
const items = builtinPacks().flatMap(pack => pack.entries)
const kinds = new Map(items.map(item => [item.key, (item as { check?: { kind?: string } }).check?.kind]))
const applying = (kind: 'repo' | 'website') => items.filter(item => (item.applies_to as string[]).includes(kind)).map(item => item.key)
const weight = (batch: string[]) => batch.reduce((sum, item) => sum + weightOf(item, kinds.get(item)), 0)

describe('batches', () => {
  test('a repo with every code item (camasys): several batches, each within the budget, every item once', () => {
    const repo = applying('repo')
    const batches = batchesOf(repo, kinds)
    expect(batches.length).toBeGreaterThan(1)
    expect(batches.flat().sort()).toEqual([...new Set(repo)].sort())
    for (const batch of batches) expect(weight(batch)).toBeLessThanOrEqual(BATCH_S)
  })

  test('the linter, tsc and lint rules stay in one batch: they share one run in the engine', () => {
    const batches = batchesOf(
      ['code-quality/lint-rules', 'repo/readme', 'code-quality/typecheck', 'code-quality/lint', 'security-source/secrets-history'],
      kinds,
      60,
    )
    const together = batches.filter(batch => batch.some(item => item.startsWith('code-quality/l') || item === 'code-quality/typecheck'))
    expect(together).toHaveLength(1)
    expect(together[0]).toEqual(expect.arrayContaining(['code-quality/lint', 'code-quality/typecheck', 'code-quality/lint-rules']))
  })

  test('a website with every web item: split so browser, crawl and AI items fit their steps', () => {
    const site = applying('website')
    const batches = batchesOf(site, kinds)
    expect(batches.length).toBeGreaterThan(1)
    expect(batches.flat()).toHaveLength(new Set(site).size)
    for (const batch of batches) expect(weight(batch)).toBeLessThanOrEqual(BATCH_S)
  })

  test('a few light items, or a re-check of one cell, are one batch; an item heavier than the budget is a batch of its own', () => {
    expect(batchesOf(['repo/readme', 'repo/license'], kinds)).toEqual([['repo/readme', 'repo/license']])
    expect(batchesOf(['seo/robots'], kinds)).toEqual([['seo/robots']])
    expect(batchesOf(['security-source/secrets-history', 'repo/readme'], kinds, 50)).toEqual([['security-source/secrets-history'], ['repo/readme']])
    expect(batchesOf([], kinds)).toEqual([])
  })

  test('an item of a pack source (unknown here) still gets a weight', () => {
    expect(weightOf('acme/custom')).toBeGreaterThan(0)
    expect(weightOf('acme/custom', 'browser')).toBe(weightOf('accessibility/axe', 'browser'))
  })
})
