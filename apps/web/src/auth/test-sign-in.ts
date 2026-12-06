// A sign-in for Playwright only: POST /api/auth/test/sign-in with the shared secret signs in as any GitHub login,
// with no GitHub round trip. It exists only off production and only when TEST_SIGN_IN_SECRET is set.
import { createHash, timingSafeEqual } from 'node:crypto'
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthEndpoint } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { z } from 'zod'
import type { Db } from '../db/index.ts'
import { type Env, isProduction } from '../env/index.ts'
import { rememberGithub } from './github-user.ts'

export const TEST_SIGN_IN_PATH = '/test/sign-in'
export const TEST_SECRET_HEADER = 'x-test-sign-in-secret'
const TEST_DOMAIN = '@test-sign-in.invalid'

/** A user the test sign-in made; only these skip the invite list, and only while the test sign-in exists. */
export const isTestUser = (email: string) => email.endsWith(TEST_DOMAIN)

/** A stable made-up GitHub user id for a test login, far above real ones. */
const testGithubId = (login: string) => 9_000_000_000_000 + parseInt(createHash('sha256').update(login.toLowerCase()).digest('hex').slice(0, 10), 16)

const same = (given: string | null | undefined, secret: string) => {
  const a = Buffer.from(given ?? '')
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** The plugin, holding the secret it checks. */
export const testSignIn = (secret: string, database?: Db) =>
  ({
    id: 'test-sign-in',
    endpoints: {
      testSignIn: createAuthEndpoint(
        TEST_SIGN_IN_PATH,
        {
          method: 'POST',
          body: z.object({ login: z.string().regex(/^[A-Za-z0-9-]{1,39}$/), name: z.string().optional(), githubToken: z.string().optional() }),
        },
        async ctx => {
          if (!same(ctx.headers?.get(TEST_SECRET_HEADER), secret)) throw new APIError('UNAUTHORIZED', { message: 'wrong test sign-in secret' })
          const { login, name, githubToken } = ctx.body
          const email = `${login.toLowerCase()}${TEST_DOMAIN}`
          const users = ctx.context.internalAdapter
          const user =
            (await users.findUserByEmail(email))?.user ??
            (await users.createUser({ email, name: name ?? login, emailVerified: true }, { method: 'test-sign-in' }))
          // A GitHub account as GitHub sign-in would leave it, with a token for a stub GitHub (end-to-end tests).
          const githubId = testGithubId(login)
          if (database) await rememberGithub(database, { id: githubId, login })
          const github = (await users.findAccounts(user.id)).find(account => account.providerId === 'github')
          if (!github) await users.createAccount({ userId: user.id, providerId: 'github', accountId: String(githubId), accessToken: githubToken ?? null })
          else if (githubToken) await users.updateAccount(github.id, { accessToken: githubToken })
          const session = await users.createSession(user.id)
          await setSessionCookie(ctx, { session, user })
          return ctx.json({ user: { id: user.id, login } })
        },
      ),
    },
  }) satisfies BetterAuthPlugin

/** The plugin for this environment: never in production, and only with a secret. */
export const testSignInFor = (e: Env, database?: Db) => (!isProduction(e) && e.TEST_SIGN_IN_SECRET ? testSignIn(e.TEST_SIGN_IN_SECRET, database) : undefined)
