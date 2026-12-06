import { describe, expect, test } from 'bun:test'
import { memoryDb } from '../db/index.ts'
import { type Env, env } from '../env/index.ts'
import { allows, createAuth, TEST_SECRET_HEADER } from './index.ts'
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
    expect((session?.user as { login?: string }).login).toBe('octocat')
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
  test('matches logins case-insensitively', () => {
    expect(allows('justAnArthur, someone', 'JUSTANARTHUR')).toBe(true)
    expect(allows('justAnArthur', 'stranger')).toBe(false)
    expect(allows('justAnArthur', undefined)).toBe(false)
    expect(allows('*', 'stranger')).toBe(true)
  })
})

test('production refuses to start without BETTER_AUTH_SECRET', async () => {
  const database = await memoryDb()
  expect(() => createAuth(database, env({ VERCEL_ENV: 'production' }))).toThrow('BETTER_AUTH_SECRET')
})
