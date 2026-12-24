import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { prepareSource, readSources } from './pack-sources.ts'
import { type Asset, Business, Item, Pack, Worker } from './schema.ts'

/** The packs this repo ships: generic standards any site or repo should meet. Other packs come from pack sources. */
export const BUNDLED_PACKS = join(import.meta.dir, '../../../packs')

export interface LoadedItem extends Item {
  pack: string
  /** `pack/item` */
  key: string
  /** the pack version that added it */
  since: number
  dir: string
}

export interface LoadedPack extends Pack {
  dir: string
  /** where it came from: `built-in`, a pack source's id, or `workspace` */
  source: string
  entries: LoadedItem[]
}

export interface Workspace {
  dir: string
  businesses: Business[]
  workers: Worker[]
  packs: Map<string, LoadedPack>
  /** An item's old keys (`website/og-image`) → its key now (`sharing/og-image`). */
  aliases: Map<string, string>
  /**
   * A pack id → the keys of items that moved out of it (`website` → `seo/robots`, …; `repo` → `code-quality/gitignore`):
   * a business adopting it keeps those items until it adopts their new packs.
   */
  packAliases: Map<string, string[]>
  /** Aliases a loaded item's key overrides, for `validate` to report. */
  shadowed?: string[]
}

/** The key an item has now, for a key it had before it moved or merged; any other key as it is. */
export const resolveKey = (ws: Pick<Workspace, 'aliases'>, key: string) => ws.aliases.get(key) ?? key

/**
 * Old keys of every loaded item. An alias may not be a key some item has now, nor point at two items: either would
 * make a saved result or waiver ambiguous. `supplied` is what the built-in packs and the pack sources gave, before a
 * workspace's own packs replaced any: a source's aliases are judged against it, whatever the workspace replaced.
 */
export function aliasesOf(packs: Map<string, LoadedPack>, supplied = packs) {
  const entriesOf = (of: Map<string, LoadedPack>) => [...of.values()].flatMap(pack => pack.entries.map(item => ({ item, origin: pack.source })))
  const all = entriesOf(packs)
  const keys = new Set(all.map(({ item }) => item.key))
  const origins = new Map([...supplied.values()].map(pack => [pack.id, pack.source]))
  const aliasOrigins = new Map<string, Set<string>>()
  for (const { item, origin } of entriesOf(supplied))
    for (const alias of item.aliases) aliasOrigins.set(alias, (aliasOrigins.get(alias) ?? new Set()).add(origin))
  const aliases = new Map<string, string>()
  const packAliases = new Map<string, string[]>()
  const shadowed: string[] = []
  for (const { item, origin } of all) {
    // nor may its item's own key be an old key another origin's item lists: that one's saved results would be this one's
    const owners = [...(aliasOrigins.get(item.key) ?? [])].filter(of => of !== origin)
    if (origin !== 'built-in' && origin !== 'workspace' && owners.length)
      throw new ConfigError(`${item.dir}/item.yml: ${item.key} is an old key of an item of ${owners.join(', ')}: give the item another id`)
    for (const key of item.merged) if (!item.aliases.includes(key)) throw new ConfigError(`${item.dir}/item.yml: merged ${key} is not one of its aliases`)
    for (const alias of item.aliases) {
      // A pack source's item may alias only keys of its own: a key in a pack the engine or another source supplies, or an
      // old key another origin's item already lists, would make that one's waivers and saved results its own. A source
      // may rename or retire its own packs: an alias into a pack nobody supplies (a retired built-in id, `website`, too,
      // whose followers then get the item as well).
      if (origin !== 'built-in' && origin !== 'workspace') {
        const another = (of: string | undefined) => (of !== undefined && of !== origin ? of : undefined)
        const owner = another(origins.get(alias.split('/')[0] as string)) ?? [...(aliasOrigins.get(alias) ?? [])].find(another)
        if (owner)
          throw new ConfigError(
            `${item.dir}/item.yml: alias ${alias} belongs to ${owner}, not to the pack source ${origin}: name only keys of ${origin}'s own packs, or drop it`,
          )
      }
      // A loaded item with that key wins (a workspace pack that kept the old id): the alias is ignored, and validate says so.
      if (keys.has(alias)) {
        shadowed.push(`${item.key}: alias ${alias} is the key of a loaded item, so it is ignored`)
        continue
      }
      const other = aliases.get(alias)
      if (other && other !== item.key) throw new ConfigError(`${item.dir}/item.yml: alias ${alias} is also an alias of ${other}`)
      aliases.set(alias, item.key)
      const pack = alias.split('/')[0] as string
      if (pack !== item.pack) packAliases.set(pack, [...new Set([...(packAliases.get(pack) ?? []), item.key])])
    }
  }
  return { aliases, packAliases, shadowed }
}

