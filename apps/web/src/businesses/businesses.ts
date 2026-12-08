// What a member sees and changes: their accounts and the businesses under them, an account's repos, a business's
// assets and name. A user sees the businesses of the accounts they are a member of, with their role there.
import { and, asc, count, eq, inArray, isNull, notInArray } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { setForUrl } from './seal.ts'
import type { GithubApi, Installation } from '../github/index.ts'

const { asset, assetSecret, business, githubAccount, githubInstallation, installationRepo, membership } = schema

export class NotAllowed extends Error {}

export type Role = 'owner' | 'member'

/**
 * Who the user is to an installation, as GitHub says now: on a user account only that user (owner); on an org its
 * active members, admins as owners. Collaborators on single repos get nothing.
 */
export async function roleIn(api: GithubApi, userToken: string, githubUserId: number, installation: Installation): Promise<Role | undefined> {
  if (installation.account.type === 'User') return installation.account.id === githubUserId ? 'owner' : undefined
  const membership = await api.orgMembership(userToken, installation.account.login)
  if (membership?.state !== 'active') return undefined
  return membership.role === 'admin' ? 'owner' : 'member'
}

/**
 * Brings the user's memberships in line with GitHub: a role for each account whose installation gave one, and none
 * for the rest (left the org, lost access, uninstalled). Memberships from an owner's invite aren't GitHub's to change.
 */
export async function syncMemberships(db: Db, userId: string, roles: Map<number, Role>): Promise<void> {
  const ids = [...roles.keys()]
  const accounts = ids.length
    ? await db
        .select({ id: githubAccount.id, installationId: githubAccount.installationId })
        .from(githubAccount)
        .where(inArray(githubAccount.installationId, ids))
    : []
  await db.transaction(async tx => {
    const keep = accounts.map(row => row.id)
    // Only what GitHub gave: an owner's invite stays until it is removed.
    await tx
      .delete(membership)
      .where(and(eq(membership.userId, userId), eq(membership.source, 'github'), keep.length ? notInArray(membership.accountId, keep) : undefined))
    for (const row of accounts) {
      const role = roles.get(row.installationId!)!
      await tx
        .insert(membership)
        .values({ accountId: row.id, userId, role })
        .onConflictDoUpdate({ target: [membership.accountId, membership.userId], set: { role }, where: eq(membership.source, 'github') })
    }
  })
}

export interface AccountSummary {
  id: string
  slug: string
  name: string
  /** The GitHub login it is installed on. */
  login: string
  role: Role
  businesses: number
}

/** The accounts the user is a member of, with a live installation, by name. */
export async function accountsOf(db: Db, userId: string): Promise<AccountSummary[]> {
  const rows = await db
    .select({ id: githubAccount.id, slug: githubAccount.slug, name: githubAccount.name, login: githubInstallation.accountLogin, role: membership.role })
    .from(membership)
    .innerJoin(githubAccount, eq(githubAccount.id, membership.accountId))
    .innerJoin(githubInstallation, eq(githubInstallation.id, githubAccount.installationId))
    .where(and(eq(membership.userId, userId), isNull(githubInstallation.deletedAt)))
    .orderBy(asc(githubAccount.name))
  const counts = new Map<string, number>()
  if (rows.length)
    for (const row of await db
      .select({ id: business.accountId, n: count() })
      .from(business)
      .where(
        inArray(
          business.accountId,
          rows.map(row => row.id),
        ),
      )
      .groupBy(business.accountId))
      counts.set(row.id, row.n)
  return rows.map(row => ({ ...row, businesses: counts.get(row.id) ?? 0 }))
}

/** One of the user's accounts by its slug, with their role there; NotAllowed when it isn't theirs (or doesn't exist). */
export async function accountFor(db: Db, userId: string, slug: string) {
  const [row] = await db
    .select({ account: githubAccount, role: membership.role, login: githubInstallation.accountLogin, accountType: githubInstallation.accountType })
    .from(githubAccount)
    .innerJoin(membership, and(eq(membership.accountId, githubAccount.id), eq(membership.userId, userId)))
    .innerJoin(githubInstallation, eq(githubInstallation.id, githubAccount.installationId))
    .where(and(eq(githubAccount.slug, slug), isNull(githubInstallation.deletedAt)))
  if (!row) throw new NotAllowed(`no account ${slug} for this user`)
  return { ...row.account, role: row.role, login: row.login, accountType: row.accountType }
}

