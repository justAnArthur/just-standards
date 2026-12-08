// A business's standards: its pack sources, the catalog they make with the built-in packs, and what each asset
// switches on or off of the business's packs.
import type { LoadedPack } from '@justanarthur/modo-ui-standards'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import {
  builtinPacks,
  builtinRecipe,
  clashes,
  defaultPacks,
  engineAdoption,
  normalizeOverrides,
  type Override,
  readSource,
  sourceRepo,
  toPacks,
} from '../catalog/index.ts'
import { type Db, schema } from '../db/index.ts'
import type { GithubApi } from '../github/index.ts'
import type { CliPack } from '../grid/index.ts'
import { businessFor, type Role } from './businesses.ts'

const { adoption, asset, assetStandard, installationRepo, packSource } = schema

export type PackSourceRow = typeof packSource.$inferSelect

/** Where a pack comes from: built in, or a pack source's repo. */
export interface CatalogPack {
  pack: LoadedPack
  source?: Pick<PackSourceRow, 'id' | 'repo' | 'sha' | 'trusted' | 'private'>
}

/** The packs a business adopted; every built-in one until it picks. */
export async function packsOf(db: Db, businessId: string): Promise<string[]> {
  const rows = await db.select({ pack: adoption.pack }).from(adoption).where(eq(adoption.businessId, businessId))
  return rows.length ? rows.map(row => row.pack).sort() : defaultPacks()
}

/** Whether the business has picked its packs yet, rather than following the defaults. */
export async function packsPicked(db: Db, businessId: string): Promise<boolean> {
  const [row] = await db.select({ pack: adoption.pack }).from(adoption).where(eq(adoption.businessId, businessId)).limit(1)
  return Boolean(row)
}

/** Adopts exactly these packs (unknown ids are ignored); at least one stays. */
export async function setPacks(db: Db, userId: string, slug: string, packs: string[]): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const known = new Set((await catalogOf(db, owned.id)).map(({ pack }) => pack.id))
  const picked = [...new Set(packs.filter(pack => known.has(pack)))]
  if (!picked.length) throw new Error('adopt at least one pack')
  await db.transaction(async tx => {
    await tx.delete(adoption).where(eq(adoption.businessId, owned.id))
    await tx.insert(adoption).values(picked.map(pack => ({ businessId: owned.id, pack })))
  })
}

/** The business's pack sources, by repo. */
export const sourcesOf = (db: Db, businessId: string) => db.select().from(packSource).where(eq(packSource.businessId, businessId)).orderBy(asc(packSource.repo))

/** Every pack the business can adopt: the built-in ones, then each source's. */
export async function catalogOf(db: Db, businessId: string): Promise<CatalogPack[]> {
  const sources = await sourcesOf(db, businessId)
  return [
    ...builtinPacks().map(pack => ({ pack })),
    ...sources.flatMap(source =>
      // Recipes stay in the row: the item pane reads them (recipeOf), the grid never carries them.
      toPacks((source.packs as CliPack[]).map(pack => ({ ...pack, items: pack.items.map(({ recipe: _, ...item }) => item) }))).map(pack => ({
        pack,
        source: { id: source.id, repo: source.repo, sha: source.sha, trusted: source.trusted, private: source.private },
      })),
    ),
  ]
}

/** Every asset's switches. */
export async function overridesOf(db: Db, businessId: string): Promise<Override[]> {
  return db
    .select({ assetId: assetStandard.assetId, key: assetStandard.key, on: assetStandard.on })
    .from(assetStandard)
    .innerJoin(asset, eq(asset.id, assetStandard.assetId))
    .where(eq(asset.businessId, businessId))
}

/** Replaces one asset's switches with the ones that differ from the business's packs. Unknown keys are dropped. */
export async function setAssetStandards(db: Db, userId: string, slug: string, assetId: string, wanted: { key: string; on: boolean }[]): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const [row] = await db
    .select({ id: asset.id })
    .from(asset)
    .where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id)))
  if (!row) throw new Error('no such asset in this business')
  const catalog = await catalogOf(db, owned.id)
  const known = new Set(catalog.flatMap(({ pack }) => [pack.id, ...pack.entries.map(item => item.key)]))
  const rows = normalizeOverrides(
    row.id,
    wanted.filter(entry => known.has(entry.key)),
    await packsOf(db, owned.id),
  )
  await db.transaction(async tx => {
    await tx.delete(assetStandard).where(eq(assetStandard.assetId, row.id))
    if (rows.length) await tx.insert(assetStandard).values(rows)
  })
}