export class ConfigError extends Error {}

export const expandHome = (path: string) => (path.startsWith('~/') || path === '~' ? join(homedir(), path.slice(1)) : path)

/** The data as the schema reads it, or a ConfigError that lists every issue under `where`. */
export function parseWith<S extends z.ZodType>(schema: S, data: unknown, where: string): z.infer<S> {
  const parsed = schema.safeParse(data)
  if (parsed.success) return parsed.data
  const issues = parsed.error.issues.map(issue => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`)
  throw new ConfigError(`${where}:\n${issues.join('\n')}`)
}

async function readYaml<S extends z.ZodType>(file: string, schema: S): Promise<z.infer<S>> {
  const text = await Bun.file(file).text()
  let data: unknown
  try {
    data = Bun.YAML.parse(text)
  } catch (error) {
    throw new ConfigError(`${file}: ${(error as Error).message}`)
  }
  return parseWith(schema, data, file)
}

async function subdirs(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
}

async function loadPack(dir: string, source: string): Promise<LoadedPack> {
  const pack = await readYaml(join(dir, 'pack.yml'), Pack)
  // packs are keyed by id: a folder may claim no other pack's, and checkDistinct can compare folders
  if (pack.id !== basename(dir)) throw new ConfigError(`${dir}/pack.yml: id is ${pack.id}, in a folder named ${basename(dir)}: name the folder after the id`)
  const entries = await Promise.all(
    pack.items.map(async ref => {
      const { id, since } = typeof ref === 'string' ? { id: ref, since: 1 } : ref
      const itemDir = join(dir, 'items', id)
      const item = await readYaml(join(itemDir, 'item.yml'), Item)
      if (item.id !== id) throw new ConfigError(`${itemDir}/item.yml: id is ${item.id}, pack.yml lists ${id}`)
      return { ...item, pack: pack.id, key: `${pack.id}/${id}`, since, dir: itemDir }
    }),
  )
  return { ...pack, dir, source, entries }
}

export interface PackRoot {
  dir: string
  source: string
}

const rootOf = (root: string | PackRoot): PackRoot => (typeof root === 'string' ? { dir: root, source: 'built-in' } : root)

/** Later directories override earlier ones pack by pack, so a workspace can replace a bundled pack. */
export async function loadPacks(roots: (string | PackRoot)[]) {
  const packs = new Map<string, LoadedPack>()
  for (const { dir, source } of roots.map(rootOf)) {
    for (const name of await subdirs(dir)) {
      if (!(await Bun.file(join(dir, name, 'pack.yml')).exists())) continue
      const pack = await loadPack(join(dir, name), source)
      packs.set(pack.id, pack)
    }
  }
  return packs
}

/** The built-in packs and the pack sources never share a pack id: a source can't silently replace someone else's pack. */
export async function checkDistinct(roots: PackRoot[]) {
  const seen = new Map<string, string>()
  for (const { dir, source } of roots) {
    for (const name of await subdirs(dir)) {
      if (!(await Bun.file(join(dir, name, 'pack.yml')).exists())) continue
      const other = seen.get(name)
      if (other) throw new ConfigError(`pack ${name} is in both ${other} and ${source}: rename one of them`)
      seen.set(name, source)
    }
  }
}

/** Every `requires` and `implies` names a loaded item, by its key now (an alias is resolved in place). */
export function checkRequires(packs: Map<string, LoadedPack>, aliases = new Map<string, string>()) {
  const keys = new Set([...packs.values()].flatMap(pack => pack.entries.map(item => item.key)))
  for (const item of [...packs.values()].flatMap(pack => pack.entries)) {
    for (const field of ['requires', 'implies'] as const) {
      item[field] = item[field].map(key => aliases.get(key) ?? key)
      const missing = item[field].find(key => !keys.has(key))
      if (missing) throw new ConfigError(`${item.dir}/item.yml: ${field} ${missing}, which no pack has`)
    }
  }
}

/** A business names only packs and a worker that exist. */
export function checkRefs(business: Business, packs: Map<string, LoadedPack>, workers: Worker[], packAliases = new Map<string, string[]>()) {
  for (const ref of business.packs) {
    const id = ref.split('@')[0] as string
    if (!packs.has(id) && !packAliases.has(id)) throw new ConfigError(`businesses/${business.id}: no pack ${id}`)
  }
  if (business.worker && !workers.some(worker => worker.id === business.worker)) {
    throw new ConfigError(`businesses/${business.id}: no worker ${business.worker} in workers.yml`)
  }
}

// An asset's settings for an item: input the check can't read from the asset itself (packs/README.md, "Settings").

const compiled = new WeakMap<object, z.ZodType>()

/** The item's settings schema as zod, refusing properties it doesn't name; undefined for an item that takes none. */
export function settingsSchema(item: Pick<Item, 'settings'>): z.ZodType | undefined {
  const declared = item.settings
  if (!declared) return undefined
  let schema = compiled.get(declared)
  if (!schema) {
    schema = z.fromJSONSchema({ ...declared, additionalProperties: false })
    compiled.set(declared, schema)
  }
  return schema
}

/** What the asset sets for the item, under its key or a key it had before it moved (not one merged into it). */
function givenFor(item: Pick<LoadedItem, 'key' | 'aliases' | 'merged'>, asset: Asset) {
  const keys = [item.key, ...item.aliases.filter(alias => !item.merged.includes(alias))]
  const given = keys.filter(key => asset.settings?.[key] !== undefined)
  if (given.length > 1) throw new ConfigError(`asset ${asset.id}: settings for ${item.key} are given twice, under ${given.join(' and ')}`)
  return given[0] === undefined ? undefined : asset.settings?.[given[0]]
}

/**
 * The item's settings on this asset, as its schema reads them (defaults filled in); `{}` read so when the asset sets
 * none. Undefined for an item that takes no settings. Throws a ConfigError when they don't hold to the schema, or when
 * the asset sets some for an item that takes none.
 */
export function settingsOf(item: LoadedItem, asset: Asset): unknown {
  if (!item.settings && !asset.settings) return undefined
  const given = givenFor(item, asset)
  const schema = settingsSchema(item)
  if (!schema) {
    if (given !== undefined) throw new ConfigError(`asset ${asset.id}: ${item.key} takes no settings`)
    return undefined
  }
  return parseWith(schema, given ?? {}, `asset ${asset.id}: settings for ${item.key}`)
}

/**
 * Every key an asset gives settings under names a loaded item (by its key, or an alias it moved from), for this kind
 * of asset, that takes settings, and the settings hold to its schema. Run when the workspace loads, so a typo stops
 * `standards validate` instead of a check.
 */
export function checkSettings(business: Business, packs: Map<string, LoadedPack>, aliases = new Map<string, string>()) {
  const items = new Map([...packs.values()].flatMap(pack => pack.entries.map(item => [item.key, item] as const)))
  for (const asset of business.assets) {
    for (const key of Object.keys(asset.settings ?? {})) {
      const where = `businesses/${business.id}: asset ${asset.id}`
      const item = items.get(aliases.get(key) ?? key)
      if (!item) throw new ConfigError(`${where}: settings for ${key}, which no pack has`)
      if (item.merged.includes(key)) throw new ConfigError(`${where}: settings for ${key}, which was merged into ${item.key}: set them there`)
      if (!item.applies_to.includes(asset.kind)) throw new ConfigError(`${where}: settings for ${item.key}, which doesn't apply to a ${asset.kind}`)
      try {
        settingsOf(item, asset)
      } catch (error) {
        throw error instanceof ConfigError ? new ConfigError(`businesses/${business.id}: ${error.message}`) : error
      }
    }
  }
}

