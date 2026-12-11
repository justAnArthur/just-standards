// What the landing shows, read from the built-in catalog so its counts, packs and item titles are the real ones. Only
// the grids' assets and cell states are samples, and the page says so.
import type { LoadedPack } from '@justanarthur/modo-ui-standards'
import { builtinPacks } from '../../src/catalog/index.ts'

// The catalog carries more of item.yml than the kit's LoadedItem types (as app/b/[business]/panes.tsx reads it too).
type Item = LoadedPack['entries'][number] & {
  severity: 'must' | 'should' | 'nice'
  scope?: string
  group?: string
  sources?: { title: string; url: string }[]
  fix?: 'auto' | 'propose'
}
const entries = (packs: LoadedPack[]): Item[] => packs.flatMap(pack => pack.entries as Item[])
export type Kind = 'website' | 'webapp' | 'repo'

/** A cell's state on the landing: the app's own states, minus the ones a sample needs no word for. */
export type SampleState = 'pass' | 'fail' | 'running' | 'pr-open' | 'waived' | 'na'

/** A sample grid: which packs it shows, its assets (one row each), the cell it fixes first, and an optional waiver. */
export interface Sample {
  packs: string[]
  assets: { name: string; kind: Kind }[]
  active: { asset: string; item: string }
  waived?: { asset: string; item: string }
}

/** How many of each pack's items the grid shows. */
const PER_PACK = 5

/** The general page's sample: two small businesses and two more of their assets. */
export const GENERAL_SAMPLE: Sample = {
  packs: ['security', 'seo', 'performance', 'accessibility', 'content', 'repo'],
  assets: [
    { name: 'Studio website', kind: 'website' },
    { name: 'Studio repo', kind: 'repo' },
    { name: 'Shop website', kind: 'website' },
    { name: 'Shop repo', kind: 'repo' },
    { name: 'Booking app', kind: 'webapp' },
    { name: 'Docs website', kind: 'website' },
  ],
  active: { asset: 'Shop website', item: 'security/headers' },
  waived: { asset: 'Docs website', item: 'seo/indexable' },
}

export interface GridColumn {
  key: string
  label: string
}
export interface GridGroup {
  pack: string
  title: string
  columns: GridColumn[]
}
export interface GridRow {
  name: string
  kind: Kind
  cells: { key: string; label: string; state: SampleState }[]
}

/** A stable, uneven spread of states, so the sample reads like a real grid: mostly green, some red. */
function sampleState(row: number, column: number): SampleState {
  const n = (row * 31 + column * 17 + row * column * 7) % 23
  if (n < 4) return 'fail'
  if (n === 9) return 'pr-open'
  if (n === 14 && row !== 2) return 'waived'
  return 'pass'
}

export function heroGrid(sample: Sample, packs: LoadedPack[] = builtinPacks()): { groups: GridGroup[]; rows: GridRow[] } {
  const { active, waived } = sample
  const groups = sample.packs.map(id => {
    const pack = packs.find(candidate => candidate.id === id)
    if (!pack) throw new Error(`The landing's grid names a pack the catalog lacks: ${id}`)
    // The played cell's item leads its pack's columns, so the hero always shows it.
    const lead = pack.entries.filter(item => item.key === active.item)
    const items = [...lead, ...pack.entries.filter(item => item.key !== active.item)].slice(0, PER_PACK) as Item[]
    return { pack: id, title: pack.title, items }
  })
  const items = groups.flatMap(group => group.items)
  const rows = sample.assets.map((asset, row) => ({
    name: asset.name,
    kind: asset.kind,
    cells: items.map((item, column) => ({
      key: item.key,
      label: item.label ?? item.title,
      state: !item.applies_to.includes(asset.kind)
        ? ('na' as const)
        : asset.name === active.asset && item.key === active.item
          ? ('fail' as const)
          : asset.name === waived?.asset && item.key === waived.item
            ? ('waived' as const)
            : // The played cell is the only one left in its pack on that asset, so the pack turns green with it.
              asset.name === active.asset && item.key.split('/')[0] === active.item.split('/')[0]
              ? ('pass' as const)
              : asset.name === waived?.asset && sampleState(row, column) === 'waived'
                ? ('pass' as const) // its one waiver is the recorded one
                : sampleState(row, column),
    })),
  }))
  return {
    groups: groups.map(group => ({
      pack: group.pack,
      title: group.title,
      columns: group.items.map(item => ({ key: item.key, label: item.label ?? item.title })),
    })),
    rows,
  }
}

/** The counts the page quotes: packs, items, and items by severity. */
export function counts(packs: LoadedPack[] = builtinPacks()) {
  const items = entries(packs)
  const by = (severity: string) => items.filter(item => item.severity === severity).length
  return {
    packs: packs.length,
    items: items.length,
    must: by('must'),
    should: by('should'),
    nice: by('nice'),
    propose: items.filter(item => item.fix === 'propose').length,
    sources: items.reduce((sum, item) => sum + (item.sources?.length ?? 0), 0),
  }
}

const SEVERITY_ORDER = ['must', 'should', 'nice'] as const

/** One pack in the index: its title, its items' short labels, and their severities, must first. */
export const packTiles = (packs: LoadedPack[] = builtinPacks()) =>
  packs.map(pack => {
    const items = pack.entries as Item[]
    return {
      id: pack.id,
      title: pack.title,
      count: items.length,
      labels: items.map(item => item.label ?? item.title),
      severities: SEVERITY_ORDER.flatMap(severity => items.filter(item => item.severity === severity).map(() => severity)),
    }
  })

/** One item by key, as a line of the page quotes it: its title and its pack's title. Throws on a key the catalog lacks. */
export function itemLine(key: string, packs: LoadedPack[] = builtinPacks()) {
  const pack = packs.find(candidate => candidate.id === key.split('/')[0])
  const item = pack?.entries.find(candidate => candidate.key === key)
  if (!pack || !item) throw new Error(`The landing names an item the catalog lacks: ${key}`)
  return { key, title: item.title, pack: pack.title }
}

/** A set of packs as an audience page counts them: how many items, how many must pass. */
export function packsCount(ids: string[], packs: LoadedPack[] = builtinPacks()) {
  const chosen = ids.map(id => {
    const pack = packs.find(candidate => candidate.id === id)
    if (!pack) throw new Error(`The landing names a pack the catalog lacks: ${id}`)
    return pack
  })
  const items = entries(chosen)
  return { packs: chosen.length, items: items.length, must: items.filter(item => item.severity === 'must').length }
}