/** The installation token that reads a source repo, when the business's installation grants it; else none (public). */
export type SourceToken = (installationId: number, repoId: number) => Promise<string>

async function tokenFor(db: Db, installationId: number | null, repo: string, token?: SourceToken): Promise<string | undefined> {
  if (!installationId || !token) return undefined
  // GitHub's names are case-insensitive: `Acme/Packs` is `acme/packs`.
  const granted = (
    await db
      .select({ id: installationRepo.id, fullName: installationRepo.fullName })
      .from(installationRepo)
      .where(and(eq(installationRepo.installationId, installationId), isNull(installationRepo.removedAt)))
  ).find(row => row.fullName.toLowerCase() === repo.toLowerCase())
  return granted ? token(installationId, granted.id) : undefined
}

/** A friendlier refusal for GitHub's 404 on a repo it won't show: private and not granted, or not there. */
function unreadable(repo: string, error: unknown): Error {
  const status = (error as { status?: number }).status
  if (status === 404 || status === 401 || status === 403)
    return new Error(`can't read ${repo}: if it is private, give the GitHub App access to it on GitHub, then add it again`)
  return error instanceof Error ? error : new Error(String(error))
}

/** Reads a source and checks its packs against the business's others; the row to store. */
async function readChecked(
  db: Db,
  owned: { id: string; installationId: number | null },
  input: string,
  api: GithubApi,
  token: SourceToken | undefined,
  except?: string,
) {
  const { repo, ref } = sourceRepo(input)
  const read = await readSource(api, repo, ref, await tokenFor(db, owned.installationId, repo, token)).catch(error => {
    throw unreadable(repo, error)
  })
  const others = (await catalogOf(db, owned.id)).filter(({ source }) => !source || source.id !== except)
  const clash = clashes(
    read,
    others.map(({ pack, source }) => ({ id: pack.id, from: source ? source.repo : 'the built-in packs' })),
  )
  if (clash.length) throw new Error(`${read.repo} can't be added: pack ${clash.join('; pack ')}`)
  return { read, ref: ref ?? null }
}

/** Adds a pack source by its GitHub repo, read and pinned now; untrusted until marked trusted. */
export async function addPackSource(db: Db, api: GithubApi, userId: string, slug: string, input: string, token?: SourceToken): Promise<PackSourceRow> {
  const owned = await businessFor(db, userId, slug)
  const { repo } = sourceRepo(input)
  const known = (await sourcesOf(db, owned.id)).find(source => source.repo.toLowerCase() === repo.toLowerCase())
  if (known) throw new Error(`${known.repo} is already a pack source here`)
  const { read, ref } = await readChecked(db, owned, input, api, token)
  const [row] = await db
    .insert(packSource)
    .values({
      id: crypto.randomUUID(),
      businessId: owned.id,
      repo: read.repo,
      ref,
      sha: read.sha,
      private: read.private,
      packs: read.packs,
      readAt: new Date(),
    })
    .returning()
  return row!
}

/** Reads a source again at its ref and pins the new commit. */
export async function refreshPackSource(db: Db, api: GithubApi, userId: string, slug: string, sourceId: string, token?: SourceToken): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const source = await ownSource(db, owned.id, sourceId)
  const { read } = await readChecked(db, owned, source.ref ? `${source.repo}/tree/${source.ref}` : source.repo, api, token, source.id)
  // New code under a trusted source isn't trusted yet: an owner looks again.
  const moved = read.sha !== source.sha
  await db
    .update(packSource)
    .set({ sha: read.sha, private: read.private, packs: read.packs, readAt: new Date(), ...(moved ? { trusted: false } : {}) })
    .where(eq(packSource.id, source.id))
}

/**
 * Whether the user may trust (or untrust) a source of `repo`: an owner of the business, or a member who is an admin of
 * the source's repo on GitHub, asked with their user token. No token, no admin.
 */
export async function mayTrust(api: GithubApi, role: Role, repo: string, userToken: () => Promise<string | undefined>): Promise<boolean> {
  if (role === 'owner') return true
  const token = await userToken()
  return token ? api.repoAdmin(token, repo) : false
}

