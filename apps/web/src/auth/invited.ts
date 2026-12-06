// Who an owner invited: an invite lets a GitHub user in besides ALLOWED_GITHUB_USERS.
import { eq } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'

/** Whether some business invited this GitHub login (accepted or not: an accepted one is their membership). */
export async function isInvited(database: Db, login: string): Promise<boolean> {
  const [row] = await database.select({ id: schema.invite.id }).from(schema.invite).where(eq(schema.invite.githubLogin, login.toLowerCase())).limit(1)
  return Boolean(row)
}
