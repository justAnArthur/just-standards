import { expect, test } from 'bun:test'
import type { LoadedItem, LoadedPack } from '@justanarthur/modo-ui-standards'
import { engineAdoption, kindOf, normalizeOverrides, OFF_HERE, standardsOf } from './adoption.ts'

const item = (pack: string, id: string, applies_to: string[], category = 'seo'): LoadedItem =>
  ({ id, pack, key: `${pack}/${id}`, title: id, version: 1, since: 1, applies_to, category, severity: 'should' }) as unknown as LoadedItem
const pack = (id: string, entries: LoadedItem[]): LoadedPack => ({ id, title: id, version: 1, items: [], changelog: [], entries })

const catalog = [
  pack('seo', [item('seo', 'title', ['website']), item('seo', 'canonical', ['website'])]),
  pack('repo', [item('repo', 'license', ['repo'], 'code'), item('repo', 'readme', ['repo'], 'docs')]),
  pack('rental', [item('rental', 'prices', ['website'], 'legal')]),
]
const site = { id: 'a1', slug: 'uteg-site', kind: 'website' }
const code = { id: 'a2', slug: 'uteg-www', kind: 'repo' }

test('an asset inherits the business packs that have items for its kind', () => {
  const states = standardsOf(site, catalog, ['seo', 'repo'], [])
  expect(states.map(s => [s.pack.id, s.on, s.origin])).toEqual([
    ['seo', true, 'inherited'],
    ['rental', false, 'inherited'],
  ])
  expect(states[0]!.items.every(i => i.on && i.origin === 'inherited')).toBe(true)
})

test('a pack or an item switched for one asset says so, and an item of a pack off is off', () => {
  const states = standardsOf(
    site,
    catalog,
    ['seo'],
    [
      { assetId: 'a1', key: 'rental', on: true },
      { assetId: 'a1', key: 'seo/canonical', on: false },
      { assetId: 'other', key: 'seo', on: false },
    ],
  )
  expect(states.map(s => [s.pack.id, s.on, s.origin])).toEqual([
    ['seo', true, 'inherited'],
    ['rental', true, 'on here'],
  ])
  expect(states[0]!.items.map(i => [i.item.key, i.on, i.origin])).toEqual([
    ['seo/title', true, 'inherited'],
    ['seo/canonical', false, 'off here'],
  ])
  const off = standardsOf(site, catalog, ['seo'], [{ assetId: 'a1', key: 'seo', on: false }])
  expect(off[0]).toMatchObject({ on: false, origin: 'off here' })
  expect(off[0]!.items.every(i => !i.on)).toBe(true)
})

test('the engine gets every pack some asset follows, and a waiver for each item an asset has off', () => {
  const { packs, waivers } = engineAdoption(
    [site, code],
    catalog,
    ['seo', 'repo'],
    [
      { assetId: 'a1', key: 'seo/canonical', on: false },
      { assetId: 'a2', key: 'repo', on: false },
    ],
  )
  expect(packs).toEqual(['seo'])
  expect(waivers).toEqual([{ item: 'seo/canonical', asset: 'uteg-site', reason: OFF_HERE }])
})

test('a pack one asset turns on is the business’s, waived off for the assets that don’t follow it', () => {
  const other = { id: 'a3', slug: 'shop-site', kind: 'website' }
  const { packs, waivers } = engineAdoption([site, other], catalog, ['seo'], [{ assetId: 'a1', key: 'rental', on: true }])
  expect(packs).toEqual(['seo', 'rental'])
  expect(waivers).toEqual([{ item: 'rental/prices', asset: 'shop-site', reason: OFF_HERE }])
})

test('only real changes are kept as overrides', () => {
  expect(
    normalizeOverrides(
      'a1',
      [
        { key: 'seo', on: true },
        { key: 'rental', on: true },
        { key: 'seo/title', on: true },
        { key: 'seo/canonical', on: false },
      ],
      ['seo'],
    ),
  ).toEqual([
    { assetId: 'a1', key: 'rental', on: true },
    { assetId: 'a1', key: 'seo/canonical', on: false },
  ])
})

test('packs group by what most of their items are about', () => {
  expect(catalog.map(kindOf)).toEqual(['web', 'code', 'legal'])
})

test('assets that follow nothing adopt nothing; only a business without assets falls back to its defaults', () => {
  expect(engineAdoption([site], catalog, ['seo'], [{ assetId: 'a1', key: 'seo', on: false }])).toEqual({ packs: [], waivers: [] })
  expect(engineAdoption([], catalog, ['seo'], [])).toEqual({ packs: ['seo'], waivers: [] })
})
