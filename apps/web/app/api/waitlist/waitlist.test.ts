// The waitlist endpoint over HTTP: JSON from the page's script, a form post without scripts, the 8 KB cap.
import { afterAll, expect, test } from 'bun:test'

process.env.DATABASE_URL = 'pglite://memory'
const { withEnv } = await import('../../../src/env/index.ts')
const restore = withEnv({ SCAN_LIMIT_SECRET: 'a-test-secret-that-is-long-enough-1234', NODE_ENV: 'test', WAITLIST_PER_CLIENT: '3' })

const { db, schema } = await import('../../../src/db/index.ts')
const { CONSENT_VERSION } = await import('../../../src/waitlist/index.ts')
const { POST } = await import('./route.ts')
const { eq } = await import('drizzle-orm')

// the in-memory database is shared with the other files of this run: leave nothing behind
afterAll(async () => {
  const database = await db()
  await database.delete(schema.waitlistEntry)
  await database.delete(schema.scanLimit).where(eq(schema.scanLimit.kind, 'waitlist'))
  restore()
})

const post = (body: string, type: string, ip = '203.0.113.5') =>
  new Request('https://app.test/api/waitlist', { method: 'POST', headers: { 'content-type': type, 'x-real-ip': ip }, body })
const asJson = (body: unknown, ip?: string) => post(JSON.stringify(body), 'application/json', ip)
const asForm = (body: Record<string, string>, ip?: string) => post(new URLSearchParams(body).toString(), 'application/x-www-form-urlencoded', ip)

test('JSON: 201 when stored, 400 with the field when not, privately', async () => {
  const ok = await POST(asJson({ email: 'ann@b.cd', consent_version: CONSENT_VERSION }))
  expect(ok.status).toBe(201)
  expect(await ok.json()).toEqual({ ok: true })
  expect(ok.headers.get('cache-control')).toBe('no-store')
  const bad = await POST(asJson({ email: 'nope', consent_version: CONSENT_VERSION }))
  expect(bad.status).toBe(400)
  expect(await bad.json()).toMatchObject({ field: 'email' })
  expect((await POST(post('not json', 'application/json'))).status).toBe(400)
})

test('a form post is answered with a redirect to the page, saying what happened', async () => {
  const ok = await POST(asForm({ email: 'bob@b.cd', consent_version: CONSENT_VERSION, site: 'mine', founding: '1' }, '198.51.100.2'))
  expect(ok.status).toBe(303)
  expect(ok.headers.get('location')).toBe('https://app.test/waitlist?sent=1#wl-done')
  const bad = await POST(asForm({ email: '', consent_version: CONSENT_VERSION }, '198.51.100.2'))
  expect(bad.headers.get('location')).toBe('https://app.test/waitlist?error=invalid')
  const [row] = (await (await db()).select().from(schema.waitlistEntry)).filter(r => r.email === 'bob@b.cd')
  expect(row).toMatchObject({ site: 'mine', founding: true })
})

test('the per-client limit is a 429 with Retry-After and its limit', async () => {
  for (const n of [1, 2, 3]) expect((await POST(asJson({ email: `c${n}@b.cd`, consent_version: CONSENT_VERSION }, '192.0.2.44'))).status).toBe(201)
  const refused = await POST(asJson({ email: 'c4@b.cd', consent_version: CONSENT_VERSION }, '192.0.2.44'))
  expect(refused.status).toBe(429)
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
  expect(await refused.json()).toMatchObject({ limit: 'client' })
})

test('a body over 8 KB is a 413, and a redirect for a form', async () => {
  const big = 'x'.repeat(9000)
  expect((await POST(asJson({ email: 'd@b.cd', pad: big }, '192.0.2.60'))).status).toBe(413)
  expect((await POST(asForm({ email: 'd@b.cd', pad: big }, '192.0.2.60'))).headers.get('location')).toBe('https://app.test/waitlist?error=too-large')
})

test('every post counts against the limit before its body is read: oversized and invalid ones too', async () => {
  const big = 'x'.repeat(9000)
  expect((await POST(asJson({ email: 'e@b.cd', pad: big }, '192.0.2.70'))).status).toBe(413)
  expect((await POST(asJson({ email: 'nope', consent_version: CONSENT_VERSION }, '192.0.2.70'))).status).toBe(400)
  expect((await POST(asJson({ email: 'e@b.cd', pad: big }, '192.0.2.70'))).status).toBe(413)
  // the limit (3) is used up by the refused posts: a valid one is refused too, and nothing was stored
  expect((await POST(asJson({ email: 'e@b.cd', consent_version: CONSENT_VERSION }, '192.0.2.70'))).status).toBe(429)
  expect((await (await db()).select().from(schema.waitlistEntry)).some(row => row.email === 'e@b.cd')).toBe(false)
})
