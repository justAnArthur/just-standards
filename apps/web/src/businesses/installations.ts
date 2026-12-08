// Installations into accounts: each GitHub account or org the App is installed on is one account here, and webhooks
// keep its installation and repos current.
import { and, eq, inArray, isNotNull, isNull, notInArray } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import type { GithubApi, Installation, Repo, WebhookEvent } from '../github/index.ts'

const { account, asset, githubAccount, githubInstallation, installationRepo, membership, webhookDelivery } = schema

type RepoRow = Pick<Repo, 'id' | 'full_name' | 'private'> & Partial<Pick<Repo, 'archived' | 'default_branch' | 'homepage'>>

/** Writes repos as GitHub reported them. Only a full sync (`revive`) brings back a repo marked removed. */
async function upsertRepos(db: Db, installationId: number, repos: RepoRow[], revive: boolean) {
  for (const repo of repos) {
    const values = {
      id: repo.id,
      installationId,
      fullName: repo.full_name,
      private: repo.private,
      archived: repo.archived ?? false,
      defaultBranch: repo.default_branch ?? null,
      homepage: repo.homepage || null,
    }
    await db
      .insert(installationRepo)
      .values(values)
      .onConflictDoUpdate({ target: installationRepo.id, set: revive ? { ...values, removedAt: null } : values })
    await db.update(asset).set({ repo: repo.full_name }).where(eq(asset.repoId, repo.id))
  }
}

const slugBase = (login: string) => login.toLowerCase().replace(/[^a-z0-9-]/g, '-')
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string; cause?: { code?: string } })?.code === '23505' || (error as { cause?: { code?: string } })?.cause?.code === '23505'

/**
 * The installation's row and its account. The account is found by installation, else by GitHub account (a reinstall
 * gets a new installation id: the account, its members and businesses carry over), else created, named after the
 * GitHub account. Concurrent first sightings (the redirect after install and the `created` webhook) settle on one.
 * `fromGithub`: the installation was just read from GitHub's API, so it exists (a webhook payload may be stale).
 */
export async function upsertInstallation(db: Db, installation: Installation, fromGithub: boolean): Promise<string> {
  const values = {
    id: installation.id,
    accountId: installation.account.id,
    accountLogin: installation.account.login,
    accountType: installation.account.type,
    suspendedAt: installation.suspended_at ? new Date(installation.suspended_at) : null,
  }
  await db
    .insert(githubInstallation)
    .values(values)
    .onConflictDoUpdate({ target: githubInstallation.id, set: fromGithub ? { ...values, deletedAt: null } : values })

  const own = async () => (await db.select({ id: githubAccount.id }).from(githubAccount).where(eq(githubAccount.installationId, installation.id)))[0]?.id
  const found = await own()
  if (found) return found

  const [previous] = await db
    .select({ id: githubAccount.id })
    .from(githubAccount)
    .innerJoin(githubInstallation, eq(githubInstallation.id, githubAccount.installationId))
    .where(and(eq(githubInstallation.accountId, installation.account.id), isNotNull(githubInstallation.deletedAt)))
  if (previous) {
    await db.update(githubAccount).set({ installationId: installation.id }).where(eq(githubAccount.id, previous.id))
    return previous.id
  }

  const base = slugBase(installation.account.login)
  for (let n = 1; n < 50; n++) {
    const slug = n === 1 ? base : `${base}-${n}`
    try {
      const inserted = await db
        .insert(githubAccount)
        .values({ id: crypto.randomUUID(), slug, name: installation.account.login, installationId: installation.id })
        .onConflictDoNothing({ target: githubAccount.installationId })
        .returning({ id: githubAccount.id })
      return inserted[0]?.id ?? (await own())!
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
    }
  }
  throw new Error(`no free slug for ${installation.account.login}`)
}

/** Reads the installation and every repo it grants from GitHub; repos it no longer grants are marked removed. */
export async function syncInstallation(db: Db, api: GithubApi, installationId: number): Promise<string> {
  const installation = await api.installation(installationId)
  const accountId = await upsertInstallation(db, installation, true)
  if (installation.suspended_at) return accountId
  const repos = await api.installationRepos(installationId)
  await upsertRepos(db, installationId, repos, true)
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
  await db.update(githubInstallation).set({ syncedAt: new Date() }).where(eq(githubInstallation.id, installationId))
  return accountId
}

