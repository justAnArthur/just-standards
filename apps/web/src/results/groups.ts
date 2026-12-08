// The grid's rows by business: each business a group, its repo first, then its websites. One business's grid has one
// group; the table of every business has one per business.

/** One group of grid rows: a business. */
export interface Group {
  /** The business's slug. */
  business: string
  /** What the group is called: the business's name. */
  name: string
  /** The account the business is under, when the grid spans accounts. */
  account?: string
  /** The rows' asset ids, as the grid names them: the repo first, then its websites, each by name. */
  assets: string[]
}

/** What grouping needs of an asset row. */
export interface GroupAsset {
  slug: string
  kind: 'repo' | 'website'
  name: string
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true })

/** A business as a group of rows: its repo (or repos) by name, then its websites by name. `idOf` names a row in the grid. */
export function groupOf(
  business: { slug: string; name: string; account?: string },
  assets: GroupAsset[],
  idOf: (asset: GroupAsset) => string = asset => asset.slug,
): Group {
  const rows = [...assets.filter(asset => asset.kind === 'repo').sort(byName), ...assets.filter(asset => asset.kind === 'website').sort(byName)]
  return {
    business: business.slug,
    name: business.name,
    ...(business.account ? { account: business.account } : {}),
    assets: rows.map(idOf),
  }
}

/** Businesses as groups, by name (then slug: two businesses may share a name). */
export const groupsOf = (
  businesses: { business: { slug: string; name: string; account?: string }; assets: GroupAsset[]; idOf?: (asset: GroupAsset) => string }[],
) =>
  [...businesses]
    .sort((a, b) => byName(a.business, b.business) || a.business.slug.localeCompare(b.business.slug))
    .map(({ business, assets, idOf }) => groupOf(business, assets, idOf))
