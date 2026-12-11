// What the landing shows, read from the built-in catalog so its counts, items and recipes are the real ones. Only
// the hero grid's assets and cell states are a sample, and the page says so.
import type { LoadedPack } from '@justanarthur/modo-ui-standards'
import { builtinPacks, builtinRecipe } from '../../src/catalog/index.ts'

// The catalog carries more of item.yml than the kit's LoadedItem types (as app/b/[business]/panes.tsx reads it too).
type Item = LoadedPack['entries'][number] & {
  severity: 'must' | 'should' | 'nice'
  scope?: string
  group?: string
  sources?: { title: string; url: string }[]
  fix?: 'auto' | 'propose'
}
const entries = (packs: LoadedPack[]): Item[] => packs.flatMap(pack => pack.entries as Item[])
type Kind = 'website' | 'webapp' | 'repo'

/** A cell's state on the landing: the app's own states, minus the ones a sample needs no word for. */
export type SampleState = 'pass' | 'fail' | 'running' | 'pr-open' | 'waived' | 'na'

export const SAMPLE_LABEL: Record<SampleState, string> = {
  pass: 'Pass',
  fail: 'Fail',
  running: 'Worker on it',
  'pr-open': 'PR open',
  waived: 'Waived',
  na: 'Not applicable',
}

/** The packs the hero grid shows, and how many of each pack's items. */
const GRID_PACKS = ['security', 'seo', 'performance', 'accessibility', 'content', 'repo']
const PER_PACK = 5

/** The sample assets, one row each. */
const ASSETS: { name: string; kind: Kind }[] = [
  { name: 'Studio website', kind: 'website' },
  { name: 'Studio repo', kind: 'repo' },
  { name: 'Shop website', kind: 'website' },
  { name: 'Shop repo', kind: 'repo' },
  { name: 'Booking app', kind: 'webapp' },
  { name: 'Docs website', kind: 'website' },
]

/** The cell the hero plays: a worker fixing it, ending in a pass. */
export const ACTIVE = { asset: 'Shop website', item: 'security/headers' }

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

const KIND_WORD: Record<Kind, string> = { website: 'website', webapp: 'web app', repo: 'repo' }

/** A stable, uneven spread of states, so the sample reads like a real grid: mostly green, some red. */
function sampleState(row: number, column: number): SampleState {
  const n = (row * 31 + column * 17 + row * column * 7) % 23
  if (n < 4) return 'fail'
  if (n === 9) return 'pr-open'
  if (n === 14 && row !== 2) return 'waived'
  return 'pass'
}

export function heroGrid(packs: LoadedPack[] = builtinPacks()): { groups: GridGroup[]; rows: GridRow[] } {
  const groups = GRID_PACKS.map(id => {
    const pack = packs.find(candidate => candidate.id === id)
    if (!pack) throw new Error(`The landing's grid names a pack the catalog lacks: ${id}`)
    // The played cell's item leads its pack's columns, so the hero always shows it.
    const lead = pack.entries.filter(item => item.key === ACTIVE.item)
    const items = [...lead, ...pack.entries.filter(item => item.key !== ACTIVE.item)].slice(0, PER_PACK) as Item[]
    return { pack: id, title: pack.title, items }
  })
  const items = groups.flatMap(group => group.items)
  const rows = ASSETS.map((asset, row) => ({
    name: asset.name,
    kind: asset.kind,
    cells: items.map((item, column) => ({
      key: item.key,
      label: item.label ?? item.title,
      state: !item.applies_to.includes(asset.kind)
        ? ('na' as const)
        : asset.name === ACTIVE.asset && item.key === ACTIVE.item
          ? ('fail' as const)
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

export const kindWord = (kind: Kind) => KIND_WORD[kind]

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
  }
}

/** One pack as a tile: its title, its item count and its items' short labels. */
export const packTiles = (packs: LoadedPack[] = builtinPacks()) =>
  packs.map(pack => ({ id: pack.id, title: pack.title, count: pack.entries.length, labels: pack.entries.map(item => item.label ?? item.title) }))

/** How many pages an item cites, and whose: `12 pages, from MDN and OWASP`. */
function sourcesLine(sources: { title: string }[]): string {
  const whose = [...new Set(sources.map(source => source.title.split(/[\s:]/)[0]!))]
  const list = whose.length > 1 ? `${whose.slice(0, -1).join(', ')} and ${whose.at(-1)}` : whose.join('')
  return `${sources.length} ${sources.length === 1 ? 'page' : 'pages'}, from ${list}`
}

/** A recipe's section by its `## ` heading: its bullet lines, without the bullet. */
function recipeBullets(recipe: string, heading: string): string[] {
  const section = recipe.split(/^## /m).find(part => part.startsWith(`${heading}\n`))
  if (!section) return []
  return section
    .split('\n')
    .filter(line => line.startsWith('- '))
    .map(line => line.slice(2).trim())
}

/** The item the page prints as a sheet, with the shortest of its recipe's forbidden shortcuts. */
export function sheet(key = 'security/headers', packs: LoadedPack[] = builtinPacks()) {
  const items = entries(packs)
  const item = items.find(candidate => candidate.key === key)
  const recipe = builtinRecipe(key)
  if (!item || !recipe) throw new Error(`The landing's sheet names an item without a recipe: ${key}`)
  const forbidden = recipeBullets(recipe, 'Forbidden shortcuts')
    .filter(line => line.length <= 110)
    .slice(0, 4)
  if (!forbidden.length) throw new Error(`${key}'s recipe has no short forbidden shortcuts to quote`)
  return {
    key,
    title: item.title,
    version: item.version,
    severity: item.severity,
    check: `${item.check.kind}, on ${item.scope === 'crawl' ? 'a crawl of the site' : `the ${item.scope}`}`,
    appliesTo: item.applies_to.map(kind => (kind === 'webapp' ? 'web app' : kind)).join(', '),
    group: item.group,
    sources: sourcesLine(item.sources ?? []),
    forbidden,
    index: items.indexOf(item) + 1,
    total: items.length,
  }
}

/** How many built-in items apply to each kind of asset, by severity: the Checks section draws one square per item. */
export function itemsByKind(packs: LoadedPack[] = builtinPacks()) {
  const items = entries(packs)
  return (['website', 'webapp', 'repo'] as const).map(kind => {
    const applying = items.filter(item => item.applies_to.includes(kind))
    const by = (severity: string) => applying.filter(item => item.severity === severity).length
    return { kind, word: KIND_WORD[kind], count: applying.length, must: by('must'), should: by('should'), nice: by('nice') }
  })
}
