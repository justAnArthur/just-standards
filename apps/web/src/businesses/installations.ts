// Installations into businesses: each account or org the App is installed on is one business, and webhooks keep its
// installation and repos current.
import { and, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import type { GithubApi, Installation, Repo, WebhookEvent } from '../github/index.ts'

const { asset, business, githubInstallation, installationRepo } = schema

type RepoRow = Pick<Repo, 'id' | 'full_name' | 'private'> & Partial<Pick<Repo, 'archived' | 'default_branch' | 'homepage'>>

const repoValues = (installationId: number, repo: RepoRow) => ({
  id: repo.id,
  installationId,
  fullName: repo.full_name,
  private: repo.private,
  archived: repo.archived ?? false,
  defaultBranch: repo.default_branch ?? null,
  homepage: repo.homepage || null,
  removedAt: null,
})

async function upsertRepos(db: Db, installationId: number, repos: RepoRow[]) {
  for (const repo of repos) {
    const values = repoValues(installationId, repo)
    await db.insert(installationRepo).values(values).onConflictDoUpdate({ target: installationRepo.id, set: values })
    await db.update(asset).set({ repo: repo.full_name }).where(eq(asset.repoId, repo.id))
  }
}

/** A slug free among businesses: the login, lowercased, then `-2`, `-3`… */
async function freeSlug(db: Db, login: string): Promise<string> {
  const base = login.toLowerCase().replace(/[^a-z0-9-]/g, '-')
  const taken = new Set(
    (
      await db
        .select({ slug: business.slug })
        .from(business)
        .where(sql`${business.slug} like ${`${base}%`}`)
    ).map(row => row.slug),
  )
  let slug = base
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`
  return slug
}

/** The installation as GitHub has it, and its business (created on first sight, named after the account). */
export async function upsertInstallation(db: Db, installation: Installation): Promise<string> {
  const values = {
    id: installation.id,
    accountId: installation.account.id,
    accountLogin: installation.account.login,
    accountType: installation.account.type,
    suspendedAt: installation.suspended_at ? new Date(installation.suspended_at) : null,
    deletedAt: null,
  }
  await db.insert(githubInstallation).values(values).onConflictDoUpdate({ target: githubInstallation.id, set: values })
  const [found] = await db.select({ id: business.id }).from(business).where(eq(business.installationId, installation.id))
  if (found) return found.id
  const id = crypto.randomUUID()
  const slug = await freeSlug(db, installation.account.login)
  await db.insert(business).values({ id, slug, name: installation.account.login, installationId: installation.id })
  return id
}

/** Reads the installation and every repo it grants from GitHub; repos it no longer grants are marked removed. */
export async function syncInstallation(db: Db, api: GithubApi, installationId: number): Promise<string> {
  const businessId = await upsertInstallation(db, await api.installation(installationId))
  const repos = await api.installationRepos(installationId)
  await upsertRepos(db, installationId, repos)
  const kept = repos.map(repo => repo.id)
  await db
    .update(installationRepo)
    .set({ removedAt: new Date() })
    .where(
      and(
        eq(installationRepo.installationId, installationId),
        isNull(installationRepo.removedAt),
        kept.length ? notInArray(installationRepo.id, kept) : undefined,
      ),
    )
  return businessId
}

/** Applies one webhook delivery. */
export async function applyWebhook(db: Db, api: GithubApi, delivery: WebhookEvent): Promise<void> {
  const now = new Date()
  switch (delivery.event) {
    case 'installation':
      if (delivery.action === 'deleted') {
        await db.update(githubInstallation).set({ deletedAt: now }).where(eq(githubInstallation.id, delivery.installation.id))
        await db.update(installationRepo).set({ removedAt: now }).where(eq(installationRepo.installationId, delivery.installation.id))
        return
      }
      if (delivery.action === 'created' || delivery.action === 'new_permissions_accepted') {
        await syncInstallation(db, api, delivery.installation.id)
        return
      }
      await upsertInstallation(db, delivery.installation)
      return
    case 'installation_repositories': {
      await upsertInstallation(db, delivery.installation)
      await upsertRepos(db, delivery.installation.id, delivery.repositories_added)
      const removed = delivery.repositories_removed.map(repo => repo.id)
      if (removed.length) await db.update(installationRepo).set({ removedAt: now }).where(inArray(installationRepo.id, removed))
      return
    }
    case 'repository': {
      const [known] = await db.select().from(installationRepo).where(eq(installationRepo.id, delivery.repository.id))
      if (!known) return
      if (delivery.action === 'deleted' || delivery.action === 'transferred') {
        await db.update(installationRepo).set({ removedAt: now }).where(eq(installationRepo.id, known.id))
        return
      }
      await upsertRepos(db, known.installationId, [delivery.repository])
    }
  }
}
