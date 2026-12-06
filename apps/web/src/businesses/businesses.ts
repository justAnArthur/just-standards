// What a member sees and changes: their businesses, a business's repos, its assets, its name.
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import type { Installation } from '../github/index.ts'

const { asset, business, githubInstallation, installationRepo, membership } = schema

export class NotAllowed extends Error {}

/**
 * Makes the user a member of every business whose installation their GitHub token can reach (GitHub decides who
 * belongs to an org). The first member of a business owns it.
 */
export async function joinReachable(db: Db, userId: string, reachable: Installation[]): Promise<void> {
  const ids = reachable.map(installation => installation.id)
  if (!ids.length) return
  for (const { id } of await db.select({ id: business.id }).from(business).where(inArray(business.installationId, ids))) {
    const [{ members }] = (await db.select({ members: count() }).from(membership).where(eq(membership.businessId, id))) as [{ members: number }]
    await db
      .insert(membership)
      .values({ businessId: id, userId, role: members === 0 ? 'owner' : 'member' })
      .onConflictDoNothing()
  }
}

export interface BusinessSummary {
  id: string
  slug: string
  name: string
  account: string | null
  assets: number
  role: 'owner' | 'member'
}

/** The user's businesses, by name. */
export async function businessesOf(db: Db, userId: string): Promise<BusinessSummary[]> {
  const rows = await db
    .select({ id: business.id, slug: business.slug, name: business.name, account: githubInstallation.accountLogin, role: membership.role })
    .from(membership)
    .innerJoin(business, eq(business.id, membership.businessId))
    .leftJoin(githubInstallation, eq(githubInstallation.id, business.installationId))
    .where(eq(membership.userId, userId))
    .orderBy(asc(business.name))
  const counts = new Map<string, number>()
  if (rows.length)
    for (const row of await db
      .select({ id: asset.businessId, n: count() })
      .from(asset)
      .where(
        inArray(
          asset.businessId,
          rows.map(row => row.id),
        ),
      )
      .groupBy(asset.businessId))
      counts.set(row.id, row.n)
  return rows.map(row => ({ ...row, assets: counts.get(row.id) ?? 0 }))
}

/** One of the user's businesses by its slug; NotAllowed when it isn't theirs (or doesn't exist). */
export async function businessFor(db: Db, userId: string, slug: string) {
  const [row] = await db
    .select({ business, role: membership.role })
    .from(business)
    .innerJoin(membership, and(eq(membership.businessId, business.id), eq(membership.userId, userId)))
    .where(eq(business.slug, slug))
  if (!row) throw new NotAllowed(`no business ${slug} for this user`)
  return { ...row.business, role: row.role }
}

/** The repos a business's installation grants, and whether each is one of its assets. */
export async function reposOf(db: Db, businessId: string) {
  const [owner] = await db.select({ installationId: business.installationId }).from(business).where(eq(business.id, businessId))
  if (!owner?.installationId) return []
  const picked = new Set((await db.select({ repoId: asset.repoId }).from(asset).where(eq(asset.businessId, businessId))).map(row => row.repoId))
  const repos = await db
    .select()
    .from(installationRepo)
    .where(and(eq(installationRepo.installationId, owner.installationId), isNull(installationRepo.removedAt)))
    .orderBy(asc(installationRepo.fullName))
  return repos.map(repo => ({ ...repo, picked: picked.has(repo.id) }))
}

/** A business's assets, by name. */
export const assetsOf = (db: Db, businessId: string) => db.select().from(asset).where(eq(asset.businessId, businessId)).orderBy(asc(asset.name))

/** An asset slug free in the business: the repo's name, then `-2`, `-3`… */
function freeAssetSlug(taken: Set<string>, name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9-]/g, '-')
  let slug = base
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`
  taken.add(slug)
  return slug
}

/**
 * Makes exactly these repos the business's repo assets: new picks become assets, unticked repo assets go. Only repos
 * its installation grants count; others are ignored.
 */
export async function pickRepos(db: Db, userId: string, slug: string, repoIds: number[]): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const grantable = new Map((await reposOf(db, owned.id)).map(repo => [repo.id, repo]))
  const wanted = new Set(repoIds.filter(id => grantable.has(id)))
  const current = await db
    .select()
    .from(asset)
    .where(and(eq(asset.businessId, owned.id), eq(asset.kind, 'repo')))
  const gone = current.filter(row => row.repoId === null || !wanted.has(row.repoId)).map(row => row.id)
  if (gone.length) await db.delete(asset).where(inArray(asset.id, gone))
  const have = new Set(current.map(row => row.repoId))
  const taken = new Set(current.filter(row => !gone.includes(row.id)).map(row => row.slug))
  for (const id of wanted) {
    if (have.has(id)) continue
    const repo = grantable.get(id)!
    const name = repo.fullName.split('/')[1] ?? repo.fullName
    await db.insert(asset).values({
      id: crypto.randomUUID(),
      businessId: owned.id,
      slug: freeAssetSlug(taken, name),
      kind: 'repo',
      name,
      repoId: id,
      repo: repo.fullName,
      url: repo.homepage,
    })
  }
}

/** Renames a business; its slug (and URL) stays. */
export async function renameBusiness(db: Db, userId: string, slug: string, name: string): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 100) throw new Error('a name is 1 to 100 characters')
  const owned = await businessFor(db, userId, slug)
  await db.update(business).set({ name: trimmed }).where(eq(business.id, owned.id))
}
