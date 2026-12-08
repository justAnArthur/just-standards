// Standards: an account's pack sources and default packs, the catalog they make with the built-in packs, the packs
// each business switches on or off of its account's, and what each asset switches on or off of its business's.
import type { LoadedPack } from '@justanarthur/modo-ui-standards'
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm'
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
import { accountFor, businessFor, type Role } from './businesses.ts'

const { adoption, asset, assetStandard, business, businessPack, githubAccount, githubInstallation, installationRepo, membership, packSource } = schema

export type PackSourceRow = typeof packSource.$inferSelect

/** Where a pack comes from: built in, or a pack source's repo. */
export interface CatalogPack {
  pack: LoadedPack
  source?: Pick<PackSourceRow, 'id' | 'repo' | 'sha' | 'trusted' | 'private'>
}

/** The packs an account adopted, the default for each of its businesses; every built-in one until it picks. */
export async function packsOf(db: Db, accountId: string): Promise<string[]> {
  const rows = await db.select({ pack: adoption.pack }).from(adoption).where(eq(adoption.accountId, accountId))
  return rows.length ? rows.map(row => row.pack).sort() : defaultPacks()
}

/** Whether the account has picked its packs yet, rather than following the defaults. */
export async function packsPicked(db: Db, accountId: string): Promise<boolean> {
  const [row] = await db.select({ pack: adoption.pack }).from(adoption).where(eq(adoption.accountId, accountId)).limit(1)
  return Boolean(row)
}

/** Adopts exactly these packs for the account (unknown ids are ignored); at least one stays. */
export async function setPacks(db: Db, userId: string, accountSlug: string, packs: string[]): Promise<void> {
  const owned = await accountFor(db, userId, accountSlug)
  const known = new Set((await catalogOf(db, owned.id)).map(({ pack }) => pack.id))
  const picked = [...new Set(packs.filter(pack => known.has(pack)))]
  if (!picked.length) throw new Error('adopt at least one pack')
  await db.transaction(async tx => {
    await tx.delete(adoption).where(eq(adoption.accountId, owned.id))
    await tx.insert(adoption).values(picked.map(pack => ({ accountId: owned.id, pack })))
  })
}

/** The packs a business switched on or off of its account's. */
export const packSwitchesOf = (db: Db, businessId: string) =>
  db.select({ pack: businessPack.pack, on: businessPack.on }).from(businessPack).where(eq(businessPack.businessId, businessId)).orderBy(asc(businessPack.pack))

/** The packs a business follows: its account's, with the ones it switched on added and the ones it switched off taken out. */
export function businessPacks(accountPacks: string[], switches: { pack: string; on: boolean }[]): string[] {
  const packs = new Set(accountPacks)
  for (const { pack, on } of switches)
    if (on) packs.add(pack)
    else packs.delete(pack)
  return [...packs].sort()
}

/**
 * Makes these the packs the business follows (unknown ids are ignored; at least one), kept as the switches that differ
 * from its account's packs: a pack the account adopts later reaches the business unless it switched it off.
 */
export async function setBusinessPacks(db: Db, userId: string, slug: string, packs: string[]): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const known = new Set((await catalogOf(db, owned.accountId)).map(({ pack }) => pack.id))
  const picked = new Set(packs.filter(pack => known.has(pack)))
  if (!picked.size) throw new Error('follow at least one pack')
  const account = new Set(await packsOf(db, owned.accountId))
  const switches = [
    ...[...picked].filter(pack => !account.has(pack)).map(pack => ({ pack, on: true })),
    ...[...account].filter(pack => !picked.has(pack)).map(pack => ({ pack, on: false })),
  ]
  await db.transaction(async tx => {
    await tx.delete(businessPack).where(eq(businessPack.businessId, owned.id))
    if (switches.length) await tx.insert(businessPack).values(switches.map(row => ({ ...row, businessId: owned.id })))
  })
}

