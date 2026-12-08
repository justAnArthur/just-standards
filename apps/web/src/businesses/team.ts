// An account's team: its members (from the GitHub org, or invited by an owner), pending invites, and who owns which
// asset of its businesses. Owners invite and remove; GitHub keeps the org's members in step itself.
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import type { GithubApi } from '../github/index.ts'
import { accountFor, businessFor, NotAllowed, type Role } from './businesses.ts'

const { account, asset, business, githubUser, invite, membership, user } = schema

export interface Member {
  userId: string
  name: string
  login: string | null
  githubId: number | null
  role: Role
  source: 'github' | 'invite'
  /** Items whose fixes they may approve and merge (`pack/item`, `pack/*`, `*`); an owner may approve any. */
  canApprove: string[]
}

export interface PendingInvite {
  id: string
  login: string
  role: Role
  invitedBy: string | null
  createdAt: Date
}

/** The account's members by name, with their GitHub logins, and the invites not taken up yet. */
export async function teamOf(db: Db, accountId: string): Promise<{ members: Member[]; invites: PendingInvite[] }> {
  const members = await db
    .select({
      userId: user.id,
      name: user.name,
      login: githubUser.login,
      githubId: githubUser.id,
      role: membership.role,
      source: membership.source,
      canApprove: membership.canApprove,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .leftJoin(account, and(eq(account.userId, user.id), eq(account.providerId, 'github')))
    .leftJoin(githubUser, eq(githubUser.id, sql<number>`cast(${account.accountId} as bigint)`))
    .where(eq(membership.accountId, accountId))
    .orderBy(asc(user.name))
  const invites = await db
    .select({ id: invite.id, login: invite.githubLogin, role: invite.role, invitedBy: user.name, createdAt: invite.createdAt })
    .from(invite)
    .leftJoin(user, eq(user.id, invite.invitedBy))
    .where(and(eq(invite.accountId, accountId), isNull(invite.acceptedAt)))
    .orderBy(asc(invite.githubLogin))
  return { members, invites }
}

async function ownerOf(db: Db, userId: string, accountSlug: string) {
  const owned = await accountFor(db, userId, accountSlug)
  if (owned.role !== 'owner') throw new NotAllowed('only an owner of the account can change its team')
  return owned
}

/** A GitHub login: letters, digits and single hyphens, up to 39 characters, an `@` in front allowed. */
const LOGIN = /^@?([a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38})$/i

/**
 * Invites a GitHub user into the account, found by login on GitHub and held by their numeric id; an invite to the
 * same user again changes its role, and starts over if it was taken up by a membership that is gone.
 */
export async function inviteMember(db: Db, api: GithubApi, userId: string, accountSlug: string, input: string, role: Role = 'member'): Promise<void> {
  const owned = await ownerOf(db, userId, accountSlug)
  const match = input.trim().match(LOGIN)
  if (!match) throw new Error('a GitHub login is letters, digits and hyphens, like octocat')
  const found = await api.user(match[1]!)
  if (!found) throw new Error(`there is no GitHub user @${match[1]}`)
  const { members } = await teamOf(db, owned.id)
  if (members.some(member => member.githubId === found.id)) throw new Error(`@${found.login} is already a member`)
  await db
    .insert(invite)
    .values({ id: crypto.randomUUID(), accountId: owned.id, githubId: found.id, githubLogin: found.login.toLowerCase(), role, invitedBy: userId })
    .onConflictDoUpdate({
      target: [invite.accountId, invite.githubId],
      set: { role, invitedBy: userId, githubLogin: found.login.toLowerCase(), acceptedAt: null },
    })
}

/** Takes back an invite: one not taken up yet, or one whose membership is gone. A member is removed as a member. */
export async function removeInvite(db: Db, userId: string, accountSlug: string, inviteId: string): Promise<void> {
  const owned = await ownerOf(db, userId, accountSlug)
  const [row] = await db
    .select()
    .from(invite)
    .where(and(eq(invite.id, inviteId), eq(invite.accountId, owned.id)))
  if (!row) return
  const { members } = await teamOf(db, owned.id)
  if (row.acceptedAt && members.some(member => member.githubId === row.githubId)) throw new Error('they are a member now: remove them as one')
  await db.delete(invite).where(eq(invite.id, row.id))
}

/** Removes an invited member, and their invite. Org members come and go with GitHub; the last owner stays. */
export async function removeMember(db: Db, userId: string, accountSlug: string, memberId: string): Promise<void> {
  const owned = await ownerOf(db, userId, accountSlug)
  const { members } = await teamOf(db, owned.id)
  const member = members.find(row => row.userId === memberId)
  if (!member) throw new Error('no such member')
  if (member.source === 'github') throw new Error('an org member leaves with GitHub: remove them from the org there')
  if (member.role === 'owner' && members.filter(row => row.role === 'owner').length === 1) throw new Error('the last owner stays')
  const businesses = (await db.select({ id: business.id }).from(business).where(eq(business.accountId, owned.id))).map(row => row.id)
  await db.transaction(async tx => {
    await tx.delete(membership).where(and(eq(membership.accountId, owned.id), eq(membership.userId, memberId)))
    if (member.githubId) await tx.delete(invite).where(and(eq(invite.accountId, owned.id), eq(invite.githubId, member.githubId)))
    if (businesses.length)
      await tx
        .update(asset)
        .set({ ownerId: null })
        .where(and(inArray(asset.businessId, businesses), eq(asset.ownerId, memberId)))
  })
}

/**
 * Turns the GitHub user's pending invites into memberships: called once they are signed in. An invite taken back in the
 * meantime makes none. Returns how many were taken up.
 */
export async function acceptInvites(db: Db, userId: string, githubId: number): Promise<number> {
  const pending = await db
    .select({ id: invite.id })
    .from(invite)
    .where(and(eq(invite.githubId, githubId), isNull(invite.acceptedAt)))
  let taken = 0
  for (const { id } of pending)
    await db.transaction(async tx => {
      // Claimed first: an invite removed or taken up since it was read gives nothing back, and no membership.
      const [row] = await tx
        .update(invite)
        .set({ acceptedAt: new Date() })
        .where(and(eq(invite.id, id), isNull(invite.acceptedAt)))
        .returning()
      if (!row) return
      await tx.insert(membership).values({ accountId: row.accountId, userId, role: row.role, source: 'invite' }).onConflictDoNothing()
      taken++
    })
  return taken
}

/** Who answers for an asset: one of the account's members, or nobody. Only an owner of the account sets it. */
export async function setAssetOwner(db: Db, userId: string, slug: string, assetId: string, ownerId: string | null): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  if (owned.role !== 'owner') throw new NotAllowed('only an owner of the account can change who owns what')
  const [row] = await db
    .select({ id: asset.id })
    .from(asset)
    .where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id)))
  if (!row) throw new Error('no such asset in this business')
  if (ownerId) {
    const [member] = await db
      .select({ id: membership.userId })
      .from(membership)
      .where(and(eq(membership.accountId, owned.accountId), eq(membership.userId, ownerId)))
    if (!member) throw new Error('an asset’s owner is a member of the account')
  }
  await db.update(asset).set({ ownerId }).where(eq(asset.id, row.id))
}

const APPROVE_PATTERN = /^(\*|[a-z0-9][a-z0-9-]*\/(\*|[a-z0-9][a-z0-9-]*))$/

/** Which items' fixes a member may approve and merge: `pack/item`, `pack/*`, or `*`. Only an owner sets it. */
export async function setCanApprove(db: Db, userId: string, accountSlug: string, memberId: string, patterns: string[]): Promise<void> {
  const owned = await ownerOf(db, userId, accountSlug)
  const clean = [...new Set(patterns.map(p => p.trim()).filter(Boolean))]
  if (clean.length > 50) throw new Error('at most 50 patterns')
  const wrong = clean.find(p => !APPROVE_PATTERN.test(p))
  if (wrong) throw new Error(`${wrong} isn’t pack/item, pack/* or *`)
  const [row] = await db
    .update(membership)
    .set({ canApprove: clean })
    .where(and(eq(membership.accountId, owned.id), eq(membership.userId, memberId)))
    .returning({ id: membership.userId })
  if (!row) throw new Error('no such member')
}
