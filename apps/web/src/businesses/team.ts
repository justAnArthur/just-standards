// A business's team: its members (from the GitHub org, or invited by an owner), pending invites, and who owns which
// asset. Owners invite and remove; GitHub keeps the org's members in step itself.
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { businessFor, NotAllowed, type Role } from './businesses.ts'

const { account, asset, githubUser, invite, membership, user } = schema

export interface Member {
  userId: string
  name: string
  login: string | null
  role: Role
  source: 'github' | 'invite'
}

export interface PendingInvite {
  id: string
  login: string
  role: Role
  invitedBy: string | null
  createdAt: Date
}

/** The business's members by name, with their GitHub logins, and the invites not taken up yet. */
export async function teamOf(db: Db, businessId: string): Promise<{ members: Member[]; invites: PendingInvite[] }> {
  const members = await db
    .select({ userId: user.id, name: user.name, login: githubUser.login, role: membership.role, source: membership.source })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .leftJoin(account, and(eq(account.userId, user.id), eq(account.providerId, 'github')))
    .leftJoin(githubUser, eq(githubUser.id, sql<number>`cast(${account.accountId} as bigint)`))
    .where(eq(membership.businessId, businessId))
    .orderBy(asc(user.name))
  const invites = await db
    .select({ id: invite.id, login: invite.githubLogin, role: invite.role, invitedBy: user.name, createdAt: invite.createdAt })
    .from(invite)
    .leftJoin(user, eq(user.id, invite.invitedBy))
    .where(and(eq(invite.businessId, businessId), isNull(invite.acceptedAt)))
    .orderBy(asc(invite.githubLogin))
  return { members, invites }
}

async function ownerOf(db: Db, userId: string, slug: string) {
  const owned = await businessFor(db, userId, slug)
  if (owned.role !== 'owner') throw new NotAllowed('only an owner of the business can change its team')
  return owned
}

/** A GitHub login: letters, digits and single hyphens, up to 39 characters, an `@` in front allowed. */
const LOGIN = /^@?([a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38})$/i

/** Invites a GitHub user into the business; an invite to the same login again changes its role. */
export async function inviteMember(db: Db, userId: string, slug: string, input: string, role: Role = 'member'): Promise<void> {
  const owned = await ownerOf(db, userId, slug)
  const match = input.trim().match(LOGIN)
  if (!match) throw new Error('a GitHub login is letters, digits and hyphens, like octocat')
  const login = match[1]!.toLowerCase()
  const { members } = await teamOf(db, owned.id)
  if (members.some(member => member.login?.toLowerCase() === login)) throw new Error(`@${login} is already a member`)
  await db
    .insert(invite)
    .values({ id: crypto.randomUUID(), businessId: owned.id, githubLogin: login, role, invitedBy: userId })
    .onConflictDoUpdate({ target: [invite.businessId, invite.githubLogin], set: { role, invitedBy: userId } })
}

/** Takes back an invite not taken up yet. */
export async function removeInvite(db: Db, userId: string, slug: string, inviteId: string): Promise<void> {
  const owned = await ownerOf(db, userId, slug)
  await db.delete(invite).where(and(eq(invite.id, inviteId), eq(invite.businessId, owned.id), isNull(invite.acceptedAt)))
}

/** Removes an invited member, and their invite. Org members come and go with GitHub; the last owner stays. */
export async function removeMember(db: Db, userId: string, slug: string, memberId: string): Promise<void> {
  const owned = await ownerOf(db, userId, slug)
  const { members } = await teamOf(db, owned.id)
  const member = members.find(row => row.userId === memberId)
  if (!member) throw new Error('no such member')
  if (member.source === 'github') throw new Error('an org member leaves with GitHub: remove them from the org there')
  if (member.role === 'owner' && members.filter(row => row.role === 'owner').length === 1) throw new Error('the last owner stays')
  await db.transaction(async tx => {
    await tx.delete(membership).where(and(eq(membership.businessId, owned.id), eq(membership.userId, memberId)))
    if (member.login) await tx.delete(invite).where(and(eq(invite.businessId, owned.id), eq(invite.githubLogin, member.login.toLowerCase())))
    await tx
      .update(asset)
      .set({ ownerId: null })
      .where(and(eq(asset.businessId, owned.id), eq(asset.ownerId, memberId)))
  })
}

/** Turns the user's pending invites into memberships: called once they are signed in. Returns how many were taken. */
export async function acceptInvites(db: Db, userId: string, login: string): Promise<number> {
  const pending = await db
    .select()
    .from(invite)
    .where(and(eq(invite.githubLogin, login.toLowerCase()), isNull(invite.acceptedAt)))
  for (const row of pending)
    await db.transaction(async tx => {
      await tx.insert(membership).values({ businessId: row.businessId, userId, role: row.role, source: 'invite' }).onConflictDoNothing()
      await tx.update(invite).set({ acceptedAt: new Date() }).where(eq(invite.id, row.id))
    })
  return pending.length
}

/** Who answers for an asset: one of the business's members, or nobody. */
export async function setAssetOwner(db: Db, userId: string, slug: string, assetId: string, ownerId: string | null): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const [row] = await db
    .select({ id: asset.id })
    .from(asset)
    .where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id)))
  if (!row) throw new Error('no such asset in this business')
  if (ownerId) {
    const [member] = await db
      .select({ id: membership.userId })
      .from(membership)
      .where(and(eq(membership.businessId, owned.id), eq(membership.userId, ownerId)))
    if (!member) throw new Error('an asset’s owner is a member of the business')
  }
  await db.update(asset).set({ ownerId }).where(eq(asset.id, row.id))
}
