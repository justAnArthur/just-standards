// A sign-in for Playwright only: POST /api/auth/test/sign-in with the shared secret signs in as any GitHub login,
// with no GitHub round trip. It exists only off production and only when TEST_SIGN_IN_SECRET is set.
import { timingSafeEqual } from 'node:crypto'
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthEndpoint } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { z } from 'zod'
import { type Env, isProduction } from '../env/index.ts'

export const TEST_SIGN_IN_PATH = '/test/sign-in'
export const TEST_SECRET_HEADER = 'x-test-sign-in-secret'

const same = (given: string | null | undefined, secret: string) => {
  const a = Buffer.from(given ?? '')
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** The plugin, holding the secret it checks. */
export const testSignIn = (secret: string) =>
  ({
    id: 'test-sign-in',
    endpoints: {
      testSignIn: createAuthEndpoint(
        TEST_SIGN_IN_PATH,
        { method: 'POST', body: z.object({ login: z.string().regex(/^[A-Za-z0-9-]{1,39}$/), name: z.string().optional() }) },
        async ctx => {
          if (!same(ctx.headers?.get(TEST_SECRET_HEADER), secret)) throw new APIError('UNAUTHORIZED', { message: 'wrong test sign-in secret' })
          const { login, name } = ctx.body
          const email = `${login.toLowerCase()}@test-sign-in.invalid`
          const users = ctx.context.internalAdapter
          const user =
            (await users.findUserByEmail(email))?.user ??
            (await users.createUser({ email, name: name ?? login, emailVerified: true, login }, { method: 'test-sign-in' }))
          const session = await users.createSession(user.id)
          await setSessionCookie(ctx, { session, user })
          return ctx.json({ user: { id: user.id, login } })
        },
      ),
    },
  }) satisfies BetterAuthPlugin

/** The plugin for this environment: never in production, and only with a secret. */
export const testSignInFor = (e: Env) => (!isProduction(e) && e.TEST_SIGN_IN_SECRET ? testSignIn(e.TEST_SIGN_IN_SECRET) : undefined)
