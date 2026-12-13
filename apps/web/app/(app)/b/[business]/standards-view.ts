// The catalog as the standards forms draw it: packs in groups (built-in ones by kind, then one group per pack
// source), each with its items. Plain data, built on the server and handed to the client forms.
import type { CatalogPack } from '../../../../src/businesses/index.ts'
import { KIND_TITLE, kindOf, type PackKind } from '../../../../src/catalog/index.ts'

export interface ItemView {
  key: string
  title: string
  severity: string
  /** The asset kinds it applies to. */
  appliesTo: string[]
}

export interface PackView {
  id: string
  title: string
  description?: string
  version: number
  items: ItemView[]
}

export interface PackGroup {
  id: string
  title: string
  /** A pack source's repo, for a group of its packs. */
  source?: string
  packs: PackView[]
}

const KINDS: PackKind[] = ['web', 'code', 'security', 'legal']

export function packGroups(catalog: CatalogPack[]): PackGroup[] {
  const view = ({ pack }: CatalogPack): PackView => ({
    id: pack.id,
    title: pack.title,
    ...(pack.description ? { description: pack.description } : {}),
    version: pack.version,
    items: pack.entries.map(item => ({
      key: item.key,
      title: item.title,
      severity: (item as { severity?: string }).severity ?? 'should',
      appliesTo: item.applies_to as string[],
    })),
  })
  const builtin = catalog.filter(entry => !entry.source)
  const groups: PackGroup[] = KINDS.map(kind => ({
    id: kind,
    title: KIND_TITLE[kind],
    packs: builtin.filter(entry => kindOf(entry.pack) === kind).map(view),
  }))
  const sources = new Map<string, CatalogPack[]>()
  for (const entry of catalog) if (entry.source) sources.set(entry.source.repo, [...(sources.get(entry.source.repo) ?? []), entry])
  for (const [repo, entries] of sources) groups.push({ id: `source:${repo}`, title: repo, source: repo, packs: entries.map(view) })
  return groups.filter(group => group.packs.length > 0)
}

/** The groups narrowed to what applies to one asset kind: its items, and the packs that keep any. */
export function groupsFor(groups: PackGroup[], kind: string): PackGroup[] {
  return groups
    .map(group => ({
      ...group,
      packs: group.packs.map(pack => ({ ...pack, items: pack.items.filter(item => item.appliesTo.includes(kind)) })).filter(pack => pack.items.length > 0),
    }))
    .filter(group => group.packs.length > 0)
}