/** The account's pack sources, by repo. */
export const sourcesOf = (db: Db, accountId: string) => db.select().from(packSource).where(eq(packSource.accountId, accountId)).orderBy(asc(packSource.repo))

/** Every pack the account's businesses can follow: the built-in ones, then each source's. */
export async function catalogOf(db: Db, accountId: string): Promise<CatalogPack[]> {
  const sources = await sourcesOf(db, accountId)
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
  const catalog = await catalogOf(db, owned.accountId)
  const known = new Set(catalog.flatMap(({ pack }) => [pack.id, ...pack.entries.map(item => item.key)]))
  const rows = normalizeOverrides(
    row.id,
    wanted.filter(entry => known.has(entry.key)),
    businessPacks(await packsOf(db, owned.accountId), await packSwitchesOf(db, owned.id)),
  )
  await db.transaction(async tx => {
    await tx.delete(assetStandard).where(eq(assetStandard.assetId, row.id))
    if (rows.length) await tx.insert(assetStandard).values(rows)
  })
}

/** The installation token that reads a source repo, when an installation here grants it; else none (public). */
export type SourceToken = (installationId: number, repoId: number) => Promise<string>

/** The installation that reads a source repo, the repo's id in it, and the account it is, when not the source's own. */
export interface SourceReader {
  installationId: number
  repoId: number
  readerAccountId: string | null
}

/** The repo's id when the installation grants it. GitHub's names are case-insensitive: `Acme/Packs` is `acme/packs`. */
async function grantedIn(db: Db, installationId: number, repo: string): Promise<number | undefined> {
  const rows = await db
    .select({ id: installationRepo.id, fullName: installationRepo.fullName })
    .from(installationRepo)
    .where(and(eq(installationRepo.installationId, installationId), isNull(installationRepo.removedAt)))
  return rows.find(row => row.fullName.toLowerCase() === repo.toLowerCase())?.id
}

/** The live installation of another account here, by its id: none once it is uninstalled or suspended. */
async function installationOf(db: Db, accountId: string): Promise<number | undefined> {
  const [row] = await db
    .select({ id: githubInstallation.id })
    .from(githubAccount)
    .innerJoin(githubInstallation, eq(githubInstallation.id, githubAccount.installationId))
    .where(and(eq(githubAccount.id, accountId), isNull(githubInstallation.deletedAt), isNull(githubInstallation.suspendedAt)))
  return row?.id
}

/**
 * Who reads a source repo at run time: the installation of the account it was read through when added (or read again),
 * else the source's own account's. None when neither grants it now: a public repo, or one the run can't clone.
 */
export async function sourceReader(
  db: Db,
  source: Pick<PackSourceRow, 'repo' | 'readerAccountId'>,
  ownInstallationId: number | null,
): Promise<SourceReader | undefined> {
  if (source.readerAccountId) {
    const installationId = await installationOf(db, source.readerAccountId)
    const repoId = installationId && (await grantedIn(db, installationId, source.repo))
    return installationId && repoId ? { installationId, repoId, readerAccountId: source.readerAccountId } : undefined
  }
  const repoId = ownInstallationId ? await grantedIn(db, ownInstallationId, source.repo) : undefined
  return ownInstallationId && repoId ? { installationId: ownInstallationId, repoId, readerAccountId: null } : undefined
}

/**
 * Who reads a source repo for a user adding it or reading it again: the account's own installation when it grants it;
 * else the one it was read through before; else another account here whose installation grants it (the repo is that
 * account's on GitHub), when the user is an owner of that account: an installation token reads one GitHub account's
 * repos only, and its owner consents to share the repo's packs. In this account the user needs only what adding a
 * source needs (any member); trusting it stays an owner's (or the repo's admin's) call. Only that repo's token is ever
 * made, and only to read it.
 */
