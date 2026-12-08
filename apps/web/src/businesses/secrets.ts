// A website's firewall bypass secret: what its checks send as `x-standards-check` and `x-vercel-protection-bypass` to
// the site's own origin, so its WAF rule and Vercel's automation bypass let the checker through. One per website, set
// by an owner, kept sealed (AES-256-GCM under a key derived from ASSET_SECRETS_KEY, bound to its asset) and never shown
// again: a page learns only whether it is set. An owner of the account sets it, or an admin of the business's repo
// (who runs the site, though only a member here), asked of GitHub with their own token as pack-source trust is. A run unseals it for that website's own checks, nothing else.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { type Env, env, isProduction } from '../env/index.ts'
import type { GithubApi } from '../github/index.ts'
import { businessFor, type OwnedBusiness } from './businesses.ts'

const { asset, assetSecret } = schema

/** The key off production when ASSET_SECRETS_KEY is unset: local development and tests, never a deployment. */
const DEV_KEY = 'just-standards-dev-asset-secrets-not-for-deployments'
const VERSION = 'v1'

/** The AES key, derived (HKDF-SHA256) from ASSET_SECRETS_KEY; production without it has none. */
function keyOf(e: Env): Buffer {
  const material = e.ASSET_SECRETS_KEY ?? (isProduction(e) ? undefined : DEV_KEY)
  if (!material) throw new Error('ASSET_SECRETS_KEY is not set: this deployment cannot keep or read a website’s bypass secret')
  return Buffer.from(hkdfSync('sha256', material, 'just-standards', 'asset secrets v1', 32))
}

/** `value`, sealed for `assetId`: a sealed value moved to another asset's row doesn't open. */
export function seal(value: string, assetId: string, e: Env = env()): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyOf(e), iv)
  cipher.setAAD(Buffer.from(assetId))
  const sealed = Buffer.concat([cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return [VERSION, iv.toString('base64url'), sealed.toString('base64url')].join('.')
}

/** What `seal` sealed for `assetId`; throws when it was sealed for another asset, under another key, or changed. */
export function unseal(stored: string, assetId: string, e: Env = env()): string {
  const [version, iv, sealed] = stored.split('.')
  if (version !== VERSION || !iv || !sealed) throw new Error('not a sealed secret')
  const bytes = Buffer.from(sealed, 'base64url')
  const decipher = createDecipheriv('aes-256-gcm', keyOf(e), Buffer.from(iv, 'base64url'))
  decipher.setAAD(Buffer.from(assetId))
  decipher.setAuthTag(bytes.subarray(bytes.length - 16))
  return Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - 16)), decipher.final()]).toString('utf8')
}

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

/** The business's repos (`owner/name`): an admin of one may set its websites' bypass secrets. */
async function reposOfBusiness(db: Db, businessId: string) {
  const rows = await db
    .select({ repo: asset.repo })
    .from(asset)
    .where(and(eq(asset.businessId, businessId), eq(asset.kind, 'repo')))
  return rows.flatMap(row => (row.repo ? [row.repo] : []))
}

/**
 * Whether the user may set or remove the business's websites' bypass secrets: an owner of the account, or a member who
 * is an admin of one of the business's repos on GitHub, asked with their user token. No token, no admin.
 */
export async function mayManageBypass(db: Db, api: GithubApi, owned: Pick<OwnedBusiness, 'id' | 'role'>, userToken: () => Promise<string | undefined>) {
  if (owned.role === 'owner') return true
  const repos = await reposOfBusiness(db, owned.id)
  const token = repos.length ? await userToken() : undefined
  if (!token) return false
  for (const repo of repos) if (await api.repoAdmin(token, repo).catch(() => false)) return true
  return false
}

/** The website `assetId` of the business, for a user who may manage its bypass secret (`mayManageBypass`). */
async function managedWebsite(db: Db, api: GithubApi, userId: string, slug: string, assetId: string, userToken: () => Promise<string | undefined>) {
  const owned = await businessFor(db, userId, slug)
  if (!(await mayManageBypass(db, api, owned, userToken)))
    throw new Error('only an owner of the account, or an admin of the business’s repo, sets a website’s bypass secret')
  const [row] = await db
    .select({ id: asset.id })
    .from(asset)
    .where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id), eq(asset.kind, 'website')))
  if (!row) throw new Error('no such website in this business')
  return row.id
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
  const id = await managedWebsite(db, api, userId, slug, assetId, userToken)
  const sealed = seal(bypassSecret(input), id)
  await db
    .insert(assetSecret)
    .values({ assetId: id, checkBypass: sealed, updatedBy: userId })
    .onConflictDoUpdate({ target: assetSecret.assetId, set: { checkBypass: sealed, updatedBy: userId, updatedAt: new Date() } })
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
  const id = await managedWebsite(db, api, userId, slug, assetId, userToken)
  await db.delete(assetSecret).where(eq(assetSecret.assetId, id))
}

/** Which of `assetIds` have a bypass secret set: all a page may know of it. */
export async function bypassSetFor(db: Db, assetIds: string[]): Promise<Set<string>> {
  if (!assetIds.length) return new Set()
  const rows = await db.select({ assetId: assetSecret.assetId }).from(assetSecret).where(inArray(assetSecret.assetId, assetIds))
  return new Set(rows.map(row => row.assetId))
}

/** A website's bypass secret, unsealed, for a run that checks that website alone; undefined when none is set. */
export async function checkBypassOf(db: Db, assetId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ sealed: assetSecret.checkBypass })
    .from(assetSecret)
    .innerJoin(asset, eq(asset.id, assetSecret.assetId))
    .where(and(eq(assetSecret.assetId, assetId), eq(asset.kind, 'website')))
  return row ? unseal(row.sealed, assetId) : undefined
}
