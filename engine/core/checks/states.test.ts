// The result states and how they count: `manual` (non-blocking, O13), "X of Y met" (R11), a pass under an alias at the
// same check version (O3).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type CellState, type Count, countOf, statusOf, tally } from './cells.ts'
import { droppedWaivers } from '../catalog/index.ts'
import { ConfigError, loadWorkspace, type Workspace } from '../workspace/index.ts'

describe('X of Y', () => {
  test.each<[CellState, Count]>([
    ['pass', 'met'],
    ['pass-unreviewed', 'met'],
    ['fail', 'not-met'],
    ['rejected', 'not-met'],
    ['proposal', 'not-met'],
    ['manual', 'neither'],
    ['error', 'neither'],
    ['na', 'neither'],
    ['waived', 'neither'],
    ['pass-older', 'neither'],
    ['stale', 'neither'],
    ['unchecked', 'neither'],
  ])('%s counts as %s', (state, count) => {
    expect(countOf(state)).toBe(count)
  })

  test('tallies met of met-or-not-met, with the rest said apart', () => {
    const states: CellState[] = ['pass', 'pass-unreviewed', 'fail', 'rejected', 'manual', 'manual', 'error', 'na', 'pass-older', 'stale', 'unchecked', 'waived']
    expect(tally(states)).toEqual({ met: 2, of: 4, manual: 2, error: 1, unchecked: 3 })
  })
})

const item = (id: string, extra = '', version = 2) => `id: ${id}
version: ${version}
title: Item ${id}
why: For the states.
applies_to: [website]
tags: [seo]
${extra}check: { kind: http, requests: [{ path: /, expect: [{ status: 200 }] }] }
`

const result = (key: string, state: string, version = 2) => [
  `site:${key}`,
  {
    business: 'acme',
    asset: 'site',
    item: key,
    item_version: version,
    state,
    evidence: `${state}: look at the hero image`,
    checked_at: '2099-01-01T00:00:00.000Z',
    ms: 1,
  },
]

describe('statusOf', () => {
  let dir = ''
  let ws: Workspace

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'standards-states-'))
    const items: Record<string, string> = {
      reviewed: '',
      dependent: 'requires: [states/reviewed]\n',
      failing: '',
      waits: 'requires: [states/failing]\n',
      moved: 'aliases: [old/moved]\n',
      'moved-up': 'aliases: [old/moved-up]\n',
      // two items merged into one: old/merged-in checked less than it does
      'waived-moved': 'aliases: [old/waived]\n',
      merged: 'aliases: [old/merged, old/merged-in]\nmerged: [old/merged-in]\n',
      'merged-pass': 'aliases: [old/narrow]\nmerged: [old/narrow]\n',
    }
    await Bun.write(
      join(dir, 'businesses/acme.yml'),
      'id: acme\nname: Acme\nassets:\n  - { id: site, kind: website, url: "https://acme.example" }\npacks: [states]\nwaivers:\n  - { item: old/merged-in, reason: we track our .env on purpose }\n  - { item: old/waived, reason: a static host }\n',
    )
    await Bun.write(join(dir, 'packs/states/pack.yml'), `id: states\nversion: 1\ntitle: States\nitems: [${Object.keys(items).join(', ')}]\n`)
    for (const [id, extra] of Object.entries(items)) await Bun.write(join(dir, `packs/states/items/${id}/item.yml`), item(id, extra))
    const results = Object.fromEntries([
      result('states/reviewed', 'manual'),
      result('states/dependent', 'fail'),
      result('states/failing', 'fail'),
      result('states/waits', 'fail'),
      // moved with an editorial change: same check version
      result('old/moved', 'pass'),
      // moved, and its check changed since
      result('old/moved-up', 'pass', 1),
      // a pass of an item merged into another, at the same version number: a narrower check passed
      result('old/narrow', 'pass'),
    ])
    await Bun.write(join(dir, '.state/results/acme.json'), JSON.stringify(results))
    ws = await loadWorkspace(dir)
  })

  afterAll(async () => {
    await rm(dir, { recursive: true })
  })

  const cell = async (key: string) => (await statusOf(ws, ws.businesses[0]!)).find(status => status.item === key)!

  test('a manual result is its own state', async () => {
    expect((await cell('states/reviewed')).state).toBe('manual')
  })

  test('a manual result blocks nothing that requires it, and the dependent says it rests on it', async () => {
    const dependent = await cell('states/dependent')
    expect(dependent.blocked_by).toBeUndefined()
    expect(dependent.rests_on_manual).toEqual(['states/reviewed'])
  })

  test('a failing required item still blocks, and no manual review is named', async () => {
    const waits = await cell('states/waits')
    expect(waits.blocked_by).toEqual(['states/failing'])
    expect(waits.rests_on_manual).toBeUndefined()
  })

  test('a pass under an alias at the same check version counts as a pass', async () => {
    expect((await cell('states/moved')).state).toBe('pass')
  })

  test('a pass under an alias at an older check version is pass-older', async () => {
    expect((await cell('states/moved-up')).state).toBe('pass-older')
  })

  test('a waiver under an old key keeps waiving a moved item', async () => {
    expect((await cell('states/waived-moved')).state).toBe('waived')
  })

  test('a waiver of an item merged into another does not waive it, and validate says it was dropped', async () => {
    expect((await cell('states/merged')).state).toBe('unchecked')
    expect(droppedWaivers(ws)).toEqual([
      'acme: the waiver of old/merged-in is dropped: it was merged into states/merged, which is checked; waive states/merged if that is meant',
    ])
  })

  test('a pass of an item merged into another never counts as its pass, even at the same check version', async () => {
    expect((await cell('states/merged-pass')).state).toBe('pass-older')
  })

  test('merged keys must be among the aliases', async () => {
    const bad = await mkdtemp(join(tmpdir(), 'standards-merged-'))
    await Bun.write(join(bad, 'packs/states/pack.yml'), 'id: states\nversion: 1\ntitle: States\nitems: [x]\n')
    await Bun.write(join(bad, 'packs/states/items/x/item.yml'), item('x', 'merged: [old/x]\n'))
    await expect(loadWorkspace(bad, join(bad, 'none'))).rejects.toThrow(ConfigError)
    await expect(loadWorkspace(bad, join(bad, 'none'))).rejects.toThrow(/merged old\/x is not one of its aliases/)
    await rm(bad, { recursive: true })
  })
})
