// The table of every business the user sees: each business's grid joined into one, a group of rows per business.
// Asset ids are only unique within a business, so the joined grid names a row `<business>/<asset>`.
import { type Business, type CellStatus, coverageOf, type LoadedPack } from '@justanarthur/modo-ui-standards'
import type { Grid } from './grid.ts'
import type { Group } from './groups.ts'

/** A row's id in the joined grid. Slugs are `[a-z0-9-]`, so the first `/` splits it again. */
export const joinedAsset = (business: string, asset: string) => `${business}/${asset}`

export function splitAsset(id: string): { business: string; asset: string } | undefined {
  const at = id.indexOf('/')
  return at > 0 ? { business: id.slice(0, at), asset: id.slice(at + 1) } : undefined
}

export const isLive = (run?: { state: string }) => run?.state === 'queued' || run?.state === 'running'

/** A business's header row: where it stands overall and its last run. */
export interface BusinessRow {
  slug: string
  name: string
  account: string
  /** Passing over checked cells (waived ones aside); null with nothing checked. */
  coverage: number | null
  failing: number
  run?: Grid['run']
}

export interface Dashboard {
  /** Every business's assets as one: the grid component draws one business. */
  business: Business
  /** Every pack some business follows, each once. */
  packs: LoadedPack[]
  cells: CellStatus[]
  /** A group per business, by name. */
  groups: Group[]
  businesses: BusinessRow[]
}

const byName = (a: { name: string; slug: string }, b: { name: string; slug: string }) =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) || a.slug.localeCompare(b.slug)

/** The businesses' grids joined, by business name. */
export function dashboardOf(entries: { business: { slug: string; name: string; account: string }; grid: Grid }[]): Dashboard {
  const sorted = [...entries].sort((a, b) => byName(a.business, b.business))
  const packs = new Map<string, LoadedPack>()
  for (const { grid } of sorted) for (const pack of grid.packs) if (!packs.has(pack.id)) packs.set(pack.id, pack)
  const cells: CellStatus[] = []
  for (const { business, grid } of sorted) {
    const id = (asset: string) => joinedAsset(business.slug, asset)
    for (const cell of grid.cells)
      cells.push({
        ...cell,
        asset: id(cell.asset),
        ...(cell.waiver ? { waiver: { ...cell.waiver, ...(cell.waiver.asset ? { asset: id(cell.waiver.asset) } : {}) } } : {}),
        ...(cell.result ? { result: { ...cell.result, asset: id(cell.result.asset) } } : {}),
      })
  }
  return {
    business: {
      id: 'all',
      name: 'Every business',
      assets: sorted.flatMap(({ business, grid }) => grid.business.assets.map(asset => ({ ...asset, id: joinedAsset(business.slug, asset.id) }))),
      packs: [...packs.keys()],
      waivers: [],
    },
    packs: [...packs.values()],
    cells,
    groups: sorted.flatMap(({ business, grid }) =>
      grid.groups.map(group => ({ ...group, account: business.account, assets: group.assets.map(asset => joinedAsset(business.slug, asset)) })),
    ),
    businesses: sorted.map(({ business, grid }) => {
      const coverage = coverageOf(grid.cells)
      return {
        ...business,
        coverage: coverage.value,
        failing: grid.cells.filter(cell => cell.state === 'fail').length,
        ...(grid.run ? { run: grid.run } : {}),
      }
    }),
  }
}

/** Only the businesses shown: of one account (by slug), or with failing cells. */
export function shownOf(dashboard: Dashboard, { account, failing }: { account?: string; failing?: boolean }): Dashboard {
  const keep = new Set(dashboard.businesses.filter(row => (!account || row.account === account) && (!failing || row.failing > 0)).map(row => row.slug))
  const groups = dashboard.groups.filter(group => keep.has(group.business))
  const assets = new Set(groups.flatMap(group => group.assets))
  return {
    ...dashboard,
    business: { ...dashboard.business, assets: dashboard.business.assets.filter(asset => assets.has(asset.id)) },
    cells: dashboard.cells.filter(cell => assets.has(cell.asset)),
    groups,
    businesses: dashboard.businesses.filter(row => keep.has(row.slug)),
  }
}
