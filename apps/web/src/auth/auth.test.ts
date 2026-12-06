import { describe, expect, test } from 'bun:test'
import { memoryDb, schema } from '../db/index.ts'
import { type Env, env } from '../env/index.ts'
import { setTokenUtil } from 'better-auth/oauth2'
import { allows, createAuth, githubTokenOf, TEST_SECRET_HEADER } from './index.ts'
import { testSignInFor } from './test-sign-in.ts'

const SECRET = 'test-secret-test-secret-test-secret-123'
const base = { BETTER_AUTH_URL: 'http://localhost:3000', BETTER_AUTH_SECRET: 'b'.repeat(40) }

const signIn = (auth: ReturnType<typeof createAuth>, login: string, secret = SECRET) =>
  auth.handler(
    new Request('http://localhost:3000/api/auth/test/sign-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', [TEST_SECRET_HEADER]: secret },
      body: JSON.stringify({ login }),
    }),
  )

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ')

describe('test sign-in', () => {
  test('signs in as a login off production, and the session greets that login', async () => {
    const auth = createAuth(await memoryDb(), env({ ...base, TEST_SIGN_IN_SECRET: SECRET, VERCEL_ENV: 'preview' }))
    const response = await signIn(auth, 'octocat')
    expect(response.status).toBe(200)
    const session = await auth.api.getSession({ headers: new Headers({ cookie: cookieOf(response) }) })
    expect(session?.user.email).toBe('octocat@test-sign-in.invalid')
  })

  test('signing in twice is the same user', async () => {
    const auth = createAuth(await memoryDb(), env({ ...base, TEST_SIGN_IN_SECRET: SECRET }))
    const first = (await (await signIn(auth, 'octocat')).json()) as { user: { id: string } }
    const second = (await (await signIn(auth, 'octocat')).json()) as { user: { id: string } }
    expect(second.user.id).toBe(first.user.id)
  })

  test('refuses a wrong secret', async () => {
    const auth = createAuth(await memoryDb(), env({ ...base, TEST_SIGN_IN_SECRET: SECRET }))
    expect((await signIn(auth, 'octocat', 'x'.repeat(SECRET.length))).status).toBe(401)
  })

  test('does not exist in production, even with the secret set', async () => {
    const production: Env = env({ ...base, TEST_SIGN_IN_SECRET: SECRET, VERCEL_ENV: 'production' })
    expect(testSignInFor(production)).toBeUndefined()
    expect(testSignInFor(env({ ...base, TEST_SIGN_IN_SECRET: SECRET, NODE_ENV: 'production' }))).toBeUndefined()
    const auth = createAuth(await memoryDb(), production)
    expect((await signIn(auth, 'octocat')).status).toBe(404)
  })

  test('does not exist without a secret', async () => {
    const auth = createAuth(await memoryDb(), env({ ...base, VERCEL_ENV: 'preview' }))
    expect((await signIn(auth, 'octocat')).status).toBe(404)
  })
})

describe('invite list', () => {
  const arthur = { id: 88618060, login: 'justAnArthur' }

  test('matches GitHub ids, and logins case-insensitively', () => {
    expect(allows('88618060', arthur)).toBe(true)
    expect(allows('JUSTANARTHUR, someone', arthur)).toBe(true)
    expect(allows('88618060', { id: 1, login: 'justAnArthur-renamed' })).toBe(false)
    expect(allows('88618060', undefined)).toBe(false)
    expect(allows('*', { id: 1, login: 'stranger' })).toBe(true)
  })

  const gate = (auth: ReturnType<typeof createAuth>, profile: Record<string, unknown>) =>
    (auth.options.user.validateUserInfo as (data: unknown, ctx: unknown) => Promise<unknown>)(
      { user: {}, source: { action: 'sign-in', method: 'oauth', oauth: { providerId: 'github', profile } } },
      {},
    )

  test('GitHub sign-in: an invited id passes and its login is remembered; anyone else is refused', async () => {
    const database = await memoryDb()
    const auth = createAuth(database, env({ ...base, ALLOWED_GITHUB_USERS: '88618060' }))
    expect(await gate(auth, arthur)).toBeUndefined()
    expect(await database.select().from(schema.githubUser)).toEqual([expect.objectContaining(arthur)])
    expect(await gate(auth, { id: 2, login: 'stranger' })).toMatchObject({ error: 'forbidden' })
    expect(await gate(auth, { login: 'no-id' })).toMatchObject({ error: 'forbidden' })
  })
})

test('production refuses the OAuth proxy receiver', async () => {
  const auth = createAuth(
    await memoryDb(),
    env({ ...base, VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'prod.app', OAUTH_PROXY_SECRET: 'p'.repeat(40) }),
  )
  expect(auth.options.disabledPaths).toEqual(['/callback/github/oauth-proxy', '/oauth-proxy-callback'])
})

test('production refuses to start without BETTER_AUTH_SECRET', async () => {
  const database = await memoryDb()
  expect(() => createAuth(database, env({ VERCEL_ENV: 'production' }))).toThrow('BETTER_AUTH_SECRET')
})

test("a GitHub user's token comes back decrypted (Better Auth selects the account by its row id)", async () => {
  const database = await memoryDb()
  const auth = createAuth(database, env({ ...base, GITHUB_APP_CLIENT_ID: 'Iv23li-test', GITHUB_APP_CLIENT_SECRET: 'client-secret' }))
  const ctx = await auth.$context
  const user = { id: 'u-arthur' }
  await database.insert(schema.user).values({ id: user.id, email: 'arthur@example.com', name: 'Arthur', emailVerified: true })
  await database.insert(schema.account).values({
    id: 'acc-row-1',
    userId: user.id,
    providerId: 'github',
    accountId: '88618060',
    accessToken: await setTokenUtil('ghu_user_token', ctx as never),
    accessTokenExpiresAt: new Date(Date.now() + 8 * 3_600_000),
  })
  const [stored] = await database.select().from(schema.account)
  expect(stored?.accessToken).not.toBe('ghu_user_token')
  expect(await githubTokenOf(auth, database, user.id)).toBe('ghu_user_token')
})
