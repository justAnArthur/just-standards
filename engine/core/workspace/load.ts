import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { z } from 'zod'
import { prepareSource, readSources } from './pack-sources.ts'
import { Business, Item, Pack, Worker } from './schema.ts'

/** The packs this repo ships: generic standards any site or repo should meet. Other packs come from pack sources. */
export const BUNDLED_PACKS = join(import.meta.dirname, '../../../packs')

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
 * make a saved result or waiver ambiguous.
 */
export function aliasesOf(packs: Map<string, LoadedPack>) {
  const keys = new Set([...packs.values()].flatMap(pack => pack.entries.map(item => item.key)))
  const aliases = new Map<string, string>()
  const packAliases = new Map<string, string[]>()
  const shadowed: string[] = []
  for (const item of [...packs.values()].flatMap(pack => pack.entries)) {
    for (const key of item.merged) if (!item.aliases.includes(key)) throw new ConfigError(`${item.dir}/item.yml: merged ${key} is not one of its aliases`)
    for (const alias of item.aliases) {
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
  const packs = await loadPacks([...roots, { dir: join(root, 'packs'), source: 'workspace' }])

  const { aliases, packAliases, shadowed } = aliasesOf(packs)
  checkRequires(packs, aliases)
  for (const business of businesses) checkRefs(business, packs, workers, packAliases)
  return { dir: root, businesses, workers, packs, aliases, packAliases, shadowed }
}
