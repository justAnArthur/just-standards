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
/** The waiver the Teams sample records, shown waived in both grids. */
export const WAIVED = { asset: 'Docs website', item: 'seo/indexable' }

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
          : asset.name === WAIVED.asset && item.key === WAIVED.item
            ? ('waived' as const)
            : // The played cell is the only one left in its pack on that asset, so the pack turns green with it.
              asset.name === ACTIVE.asset && item.key.split('/')[0] === ACTIVE.item.split('/')[0]
              ? ('pass' as const)
              : asset.name === WAIVED.asset && sampleState(row, column) === 'waived'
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

/** The hero grid's sample assets, grouped by business: every checked cell's state, and how many pass. */
export function sampleBusinesses() {
  const { groups, rows } = heroGrid()
  const names = [...new Set(rows.map(row => row.name.split(' ')[0]!))]
  return names.map(name => {
    const own = rows.filter(row => row.name.startsWith(`${name} `))
    const counted = own.flatMap(row => row.cells.map(cell => cell.state)).filter(state => state !== 'na' && state !== 'waived')
    return {
      name,
      passing: counted.filter(state => state === 'pass').length,
      failing: counted.filter(state => state === 'fail').length,
      counted: counted.length,
      // each asset folded to one cell per pack, as the phone's grid shows it
      assets: own.map(row => ({
        name: row.name,
        kind: row.kind,
        packs: groups.map(group => ({
          pack: group.pack,
          title: group.title,
          state: worstState(row.cells.filter(cell => cell.key.startsWith(`${group.pack}/`)).map(cell => cell.state)),
        })),
      })),
    }
  })
}

const WORST: SampleState[] = ['fail', 'running', 'pr-open', 'waived', 'pass', 'na']

/** The state a pack shows when its cells fold into one: the worst of them. */
export const worstState = (states: SampleState[]): SampleState => WORST.find(state => states.includes(state)) ?? 'na'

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
  // "Done when" lists what each response must carry: the header named first in each line that asks for one.
  const carries = recipeBullets(recipe, 'Done when')
    .filter(line => !line.startsWith('no '))
    .map(line => line.match(/`([A-Za-z-]+)/)?.[1])
    .filter((name): name is string => Boolean(name))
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
    carries,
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
