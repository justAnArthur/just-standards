// Who an owner invited: an invite lets a GitHub user in besides ALLOWED_GITHUB_USERS.
import { eq } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'

/**
 * Whether some business invited this GitHub user, by their numeric id: a login renamed or taken over by someone else
 * doesn't match. An accepted invite stays while its membership does (removing the member removes it).
 */
export async function isInvited(database: Db, githubId: number): Promise<boolean> {
  const [row] = await database.select({ id: schema.invite.id }).from(schema.invite).where(eq(schema.invite.githubId, githubId)).limit(1)
  return Boolean(row)
}
