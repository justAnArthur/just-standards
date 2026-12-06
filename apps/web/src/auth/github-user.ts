// Who a GitHub user id is now.
import { type Db, schema } from '../db/index.ts'

export interface GithubIdentity {
  /** GitHub's numeric user id. */
  id: number
  login: string
}

/** Records who a GitHub user id is now; logins change, so every sign-in refreshes it. */
export async function rememberGithub(database: Db, identity: GithubIdentity): Promise<void> {
  await database
    .insert(schema.githubUser)
    .values(identity)
    .onConflictDoUpdate({ target: schema.githubUser.id, set: { login: identity.login } })
}