async function readerFor(
  db: Db,
  userId: string,
  owned: { id: string; installationId: number | null },
  repo: string,
  before?: string | null,
): Promise<SourceReader | undefined> {
  const own = await sourceReader(db, { repo, readerAccountId: null }, owned.installationId)
  if (own) return own
  if (before) {
    const kept = await sourceReader(db, { repo, readerAccountId: before }, null)
    if (kept) return kept
  }
  const others = await db
    .select({ accountId: githubAccount.id, installationId: githubInstallation.id, repoId: installationRepo.id, fullName: installationRepo.fullName })
    .from(installationRepo)
    .innerJoin(githubInstallation, eq(githubInstallation.id, installationRepo.installationId))
    .innerJoin(githubAccount, eq(githubAccount.installationId, githubInstallation.id))
    .innerJoin(membership, and(eq(membership.accountId, githubAccount.id), eq(membership.userId, userId), eq(membership.role, 'owner')))
    .where(
      and(ne(githubAccount.id, owned.id), isNull(installationRepo.removedAt), isNull(githubInstallation.deletedAt), isNull(githubInstallation.suspendedAt)),
    )
  const found = others.find(row => row.fullName.toLowerCase() === repo.toLowerCase())
  return found ? { installationId: found.installationId, repoId: found.repoId, readerAccountId: found.accountId } : undefined
}

/** A friendlier refusal for GitHub's 404 on a repo it won't show: private and not granted, or not there. */
function unreadable(repo: string, error: unknown): Error {
  const status = (error as { status?: number }).status
  if (status === 404 || status === 401 || status === 403)
    return new Error(
      `can't read ${repo}: if it is private, give the GitHub App access to it on GitHub (a repo of another account here needs an owner of that account to add it), then add it again`,
    )
  return error instanceof Error ? error : new Error(String(error))
}

/** Reads a source and checks its packs against the account's others; the row to store, and who read it. */
async function readChecked(
  db: Db,
  userId: string,
  owned: { id: string; installationId: number | null },
  input: string,
  api: GithubApi,
  token: SourceToken | undefined,
  except?: Pick<PackSourceRow, 'id' | 'readerAccountId'>,
) {
  const { repo, ref } = sourceRepo(input)
  const reader = token ? await readerFor(db, userId, owned, repo, except?.readerAccountId) : undefined
  const read = await readSource(api, repo, ref, reader && token ? await token(reader.installationId, reader.repoId) : undefined).catch(error => {
    throw unreadable(repo, error)
  })
  const others = (await catalogOf(db, owned.id)).filter(({ source }) => !source || source.id !== except?.id)
  const clash = clashes(
    read,
    others.map(({ pack, source }) => ({ id: pack.id, from: source ? source.repo : 'the built-in packs' })),
  )
  if (clash.length) throw new Error(`${read.repo} can't be added: pack ${clash.join('; pack ')}`)
  return { read, ref: ref ?? null, readerAccountId: reader?.readerAccountId ?? null }
}

/** Adds a pack source by its GitHub repo, read and pinned now; untrusted until marked trusted. */
export async function addPackSource(db: Db, api: GithubApi, userId: string, accountSlug: string, input: string, token?: SourceToken): Promise<PackSourceRow> {
  const owned = await accountFor(db, userId, accountSlug)
  const { repo } = sourceRepo(input)
  const known = (await sourcesOf(db, owned.id)).find(source => source.repo.toLowerCase() === repo.toLowerCase())
  if (known) throw new Error(`${known.repo} is already a pack source here`)
  const { read, ref, readerAccountId } = await readChecked(db, userId, owned, input, api, token)
  const [row] = await db
    .insert(packSource)
    .values({
      id: crypto.randomUUID(),
      accountId: owned.id,
      repo: read.repo,
      repoId: read.repoId,
      ref,
      sha: read.sha,
      private: read.private,
      readerAccountId,
      packs: read.packs,
      readAt: new Date(),
    })
    .returning()
  return row!
}

