// A website's firewall bypass secret: what its checks send as `x-standards-check` and `x-vercel-protection-bypass` to
// the site's own origin, so its WAF rule and Vercel's automation bypass let the checker through. One per website, set
// by an owner, kept sealed (`seal.ts`: bound to its asset and the URL it was set for) and never shown
// again: a page learns only whether it is set. An owner of the account sets it, or an admin of the business's repo
// (who runs the site, though only a member here), asked of GitHub with their own token as pack-source trust is. A run unseals it for that website's own checks, nothing else.
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import type { GithubApi } from '../github/index.ts'
import { businessFor, type OwnedBusiness } from './businesses.ts'
import { opened, seal, sealedFor, setForUrl } from './seal.ts'

export { opened, opens, seal, sealedFor, setForUrl, StaleSecret, unseal } from './seal.ts'

const { asset, assetSecret, installationRepo } = schema

/** Vercel's Protection Bypass for Automation is exactly 32 characters; a WAF rule takes any. */
export const BYPASS_MIN = 16
export const BYPASS_MAX = 256

/** A bypass secret as kept: visible ASCII without spaces (it goes in a header), 16 to 256 characters; anything else throws. */
export function bypassSecret(input: string): string {
  const value = input.trim()
  if (value.length < BYPASS_MIN || value.length > BYPASS_MAX)
    throw new Error(`a bypass secret is ${BYPASS_MIN} to ${BYPASS_MAX} characters (Vercel’s automation bypass takes exactly 32)`)
  if (!/^[\x21-\x7e]+$/.test(value)) throw new Error('a bypass secret is letters, digits and punctuation, without spaces')
  return value
}

/**
 * The GitHub ids of the business's repos the account's installation still grants: an admin of one may set its
 * websites' bypass secrets. A repo the installation no longer grants (`removedAt`) gives no one that right.
 */
async function reposOfBusiness(db: Db, businessId: string, installationId: number | null) {
  if (!installationId) return []
  const rows = await db
    .select({ id: installationRepo.id })
    .from(asset)
    .innerJoin(installationRepo, eq(installationRepo.id, asset.repoId))
    .where(
      and(eq(asset.businessId, businessId), eq(asset.kind, 'repo'), eq(installationRepo.installationId, installationId), isNull(installationRepo.removedAt)),
    )
  return rows.map(row => row.id)
}

/** What `mayManageBypass` needs of a business: its id, the user's role, and its account's installation and login. */
export type BypassScope = Pick<OwnedBusiness, 'id' | 'role' | 'installationId'> & { account: Pick<OwnedBusiness['account'], 'login'> }

/**
 * Whether the user may set or remove the business's websites' bypass secrets (or move such a website to another URL):
 * an owner of the account, or a member who is an admin on GitHub of one of the business's repos, asked by the repo's id
 * with their user token, the repo still the account's. No token, no admin; a GitHub failure, no admin.
 */
export async function mayManageBypass(db: Db, api: GithubApi, owned: BypassScope, userToken: () => Promise<string | undefined>) {
  if (owned.role === 'owner') return true
  const repos = await reposOfBusiness(db, owned.id, owned.installationId)
  const token = repos.length ? await userToken() : undefined
  if (!token) return false
  for (const id of repos) if (await api.repoAdminById(token, id, owned.account.login).catch(() => false)) return true
  return false
}

/** The website `assetId` of the business, for a user who may manage its bypass secret (`mayManageBypass`). */
async function managedWebsite(db: Db, api: GithubApi, userId: string, slug: string, assetId: string, userToken: () => Promise<string | undefined>) {
  const owned = await businessFor(db, userId, slug)
  if (!(await mayManageBypass(db, api, owned, userToken)))
    throw new Error('only an owner of the account, or an admin of the business’s repo, sets a website’s bypass secret')
  const [row] = await db
    .select({ id: asset.id, url: asset.url })
    .from(asset)
    .where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id), eq(asset.kind, 'website')))
  if (!row?.url) throw new Error('no such website in this business')
  return { id: row.id, url: row.url }
}

/** Sets (or replaces) a website's bypass secret, sealed. */
export async function setCheckBypass(
  db: Db,
  api: GithubApi,
  userId: string,
  slug: string,
  assetId: string,
  input: string,
  userToken: () => Promise<string | undefined> = async () => undefined,
): Promise<void> {
  // Sealed for the URL read now: should the URL change before this lands, the secret won't open for the new one.
  const { id, url } = await managedWebsite(db, api, userId, slug, assetId, userToken)
  const sealed = seal(bypassSecret(input), id, url)
  await db
    .insert(assetSecret)
    .values({ assetId: id, checkBypass: sealed, urlHash: sealedFor(id, url), updatedBy: userId })
    .onConflictDoUpdate({ target: assetSecret.assetId, set: { checkBypass: sealed, urlHash: sealedFor(id, url), updatedBy: userId, updatedAt: new Date() } })
}

/** Removes a website's bypass secret: its checks go out without one. */
export async function clearCheckBypass(
  db: Db,
  api: GithubApi,
  userId: string,
  slug: string,
  assetId: string,
  userToken: () => Promise<string | undefined> = async () => undefined,
): Promise<void> {
  const { id } = await managedWebsite(db, api, userId, slug, assetId, userToken)
  await db.delete(assetSecret).where(eq(assetSecret.assetId, id))
}

/**
 * Which of `assetIds` have a bypass secret set for their URL now, by the hash stored beside it: all a page may know of
 * it. Never decrypts, so a page renders without ASSET_SECRETS_KEY.
 */
export async function bypassSetFor(db: Db, assetIds: string[]): Promise<Set<string>> {
  if (!assetIds.length) return new Set()
  const rows = await db
    .select({ assetId: assetSecret.assetId, urlHash: assetSecret.urlHash, url: asset.url })
    .from(assetSecret)
    .innerJoin(asset, eq(asset.id, assetSecret.assetId))
    .where(inArray(assetSecret.assetId, assetIds))
  return new Set(rows.filter(row => setForUrl(row.urlHash, row.assetId, row.url)).map(row => row.assetId))
}

/**
 * A website's bypass secret, unsealed for `url`: the URL the run's request will visit, never the database's again, so a
 * URL changed meanwhile gets nothing. Undefined when none is set, or the one stored was set for another URL.
 */
export async function checkBypassOf(db: Db, assetId: string, url: string | undefined): Promise<string | undefined> {
  if (!url) return undefined
  const [row] = await db.select({ sealed: assetSecret.checkBypass }).from(assetSecret).where(eq(assetSecret.assetId, assetId))
  return row ? opened(row.sealed, assetId, url) : undefined
}
