// The waitlist's guards, each failing closed, its validation, and one row per email.
import { beforeEach, describe, expect, test } from 'bun:test'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { env } from '../env/index.ts'
import { CONSENT_VERSION, joinWaitlist, WaitlistRefused } from './index.ts'

const SECRET = 'a-test-secret-that-is-long-enough-1234'
const T0 = new Date('2026-12-14T10:00:00.000Z')
const envOf = (vars: Record<string, string | undefined> = {}) => env({ NODE_ENV: 'test', SCAN_LIMIT_SECRET: SECRET, ...vars })
const from = (ip: string) => new Headers({ 'x-real-ip': ip })
const signUp = (more: Record<string, unknown> = {}) => ({ email: 'Ann@Studio.example', consent_version: CONSENT_VERSION, ...more })

let db: Db
beforeEach(async () => {
  db = await memoryDb()
})

async function refusal(promise: Promise<unknown>): Promise<WaitlistRefused> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  if (!(error instanceof WaitlistRefused)) throw new Error(`expected a refusal, got ${String(error)}`)
  return error
}
const rows = () => db.select().from(schema.waitlistEntry)

describe('a sign-up', () => {
  test('is stored lower-cased, with its answers, the consent version and a keyed hash of the client, never the address', async () => {
    await joinWaitlist(db, signUp({ url: 'example.com', site: 'client', founding: true }), from('203.0.113.9'), envOf(), T0)
    const [row] = await rows()
    expect(row).toMatchObject({ email: 'ann@studio.example', url: 'https://example.com/', site: 'client', founding: true, consentVersion: CONSENT_VERSION })
    expect(row!.consentedAt).toEqual(T0)
    expect(row!.client).not.toContain('203.0.113.9')
  })

  test('signing up again with the same email changes nothing stored, and is answered the same', async () => {
    await joinWaitlist(db, signUp({ site: 'client' }), from('203.0.113.9'), envOf(), T0)
    const first = await rows()
    const later = new Date(T0.getTime() + 60_000)
    // resolves like the first sign-up: nothing says the address was on the list already
    expect(
      await joinWaitlist(db, signUp({ email: 'ann@studio.example', site: 'mine', founding: '1', url: 'other.example' }), from('198.51.100.7'), envOf(), later),
    ).toBeUndefined()
    expect(await rows()).toEqual(first)
    expect(first[0]).toMatchObject({ site: 'client', founding: false, url: null, createdAt: T0, consentedAt: T0 })
  })

  test.each([
    [{ email: '' }, 'email'],
    [{ email: 'not-an-email' }, 'email'],
    [{ email: `${'a'.repeat(250)}@b.cd` }, 'email'],
    [{ url: 'ftp://example.com/' }, 'url'],
    [{ url: `https://example.com/${'a'.repeat(2048)}` }, 'url'],
    [{ site: 'someone' }, 'site'],
    [{ consent_version: '2020-01-01' }, 'consent'],
  ])('%p is refused with 400 on its field, and nothing is stored', async (more, field) => {
    const refused = await refusal(joinWaitlist(db, signUp(more), from('203.0.113.9'), envOf(), T0))
    expect(refused).toMatchObject({ status: 400, field })
    expect(await rows()).toEqual([])
  })
})

describe('the guards', () => {
  test('a client may sign up WAITLIST_PER_CLIENT times per window, then 429 until it ends', async () => {
    const e = envOf({ WAITLIST_PER_CLIENT: '2' })
    for (const n of [1, 2]) await joinWaitlist(db, signUp({ email: `a${n}@b.cd` }), from('203.0.113.9'), e, T0)
    const refused = await refusal(joinWaitlist(db, signUp({ email: 'a3@b.cd' }), from('203.0.113.9'), e, T0))
    expect(refused).toMatchObject({ status: 429, limit: 'client' })
    expect(refused.retryAfter).toBe(3600)
    await joinWaitlist(db, signUp({ email: 'a3@b.cd' }), from('198.51.100.1'), e, T0)
    expect(await rows()).toHaveLength(3)
  })

  test('an invalid post counts against the limit too: the limit is taken before the body is read', async () => {
    const e = envOf({ WAITLIST_PER_CLIENT: '2' })
    for (const _ of [1, 2]) expect((await refusal(joinWaitlist(db, signUp({ email: 'nope' }), from('203.0.113.9'), e, T0))).status).toBe(400)
    expect((await refusal(joinWaitlist(db, signUp(), from('203.0.113.9'), e, T0))).status).toBe(429)
    expect(await rows()).toEqual([])
  })

  test('without SCAN_LIMIT_SECRET, on a preview sharing production’s database or with no trusted address, nothing is stored', async () => {
    expect((await refusal(joinWaitlist(db, signUp(), from('203.0.113.9'), envOf({ SCAN_LIMIT_SECRET: undefined }), T0))).status).toBe(503)
    expect((await refusal(joinWaitlist(db, signUp(), from('203.0.113.9'), envOf({ VERCEL_ENV: 'preview' }), T0))).status).toBe(503)
    expect((await refusal(joinWaitlist(db, signUp(), new Headers(), envOf({ VERCEL_ENV: 'production' }), T0))).status).toBe(503)
    expect(await rows()).toEqual([])
  })

  test('a database that can’t be written refuses with 503', async () => {
    const broken = { transaction: () => Promise.reject(Object.assign(new Error('down'), { code: '57P01' })) } as unknown as Db
    expect((await refusal(joinWaitlist(broken, signUp(), from('203.0.113.9'), envOf(), T0))).status).toBe(503)
  })
})