/** Reads a source again at its ref and pins the new commit. */
export async function refreshPackSource(db: Db, api: GithubApi, userId: string, accountSlug: string, sourceId: string, token?: SourceToken): Promise<void> {
  const owned = await accountFor(db, userId, accountSlug)
  const source = await ownSource(db, owned.id, sourceId)
  const { read, readerAccountId } = await readChecked(db, userId, owned, source.ref ? `${source.repo}/tree/${source.ref}` : source.repo, api, token, source)
  // New code under a trusted source isn't trusted yet, nor another repo now under its name: an owner looks again.
  const moved = read.sha !== source.sha || (source.repoId !== null && read.repoId !== source.repoId)
  await db
    .update(packSource)
    .set({
      sha: read.sha,
      repoId: read.repoId,
      private: read.private,
      readerAccountId,
      packs: read.packs,
      readAt: new Date(),
      ...(moved ? { trusted: false } : {}),
    })
    .where(eq(packSource.id, source.id))
}

/** A source as who may trust it is asked: its `owner/name`, and GitHub's id of the repo (null until read again). */
export type TrustedRepo = { repo: string; repoId: number | null }

/**
 * Whether the user is an admin of the source's repo on GitHub: asked by the repo's id with their user token, the repo's
 * owner still the one in its name. A source with no id yet (not read since it was added) has no admin until refreshed.
 */
async function adminOf(api: GithubApi, token: string, source: TrustedRepo) {
  if (source.repoId === null) return false
  return api.repoAdminById(token, source.repoId, source.repo.split('/')[0]!).catch(() => false)
}

/**
 * Whether the user may trust (or untrust) a source: an owner of the account, or a member who is an admin of the
 * source's repo on GitHub (`adminOf`). No token, no admin; a GitHub failure, no admin.
 */
export async function mayTrust(api: GithubApi, role: Role, source: TrustedRepo, userToken: () => Promise<string | undefined>): Promise<boolean> {
  if (role === 'owner') return true
  const token = await userToken()
  return token ? adminOf(api, token, source) : false
}

/** The sources the user may trust, for the page: a GitHub hiccup leaves a switch off, the server still decides. */
export async function trustableSources(
  api: GithubApi,
  role: Role,
  sources: ({ id: string } & TrustedRepo)[],
  userToken: () => Promise<string | undefined>,
): Promise<Set<string>> {
  if (role === 'owner') return new Set(sources.map(source => source.id))
  const token = sources.length ? await userToken() : undefined
  if (!token) return new Set()
  const admin = await Promise.all(sources.map(source => adminOf(api, token, source)))
  return new Set(sources.filter((_, i) => admin[i]).map(source => source.id))
}

/** Trusting a source hands its check code the run's repo token: only an owner, or an admin of the source's repo, may. */
export async function setSourceTrusted(
  db: Db,
  api: GithubApi,
  userId: string,
  accountSlug: string,
  sourceId: string,
  trusted: boolean,
  userToken: () => Promise<string | undefined> = async () => undefined,
): Promise<void> {
  const owned = await accountFor(db, userId, accountSlug)
  const source = await ownSource(db, owned.id, sourceId)
  if (!(await mayTrust(api, owned.role, source, userToken)))
    throw new Error(
      `only an owner of the account, or an admin of ${source.repo}, can trust it${source.repoId === null && owned.role !== 'owner' ? ' (refresh the source first: it was added before admins were asked by the repo’s id)' : ''}`,
    )
  await db.update(packSource).set({ trusted }).where(eq(packSource.id, source.id))
}