/** The sources the user may trust, for the page: a GitHub hiccup leaves a switch off, the server still decides. */
export async function trustableSources(
  api: GithubApi,
  role: Role,
  sources: { id: string; repo: string }[],
  userToken: () => Promise<string | undefined>,
): Promise<Set<string>> {
  if (role === 'owner') return new Set(sources.map(source => source.id))
  const token = sources.length ? await userToken() : undefined
  if (!token) return new Set()
  const admin = await Promise.all(sources.map(source => api.repoAdmin(token, source.repo).catch(() => false)))
  return new Set(sources.filter((_, i) => admin[i]).map(source => source.id))
}

/** Trusting a source hands its check code the run's repo token: only an owner, or an admin of the source's repo, may. */
export async function setSourceTrusted(
  db: Db,
  api: GithubApi,
  userId: string,
  slug: string,
  sourceId: string,
  trusted: boolean,
  userToken: () => Promise<string | undefined> = async () => undefined,
): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const source = await ownSource(db, owned.id, sourceId)
  if (!(await mayTrust(api, owned.role, source.repo, userToken))) throw new Error(`only an owner of the business, or an admin of ${source.repo}, can trust it`)
  await db.update(packSource).set({ trusted }).where(eq(packSource.id, source.id))
}

/** Removes a source, with the business's adoption of its packs and every asset's switches of them. */
export async function removePackSource(db: Db, userId: string, slug: string, sourceId: string): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const source = await ownSource(db, owned.id, sourceId)
  const packs = (source.packs as CliPack[]).map(pack => pack.id)
  const assets = (await db.select({ id: asset.id }).from(asset).where(eq(asset.businessId, owned.id))).map(row => row.id)
  // No adopted packs reads as "every built-in one": a business that follows only this source's packs picks others first.
  const adopted = (await db.select({ pack: adoption.pack }).from(adoption).where(eq(adoption.businessId, owned.id))).map(row => row.pack)
  if (adopted.length && adopted.every(pack => packs.includes(pack)))
    throw new Error(`the business follows only ${source.repo}'s packs: pick another pack first`)
  await db.transaction(async tx => {
    if (packs.length) await tx.delete(adoption).where(and(eq(adoption.businessId, owned.id), inArray(adoption.pack, packs)))
    const switches = assets.length ? await tx.select().from(assetStandard).where(inArray(assetStandard.assetId, assets)) : []
    for (const row of switches.filter(row => packs.includes(row.key.split('/')[0]!)))
      await tx.delete(assetStandard).where(and(eq(assetStandard.assetId, row.assetId), eq(assetStandard.key, row.key)))
    await tx.delete(packSource).where(eq(packSource.id, source.id))
  })
}

async function ownSource(db: Db, businessId: string, sourceId: string): Promise<PackSourceRow> {
  const [source] = await db
    .select()
    .from(packSource)
    .where(and(eq(packSource.id, sourceId), eq(packSource.businessId, businessId)))
  if (!source) throw new Error('no such pack source in this business')
  return source
}

/** Everything about a business's standards at once: its catalog, defaults, switches, and what the engine gets. */
export async function adoptionOf(db: Db, businessId: string) {
  const { activeWaivers, waiversOf } = await import('./waivers.ts')
  const [catalog, defaults, overrides, assets, waivers] = await Promise.all([
    catalogOf(db, businessId),
    packsOf(db, businessId),
    overridesOf(db, businessId),
    db.select({ id: asset.id, slug: asset.slug, kind: asset.kind }).from(asset).where(eq(asset.businessId, businessId)),
    waiversOf(db, businessId),
  ])
  const packs = catalog.map(entry => entry.pack)
  const adopted = engineAdoption(assets, packs, defaults, overrides)
  // The waivers people set come first: a cell both waived and switched off shows the person's reason.
  const engine = { packs: adopted.packs, waivers: [...activeWaivers(waivers), ...adopted.waivers] }
  const followed = new Set(engine.packs)
  return { catalog, defaults, overrides, waivers, engine, grid: { packs: packs.filter(pack => followed.has(pack.id)), waivers: engine.waivers } }
}

/** An item's recipe: built in, or from the pack source that has it. */
export async function recipeOf(db: Db, businessId: string, key: string): Promise<string | undefined> {
  const builtin = builtinRecipe(key)
  if (builtin) return builtin
  for (const source of await sourcesOf(db, businessId))
    for (const pack of source.packs as CliPack[])
      for (const item of pack.items)
        // A third party's images would load from their server when the pane opens: their alt text stays instead.
        if (item.key === key) return item.recipe?.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  return undefined
}
