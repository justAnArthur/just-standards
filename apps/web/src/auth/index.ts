// Sign-in: Better Auth on the app's database, with GitHub through the GitHub App's user OAuth.
import { type BetterAuthPlugin, betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import { nextCookies } from 'better-auth/next-js'
import { oAuthProxy } from 'better-auth/plugins'
import type { GithubProfile } from 'better-auth/social-providers'
import { type Db, db, schema } from '../db/index.ts'
import { appUrl, type Env, env, isProduction, productionUrl } from '../env/index.ts'
import { allows } from './allowed.ts'
import { TEST_SIGN_IN_PATH, testSignInFor } from './test-sign-in.ts'

export { allows } from './allowed.ts'
export { TEST_SECRET_HEADER, TEST_SIGN_IN_PATH } from './test-sign-in.ts'

/** Only for `next dev` and tests; production refuses to start without BETTER_AUTH_SECRET. */
const DEV_SECRET = 'just-standards-dev-secret-not-for-deployments'

/** GitHub is configured: the GitHub App's Client ID and secret are both set. */
export const githubReady = (e: Env) => Boolean(e.GITHUB_APP_CLIENT_ID && e.GITHUB_APP_CLIENT_SECRET)

export function createAuth(database: Db, e: Env) {
  if (isProduction(e) && !e.BETTER_AUTH_SECRET) throw new Error('BETTER_AUTH_SECRET is not set')
  const production = productionUrl(e)
  const plugins: BetterAuthPlugin[] = []
  // Previews have their own URL, but a GitHub App has fixed callback URLs: production takes the callback and hands
  // the GitHub profile, encrypted, to the preview, which signs the user in on its own database branch.
  if (e.OAUTH_PROXY_SECRET && production) plugins.push(oAuthProxy({ productionURL: production, secret: e.OAUTH_PROXY_SECRET }))
  const test = testSignInFor(e)
  if (test) plugins.push(test)
  plugins.push(nextCookies())

  return betterAuth({
    appName: 'just-standards',
    baseURL: appUrl(e),
    secret: e.BETTER_AUTH_SECRET ?? DEV_SECRET,
    trustedOrigins: [appUrl(e), ...(production ? [production] : [])],
    // Secure cookies follow the origin, not NODE_ENV: `next start` on http://localhost is a production build too.
    advanced: { useSecureCookies: appUrl(e).startsWith('https://') },
    database: drizzleAdapter(database, { provider: 'pg', schema }),
    user: { additionalFields: { login: { type: 'string', required: false, input: false } } },
    socialProviders: githubReady(e)
      ? {
          github: {
            clientId: e.GITHUB_APP_CLIENT_ID!,
            clientSecret: e.GITHUB_APP_CLIENT_SECRET!,
            // A GitHub App's user token carries the App's permissions, not scopes; it still asks for the email.
            mapProfileToUser: (profile: GithubProfile) => ({
              login: profile.login,
              name: profile.name || profile.login,
              email: profile.email ?? `${profile.id}+${profile.login}@users.noreply.github.com`,
            }),
          },
        }
      : {},
    plugins,
    databaseHooks: {
      user: {
        create: {
          before: async (user, ctx) => {
            if (ctx?.path === TEST_SIGN_IN_PATH) return
            const login = (user as { login?: string | null }).login
            if (!allows(e.ALLOWED_GITHUB_LOGINS, login)) throw new APIError('FORBIDDEN', { message: `@${login ?? 'unknown'} isn't invited to just-standards` })
          },
        },
      },
    },
  })
}

export type Auth = ReturnType<typeof createAuth>

let shared: Promise<Auth> | undefined
/** This process's auth, built once on its database. */
export const auth = (): Promise<Auth> => (shared ??= db().then(database => createAuth(database, env())))

/** The signed-in user for these request headers, or undefined. */
export async function currentUser(headers: Headers) {
  const session = await (await auth()).api.getSession({ headers })
  return session?.user
}