/** Removes a source, with the account's adoption of its packs and every business's and asset's switches of them. */
export async function removePackSource(db: Db, userId: string, accountSlug: string, sourceId: string): Promise<void> {
  const owned = await accountFor(db, userId, accountSlug)
  const source = await ownSource(db, owned.id, sourceId)
  const packs = (source.packs as CliPack[]).map(pack => pack.id)
  const businesses = (await db.select({ id: business.id }).from(business).where(eq(business.accountId, owned.id))).map(row => row.id)
  const assets = businesses.length ? (await db.select({ id: asset.id }).from(asset).where(inArray(asset.businessId, businesses))).map(row => row.id) : []
  // No adopted packs reads as "every built-in one": an account that follows only this source's packs picks others first.
  const adopted = (await db.select({ pack: adoption.pack }).from(adoption).where(eq(adoption.accountId, owned.id))).map(row => row.pack)
  if (adopted.length && adopted.every(pack => packs.includes(pack))) throw new Error(`the account follows only ${source.repo}'s packs: pick another pack first`)
  await db.transaction(async tx => {
    if (packs.length) {
      await tx.delete(adoption).where(and(eq(adoption.accountId, owned.id), inArray(adoption.pack, packs)))
      if (businesses.length) await tx.delete(businessPack).where(and(inArray(businessPack.businessId, businesses), inArray(businessPack.pack, packs)))
    }
    const switches = assets.length ? await tx.select().from(assetStandard).where(inArray(assetStandard.assetId, assets)) : []
    for (const row of switches.filter(row => packs.includes(row.key.split('/')[0]!)))
      await tx.delete(assetStandard).where(and(eq(assetStandard.assetId, row.assetId), eq(assetStandard.key, row.key)))
    await tx.delete(packSource).where(eq(packSource.id, source.id))
  })
}

async function ownSource(db: Db, accountId: string, sourceId: string): Promise<PackSourceRow> {
  const [source] = await db
    .select()
    .from(packSource)
    .where(and(eq(packSource.id, sourceId), eq(packSource.accountId, accountId)))
  if (!source) throw new Error('no such pack source in this account')
  return source
}

/**
 * Everything about a business's standards at once: its account's catalog and packs, its own switches of them and the
 * packs it follows (`defaults`, what its assets follow unless they say otherwise), its assets' switches, and what the
 * engine gets.
 */
export async function adoptionOf(db: Db, businessId: string) {
  const { activeWaivers, waiversOf } = await import('./waivers.ts')
  const [owner] = await db.select({ accountId: business.accountId }).from(business).where(eq(business.id, businessId))
  if (!owner) throw new Error(`no business ${businessId}`)
  const [catalog, accountPacks, switches, overrides, assets, waivers] = await Promise.all([
    catalogOf(db, owner.accountId),
    packsOf(db, owner.accountId),
    packSwitchesOf(db, businessId),
    overridesOf(db, businessId),
    db.select({ id: asset.id, slug: asset.slug, kind: asset.kind }).from(asset).where(eq(asset.businessId, businessId)),
    waiversOf(db, businessId),
  ])
  const defaults = businessPacks(accountPacks, switches)
  const packs = catalog.map(entry => entry.pack)
  const adopted = engineAdoption(assets, packs, defaults, overrides)
  // The waivers people set come first: a cell both waived and switched off shows the person's reason.
  const engine = { packs: adopted.packs, waivers: [...activeWaivers(waivers), ...adopted.waivers] }
  const followed = new Set(engine.packs)
  return {
    catalog,
    accountPacks,
    switches,
    defaults,
    overrides,
    waivers,
    engine,
    grid: { packs: packs.filter(pack => followed.has(pack.id)), waivers: engine.waivers },
  }
}

/** An item's recipe: built in, or from the pack source that has it. */
export async function recipeOf(db: Db, accountId: string, key: string): Promise<string | undefined> {
  const builtin = builtinRecipe(key)
  if (builtin) return builtin
  for (const source of await sourcesOf(db, accountId))
    for (const pack of source.packs as CliPack[])
      for (const item of pack.items)
        // A third party's images would load from their server when the pane opens: their alt text stays instead.
        if (item.key === key) return item.recipe?.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  return undefined
}
