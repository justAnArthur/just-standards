// What the v5 landing quotes from the built-in catalog, so its counts, packs and standard titles are the real ones.
import type { LoadedPack } from '@justanarthur/modo-ui-standards'
import { builtinPacks } from '../../src/catalog/index.ts'

// The catalog carries more of item.yml than the kit's LoadedItem types (as app/b/[business]/panes.tsx reads it too).
type Item = LoadedPack['entries'][number] & {
  severity: 'must' | 'should' | 'nice'
  sources?: { title: string; url: string }[]
  fix?: 'auto' | 'propose'
}
const entries = (packs: LoadedPack[]): Item[] => packs.flatMap(pack => pack.entries as Item[])

function pack(id: string, packs: LoadedPack[]): LoadedPack {
  const found = packs.find(candidate => candidate.id === id)
  if (!found) throw new Error(`The landing names a pack the catalog lacks: ${id}`)
  return found
}

/** The counts the page quotes. */
export function counts(packs: LoadedPack[] = builtinPacks()) {
  const items = entries(packs)
  return {
    packs: packs.length,
    items: items.length,
    must: items.filter(item => item.severity === 'must').length,
    propose: items.filter(item => item.fix === 'propose').length,
    sources: items.reduce((sum, item) => sum + (item.sources?.length ?? 0), 0),
  }
}

/** Curly apostrophes for titles written with straight ones in item.yml. */
const typeset = (text: string) => text.replace(/(\w)'(\w)/g, '$1’$2').replace(/s'(\s|$)/g, 's’$1')

/** One standard by key: its title and its pack's title. Throws on a key the catalog lacks. */
export function standard(key: string, packs: LoadedPack[] = builtinPacks()) {
  const owner = pack(key.split('/')[0]!, packs)
  const item = (owner.entries as Item[]).find(candidate => candidate.key === key)
  if (!item) throw new Error(`The landing names a standard the catalog lacks: ${key}`)
  return { key, title: typeset(item.title), pack: owner.title, source: item.sources?.[0]?.title }
}

/** A set of packs as an audience page counts them. */
export function packsCount(ids: string[], packs: LoadedPack[] = builtinPacks()) {
  const items = entries(ids.map(id => pack(id, packs)))
  return { packs: ids.length, items: items.length, must: items.filter(item => item.severity === 'must').length }
}

/** Every pack as a line of the contents: title, count and its standards' titles; the given ones first. */
export function contents(first: string[] = [], packs: LoadedPack[] = builtinPacks()) {
  const ordered = [...first.map(id => pack(id, packs)), ...packs.filter(candidate => !first.includes(candidate.id))]
  return ordered.map(entry => ({
    id: entry.id,
    title: entry.title,
    count: entry.entries.length,
    titles: entry.entries.map(item => typeset(item.title)),
    first: first.includes(entry.id),
  }))
}
