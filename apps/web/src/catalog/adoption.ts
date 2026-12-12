// Standards per asset. The business picks its default packs; each asset inherits them and may switch a pack, or a
// single item of a pack it follows, on or off. The engine adopts packs per business and skips cells by waiver, so a
// run's business gets every pack some asset follows, and a waiver for each item an asset has off.
import type { LoadedItem, LoadedPack } from '@justanarthur/modo-ui-standards'

/** An asset as the adoption sees it: its engine id and kind. */
export interface AdoptingAsset {
  id: string
  slug: string
  kind: string
}

/** One asset's switch: a pack id or a `pack/item` key, on or off. */
export interface Override {
  assetId: string
  key: string
  on: boolean
}

/** Where a pack's or an item's state for an asset comes from. */
export type Origin = 'inherited' | 'on here' | 'off here'

export interface ItemState {
  item: LoadedItem
  on: boolean
  origin: Origin
}

export interface PackState {
  pack: LoadedPack
  on: boolean
  origin: Origin
  /** The pack's items that apply to the asset's kind. */
  items: ItemState[]
}

/** The reason on the waivers this file writes; the grid tells them from the engine's own by it. */
export const OFF_HERE = 'Switched off for this asset'

const applies = (item: LoadedItem, kind: string) => (item.applies_to as string[]).includes(kind)

/** The asset's packs that have an item for its kind, each on or off and why, with its items. */
export function standardsOf(asset: AdoptingAsset, catalog: LoadedPack[], defaults: string[], overrides: Override[]): PackState[] {
  const mine = new Map(overrides.filter(row => row.assetId === asset.id).map(row => [row.key, row.on]))
  const fromDefault = new Set(defaults)
  return catalog
    .filter(pack => pack.entries.some(item => applies(item, asset.kind)))
    .map(pack => {
      const switched = mine.get(pack.id)
      const on = switched ?? fromDefault.has(pack.id)
      const origin: Origin = switched === undefined || switched === fromDefault.has(pack.id) ? 'inherited' : switched ? 'on here' : 'off here'
      const items = pack.entries
        .filter(item => applies(item, asset.kind))
        .map(item => {
          const own = mine.get(item.key)
          return {
            item,
            on: on && (own ?? true),
            origin: (own === undefined || own === true ? 'inherited' : 'off here') as Origin,
          }
        })
      return { pack, on, origin, items }
    })
}

/** The packs a business follows: its account's, with the ones it switched on added and the ones it switched off taken out. */
export function businessPacks(accountPacks: string[], switches: { pack: string; on: boolean }[]): string[] {
  const packs = new Set(accountPacks)
  for (const { pack, on } of switches)
    if (on) packs.add(pack)
    else packs.delete(pack)
  return [...packs].sort()
}

/** What the engine gets: the business's packs (every one some asset follows) and a waiver per item an asset has off. */
export function engineAdoption(assets: AdoptingAsset[], catalog: LoadedPack[], defaults: string[], overrides: Override[]) {
  const states = assets.map(asset => ({ asset, packs: standardsOf(asset, catalog, defaults, overrides) }))
  const followed = new Set(states.flatMap(({ packs }) => packs.filter(pack => pack.on).map(pack => pack.pack.id)))
  // A business with no assets yet still adopts its defaults; one whose assets follow nothing adopts nothing.
  const packs = assets.length ? catalog.map(pack => pack.id).filter(id => followed.has(id)) : defaults
  const waivers = states.flatMap(({ asset, packs: theirs }) =>
    theirs
      .filter(state => followed.has(state.pack.id))
      .flatMap(state => state.items.filter(item => !item.on).map(item => ({ item: item.item.key, asset: asset.slug, reason: OFF_HERE }))),
  )
  return { packs, waivers }
}

/** The overrides that change something: a pack switched to its default state, or an item back on, is no override. */
export function normalizeOverrides(assetId: string, wanted: { key: string; on: boolean }[], defaults: string[]): Override[] {
  const fromDefault = new Set(defaults)
  return wanted
    .filter(row => (row.key.includes('/') ? row.on === false : row.on !== fromDefault.has(row.key)))
    .map(row => ({ assetId, key: row.key, on: row.on }))
}

/** The groups packs are shown in, by what their items are about. */
export type PackKind = 'web' | 'code' | 'security' | 'legal'

export const KIND_TITLE: Record<PackKind, string> = {
  web: 'Web',
  code: 'Code',
  security: 'Security and privacy',
  legal: 'Legal',
}

const KIND_OF_CATEGORY: Record<string, PackKind> = {
  code: 'code',
  docs: 'code',
  ops: 'code',
  security: 'security',
  privacy: 'security',
  legal: 'legal',
}

/** A pack's kind: the one most of its items' categories fall in; web unless code, security or legal lead. */
export function kindOf(pack: LoadedPack): PackKind {
  const counts = new Map<PackKind, number>()
  for (const item of pack.entries) {
    const kind = KIND_OF_CATEGORY[(item as { category?: string }).category ?? ''] ?? 'web'
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'web'
}