export async function loadWorkspace(dir: string, bundled = BUNDLED_PACKS): Promise<Workspace> {
  const root = expandHome(dir)
  const businessDir = join(root, 'businesses')
  const files = (await readdir(businessDir).catch(() => [])).filter(file => /\.ya?ml$/.test(file)).sort()
  const businesses = await Promise.all(files.map(file => readYaml(join(businessDir, file), Business)))
  const workersFile = join(root, 'workers.yml')
  const workers = (await Bun.file(workersFile).exists()) ? await readYaml(workersFile, Worker.array()) : []
  const sources = await readSources(root)
  const roots: PackRoot[] = [{ dir: bundled, source: 'built-in' }]
  for (const source of sources) roots.push({ dir: await prepareSource(root, source), source: source.id })
  await checkDistinct(roots)
  // The workspace's own packs/ may still replace any pack: that's the owner's choice, made in their own folder.
  const supplied = await loadPacks(roots)
  const packs = new Map([...supplied, ...(await loadPacks([{ dir: join(root, 'packs'), source: 'workspace' }]))])

  const { aliases, packAliases, shadowed } = aliasesOf(packs, supplied)
  checkRequires(packs, aliases)
  for (const business of businesses) {
    checkRefs(business, packs, workers, packAliases)
    checkSettings(business, packs, aliases)
  }
  return { dir: root, businesses, workers, packs, aliases, packAliases, shadowed }
}