export interface BusinessSummary {
  id: string
  slug: string
  name: string
  accountId: string
  /** The account's slug and the GitHub login it is installed on. */
  account: string
  login: string
  assets: number
  role: Role
}

/** Every business of the user's accounts, by name. */
export async function businessesOf(db: Db, userId: string): Promise<BusinessSummary[]> {
  const rows = await db
    .select({
      id: business.id,
      slug: business.slug,
      name: business.name,
      accountId: business.accountId,
      account: githubAccount.slug,
      login: githubInstallation.accountLogin,
      role: membership.role,
    })
    .from(membership)
    .innerJoin(githubAccount, eq(githubAccount.id, membership.accountId))
    .innerJoin(githubInstallation, eq(githubInstallation.id, githubAccount.installationId))
    .innerJoin(business, eq(business.accountId, githubAccount.id))
    .where(and(eq(membership.userId, userId), isNull(githubInstallation.deletedAt)))
    .orderBy(asc(business.name), asc(business.slug))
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

/**
 * One of the user's businesses by its slug, with their role in its account and the account's installation;
 * NotAllowed when its account isn't theirs (or it doesn't exist).
 */
export async function businessFor(db: Db, userId: string, slug: string) {
  const [row] = await db
    .select({ business, account: githubAccount, role: membership.role, login: githubInstallation.accountLogin })
    .from(business)
    .innerJoin(githubAccount, eq(githubAccount.id, business.accountId))
    .innerJoin(membership, and(eq(membership.accountId, githubAccount.id), eq(membership.userId, userId)))
    .innerJoin(githubInstallation, eq(githubInstallation.id, githubAccount.installationId))
    .where(and(eq(business.slug, slug), isNull(githubInstallation.deletedAt)))
  if (!row) throw new NotAllowed(`no business ${slug} for this user`)
  return {
    ...row.business,
    role: row.role,
    installationId: row.account.installationId,
    account: { id: row.account.id, slug: row.account.slug, name: row.account.name, login: row.login },
  }
}

export type OwnedBusiness = Awaited<ReturnType<typeof businessFor>>

/** The repos an account's installation grants, whether each is picked, and the business it is the repo of. */
export async function reposOf(db: Db, accountId: string) {
  const [owner] = await db.select({ installationId: githubAccount.installationId }).from(githubAccount).where(eq(githubAccount.id, accountId))
  if (!owner?.installationId) return []
  const picked = new Map(
    (
      await db
        .select({ repoId: asset.repoId, slug: business.slug })
        .from(asset)
        .innerJoin(business, eq(business.id, asset.businessId))
        .where(and(eq(business.accountId, accountId), eq(asset.kind, 'repo')))
    ).map(row => [row.repoId, row.slug]),
  )
  const repos = await db
    .select()
    .from(installationRepo)
    .where(and(eq(installationRepo.installationId, owner.installationId), isNull(installationRepo.removedAt)))
    .orderBy(asc(installationRepo.fullName))
  return repos.map(repo => ({ ...repo, picked: picked.has(repo.id), business: picked.get(repo.id) }))
}

/**
 * A business's assets: its repo first, then its websites, by name; of a website's bypass secret, only whether one is set
 * for its URL now.
 */
export async function assetsOf(db: Db, businessId: string) {
  const rows = await db
    .select({ asset, urlHash: assetSecret.urlHash })
    .from(asset)
    .leftJoin(assetSecret, eq(assetSecret.assetId, asset.id))
    .where(eq(asset.businessId, businessId))
    .orderBy(asc(asset.kind), asc(asset.name))
  // by the hash stored beside it: a page never decrypts, and renders without ASSET_SECRETS_KEY
  return rows.map(row => ({ ...row.asset, checkBypassSet: setForUrl(row.urlHash, row.asset.id, row.asset.url) }))
}

/** A URL segment from a name: lower case, letters, digits and single hyphens. */
export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'business'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * A business slug no business and no account has: the name's, else the account's slug in front of it, then `-2`,
 * `-3`… Accounts' slugs stay free so their old business addresses (`/b/<account>`) still lead to them.
 */
async function freeBusinessSlug(tx: Tx | Db, name: string, accountSlug: string): Promise<string> {
  const base = slugOf(name)
  const taken = async (slug: string) =>
    (await tx.select({ id: business.id }).from(business).where(eq(business.slug, slug))).length > 0 ||
    (await tx.select({ id: githubAccount.id }).from(githubAccount).where(eq(githubAccount.slug, slug))).length > 0
  if (!(await taken(base))) return base
  for (let n = 1; ; n++) {
    const slug = `${accountSlug}-${base}${n > 1 ? `-${n}` : ''}`
    if (!(await taken(slug))) return slug
  }
}

/** Makes a business under the account, named `name`, with its first asset; returns its slug. */
async function createBusiness(tx: Tx, account: { id: string; slug: string }, name: string, first: Omit<typeof asset.$inferInsert, 'id' | 'businessId'>) {
  const slug = await freeBusinessSlug(tx, name, account.slug)
  const id = crypto.randomUUID()
  await tx.insert(business).values({ id, accountId: account.id, slug, name })
  await tx.insert(asset).values({ ...first, id: crypto.randomUUID(), businessId: id })
  return slug
}

/**
 * Makes exactly these repos the account's picked repos: each new pick becomes a business of its own, named after the
 * repo, with the repo as its asset; an unticked repo's asset goes, and its business too when nothing else is left in
 * it. Only repos the installation grants count; others are ignored. Returns the slugs of the businesses made.
 */
export async function pickRepos(db: Db, userId: string, accountSlug: string, repoIds: number[]): Promise<string[]> {
  const owned = await accountFor(db, userId, accountSlug)
  const grantable = new Map((await reposOf(db, owned.id)).map(repo => [repo.id, repo]))
  const wanted = new Set(repoIds.filter(id => grantable.has(id)))
  return db.transaction(async tx => {
    // One pick at a time per account: a double-submitted form waits here instead of racing.
    await tx.select({ id: githubAccount.id }).from(githubAccount).where(eq(githubAccount.id, owned.id)).for('update')
    const current = await tx
      .select({ id: asset.id, repoId: asset.repoId, businessId: asset.businessId })
      .from(asset)
      .innerJoin(business, eq(business.id, asset.businessId))
      .where(and(eq(business.accountId, owned.id), eq(asset.kind, 'repo')))
    const gone = current.filter(row => row.repoId === null || !wanted.has(row.repoId))
    if (gone.length) {
      await tx.delete(asset).where(
        inArray(
          asset.id,
          gone.map(row => row.id),
        ),
      )
      for (const businessId of new Set(gone.map(row => row.businessId))) {
        const [left] = await tx.select({ id: asset.id }).from(asset).where(eq(asset.businessId, businessId)).limit(1)
        if (!left) await tx.delete(business).where(eq(business.id, businessId))
      }
    }
    const have = new Set(current.map(row => row.repoId))
    const made: string[] = []
    for (const id of wanted) {
      if (have.has(id)) continue
      const repo = grantable.get(id)!
      const name = repo.fullName.split('/')[1] ?? repo.fullName
      made.push(await createBusiness(tx, owned, name, { slug: slugOf(name), kind: 'repo', name, repoId: id, repo: repo.fullName, url: repo.homepage }))
    }
    return made
  })
}

/** A business of a website alone, no repo: named after its host. Returns its slug. */
export async function addWebsiteBusiness(db: Db, userId: string, accountSlug: string, input: string): Promise<string> {
  const { siteUrl } = await import('./details.ts')
  const owned = await accountFor(db, userId, accountSlug)
  const url = siteUrl(input)
  const host = new URL(url).host
  return db.transaction(async tx => {
    await tx.select({ id: githubAccount.id }).from(githubAccount).where(eq(githubAccount.id, owned.id)).for('update')
    const [known] = await tx
      .select({ slug: business.slug })
      .from(asset)
      .innerJoin(business, eq(business.id, asset.businessId))
      .where(and(eq(business.accountId, owned.id), eq(asset.kind, 'website'), eq(asset.url, url)))
    if (known) throw new Error(`${host} is already a website of ${known.slug}`)
    return createBusiness(tx, owned, host, { slug: `${slugOf(host)}-site`, kind: 'website', name: host, url })
  })
}

/** Renames a business; its slug (and URL) stays. */
export async function renameBusiness(db: Db, userId: string, slug: string, name: string): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 100) throw new Error('a name is 1 to 100 characters')
  const owned = await businessFor(db, userId, slug)
  await db.update(business).set({ name: trimmed }).where(eq(business.id, owned.id))
}

/**
 * Where an address of the old model leads: `/b/<account>` was the account's business before businesses were per
 * project. The account's slug when the user is a member of it; undefined otherwise.
 */
export async function oldAccountAddress(db: Db, userId: string, slug: string): Promise<string | undefined> {
  return accountFor(db, userId, slug).then(
    account => account.slug,
    error => {
      if (error instanceof NotAllowed) return undefined
      throw error
    },
  )
}