/**
 * Whoever installed the App owns its account, if they have signed in here: on a personal account only its own user
 * can install, and on an org only an owner (or a member allowed to manage Apps). Without this, the account appeared
 * only after the installer opened the onboarding page.
 */
async function ownByInstaller(db: Db, accountId: string, installation: Installation, senderId: number): Promise<void> {
  if (installation.account.type === 'User' && installation.account.id !== senderId) return
  const [installer] = await db
    .select({ userId: account.userId })
    .from(account)
    .where(and(eq(account.providerId, 'github'), eq(account.accountId, String(senderId))))
  if (!installer) return
  await db
    .insert(membership)
    .values({ accountId, userId: installer.userId, role: 'owner' })
    .onConflictDoUpdate({ target: [membership.accountId, membership.userId], set: { role: 'owner' } })
}

/** Records a delivery id; false when it was already applied (a redelivery or a replay). */
export async function firstDelivery(db: Db, id: string, event: string): Promise<boolean> {
  const inserted = await db.insert(webhookDelivery).values({ id, event }).onConflictDoNothing().returning({ id: webhookDelivery.id })
  return inserted.length > 0
}

export async function forgetDelivery(db: Db, id: string): Promise<void> {
  await db.delete(webhookDelivery).where(eq(webhookDelivery.id, id))
}

/** Applies one webhook delivery. Deliveries can arrive out of order, so none brings back what was deleted. */
export async function applyWebhook(db: Db, api: GithubApi, delivery: WebhookEvent): Promise<void> {
  const now = new Date()
  switch (delivery.event) {
    case 'installation': {
      const id = delivery.installation.id
      if (delivery.action === 'deleted') {
        await db.update(githubInstallation).set({ deletedAt: now }).where(eq(githubInstallation.id, id))
        await db.update(installationRepo).set({ removedAt: now }).where(eq(installationRepo.installationId, id))
        return
      }
      // GitHub's API is the truth for what exists now; a sync reads it (and a 404 means it is gone).
      if (delivery.action === 'created' || delivery.action === 'new_permissions_accepted' || delivery.action === 'unsuspend') {
        const accountId = await syncInstallation(db, api, id)
        if (delivery.action === 'created' && delivery.sender) await ownByInstaller(db, accountId, delivery.installation, delivery.sender.id)
        return
      }
      await upsertInstallation(db, delivery.installation, false)
      return
    }
    case 'installation_repositories': {
      const id = delivery.installation.id
      const [known] = await db.select().from(githubInstallation).where(eq(githubInstallation.id, id))
      if (known?.deletedAt) return
      if (!known) {
        await syncInstallation(db, api, id)
        return
      }
      await upsertRepos(db, id, delivery.repositories_added, true)
      const removed = delivery.repositories_removed.map(repo => repo.id)
      if (removed.length)
        await db
          .update(installationRepo)
          .set({ removedAt: now })
          .where(and(eq(installationRepo.installationId, id), inArray(installationRepo.id, removed)))
      return
    }
    case 'repository': {
      const installationId = delivery.installation?.id
      if (!installationId) return
      const [known] = await db
        .select()
        .from(installationRepo)
        .where(and(eq(installationRepo.id, delivery.repository.id), eq(installationRepo.installationId, installationId)))
      if (!known) return
      if (delivery.action === 'deleted' || delivery.action === 'transferred') {
        await db.update(installationRepo).set({ removedAt: now }).where(eq(installationRepo.id, known.id))
        return
      }
      await upsertRepos(db, installationId, [delivery.repository], false)
    }
  }
}

/** Installations whose repos were last read before `before` (or never): the onboarding page refreshes them. */
export const staleInstallations = async (db: Db, ids: number[], before: Date) =>
  ids.length
    ? (
        await db
          .select({ id: githubInstallation.id, syncedAt: githubInstallation.syncedAt })
          .from(githubInstallation)
          .where(inArray(githubInstallation.id, ids))
      )
        .filter(row => !row.syncedAt || row.syncedAt < before)
        .map(row => row.id)
    : []
