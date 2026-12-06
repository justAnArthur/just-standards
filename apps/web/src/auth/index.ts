// Sign-in: Better Auth on the app's database, with GitHub through the GitHub App's user OAuth.
import { type BetterAuthPlugin, betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { nextCookies } from 'better-auth/next-js'
import { oAuthProxy } from 'better-auth/plugins'
import type { GithubProfile } from 'better-auth/social-providers'
import { and, eq, sql } from 'drizzle-orm'
import { type Db, db, schema } from '../db/index.ts'
import { appUrl, type Env, env, isProduction, productionUrl } from '../env/index.ts'
import { allows } from './allowed.ts'
import { isInvited } from './invited.ts'
import { rememberGithub } from './github-user.ts'
import { isTestUser, testSignInFor } from './test-sign-in.ts'

export { allows } from './allowed.ts'
export type { GithubIdentity } from './github-user.ts'
export { TEST_SECRET_HEADER, TEST_SIGN_IN_PATH } from './test-sign-in.ts'

/** Only for `next dev` and tests; production refuses to start without BETTER_AUTH_SECRET. */
const DEV_SECRET = 'just-standards-dev-secret-not-for-deployments'

/** The proxy's receiving end, which only previews need: production must not accept payloads others can encrypt. */
const PROXY_RECEIVERS = ['/callback/github/oauth-proxy', '/oauth-proxy-callback']

/** GitHub is configured: the GitHub App's Client ID and secret are both set. */
export const githubReady = (e: Env) => Boolean(e.GITHUB_APP_CLIENT_ID && e.GITHUB_APP_CLIENT_SECRET)

export function createAuth(database: Db, e: Env) {
  if (isProduction(e) && !e.BETTER_AUTH_SECRET) throw new Error('BETTER_AUTH_SECRET is not set')
  const production = productionUrl(e)
  const plugins: BetterAuthPlugin[] = []
  // Previews have their own URL, but a GitHub App has fixed callback URLs: production takes the callback and hands
  // the GitHub profile, encrypted, to the preview, which signs the user in on its own database branch.
  if (e.OAUTH_PROXY_SECRET && production) plugins.push(oAuthProxy({ productionURL: production, currentURL: appUrl(e), secret: e.OAUTH_PROXY_SECRET }))
  const test = testSignInFor(e, database)
  if (test) plugins.push(test)
  plugins.push(nextCookies())

  return betterAuth({
    appName: 'just-standards',
    baseURL: appUrl(e),
    secret: e.BETTER_AUTH_SECRET ?? DEV_SECRET,
    trustedOrigins: [appUrl(e), ...(production ? [production] : [])],
    disabledPaths: isProduction(e) ? PROXY_RECEIVERS : [],
    // Secure cookies follow the origin, not NODE_ENV: `next start` on http://localhost is a production build too.
    advanced: { useSecureCookies: appUrl(e).startsWith('https://') },
    // Preview branches copy production's rows; with a secret per environment, copied tokens stay unreadable there.
    account: { encryptOAuthTokens: true },
    database: drizzleAdapter(database, { provider: 'pg', schema }),
    user: {
      // Runs on every GitHub sign-in (new user, returning user, linked account) with GitHub's raw profile, on
      // production and on previews behind the proxy alike.
      validateUserInfo: async ({ source }) => {
        if (source.oauth?.providerId !== 'github') return
        const profile = source.oauth.profile as { id?: number | string; login?: string } | undefined
        if (!profile?.id || !profile.login) return { error: 'forbidden', errorDescription: 'GitHub sent no user id' }
        const identity = { id: Number(profile.id), login: profile.login }
        if (!allows(e.ALLOWED_GITHUB_USERS, identity) && !(await isInvited(database, identity.login)))
          return { error: 'forbidden', errorDescription: `@${identity.login} isn't invited` }
        await rememberGithub(database, identity)
      },
    },
    socialProviders: githubReady(e)
      ? {
          github: {
            clientId: e.GITHUB_APP_CLIENT_ID!,
            clientSecret: e.GITHUB_APP_CLIENT_SECRET!,
            // A GitHub App's user token carries the App's permissions, not scopes; a hidden email gets the noreply one.
            mapProfileToUser: (profile: GithubProfile) => ({
              name: profile.name || profile.login,
              email: profile.email ?? `${profile.id}+${profile.login}@users.noreply.github.com`,
            }),
          },
        }
      : {},
    plugins,
  })
}

export type Auth = ReturnType<typeof createAuth>

let shared: Promise<Auth> | undefined
/** This process's auth, built once on its database (built again after a failure). */
export const auth = (): Promise<Auth> =>
  (shared ??= db()
    .then(database => createAuth(database, env()))
    .catch(error => {
      shared = undefined
      throw error
    }))

/** The user's GitHub account row and identity, when they signed in with GitHub. */
async function githubOf(database: Db, userId: string) {
  const [row] = await database
    .select({ account: schema.account, identity: schema.githubUser })
    .from(schema.account)
    .leftJoin(schema.githubUser, eq(schema.githubUser.id, sql<number>`cast(${schema.account.accountId} as bigint)`))
    .where(and(eq(schema.account.userId, userId), eq(schema.account.providerId, 'github')))
  return row
}

/**
 * The signed-in user for these request headers, with their GitHub login, or undefined. The invite list is checked on
 * every request, so removing someone from it signs them out.
 */
export async function currentUser(headers: Headers) {
  const session = await (await auth()).api.getSession({ headers })
  if (!session) return undefined
  const e = env()
  const github = await githubOf(await db(), session.user.id)
  const identity = github?.identity ?? undefined
  const database = await db()
  if (
    !(testSignInFor(e) && isTestUser(session.user.email)) &&
    !allows(e.ALLOWED_GITHUB_USERS, identity) &&
    !(identity && (await isInvited(database, identity.login)))
  )
    return undefined
  return { ...session.user, login: identity?.login ?? session.user.name, githubId: identity?.id }
}

/**
 * The signed-in user's GitHub user token, or undefined without a GitHub account. GitHub App user tokens last 8 hours;
 * Better Auth decrypts it and refreshes an expired one.
 */
export async function githubToken(headers: Headers): Promise<string | undefined> {
  const user = await currentUser(headers)
  if (!user) return undefined
  // A test sign-in user's token is for the GitHub stub, stored as given; there is no GitHub provider to refresh it.
  if (testSignInFor(env()) && isTestUser(user.email)) return (await githubOf(await db(), user.id))?.account.accessToken ?? undefined
  return githubTokenOf(await auth(), await db(), user.id, headers)
}

/**
 * A user's GitHub token through Better Auth, which decrypts it and refreshes an expired one. Better Auth selects the
 * account by its own row id (`account.id`), not by GitHub's user id (`account.accountId`).
 */
export async function githubTokenOf(authed: Auth, database: Db, userId: string, headers?: Headers): Promise<string | undefined> {
  const github = await githubOf(database, userId)
  if (!github) return undefined
  try {
    const { accessToken } = await authed.api.getAccessToken({ body: { accountId: github.account.id, userId }, ...(headers ? { headers } : {}) })
    return accessToken
  } catch (error) {
    // Without a token the onboarding page can't see installations; say why in the logs rather than nothing.
    console.error(`no GitHub token for user ${userId}`, error)
    return undefined
  }
}
