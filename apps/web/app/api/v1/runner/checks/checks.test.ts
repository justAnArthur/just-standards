// The runner's check-run endpoints over HTTP: only a connected machine's token, and only for its own runs.
import { beforeAll, expect, test } from 'bun:test'

process.env.DATABASE_URL = 'pglite://memory'

const { db, schema } = await import('../../../../../src/db/index.ts')
const { decidePairing, heartbeat, machineByToken, pollPairing, startPairing } = await import('../../../../../src/machines/index.ts')
const { startCheckRun } = await import('../../../../../src/execution/index.ts')
const { syncMemberships, upsertInstallation } = await import('../../../../../src/businesses/index.ts')
const { POST: claim } = await import('./claim/route.ts')
const { POST: report } = await import('./[run]/report/route.ts')
const { POST: finish } = await import('./[run]/finish/route.ts')

const tokens: Record<string, string> = {}

/** A connected machine of `userId` that runs checks; its bearer token. */
async function connect(userId: string, name: string): Promise<string> {
  const database = await db()
  const started = await startPairing(database, { name, platform: 'darwin' })
  await decidePairing(database, userId, started.userCode, true, new Date(), started.userCode)
  const polled = await pollPairing(database, started.deviceCode, new Date(Date.now() + 10_000))
  if (polled.status !== 'approved') throw new Error('not approved')
  await heartbeat(database, (await machineByToken(database, `Bearer ${polled.token}`))!, { profiles: [], checkouts: [], capabilities: ['check'] })
  return polled.token
}

beforeAll(async () => {
  const database = await db()
  for (const id of ['me', 'other']) await database.insert(schema.user).values({ id, name: id, email: `${id}@example.com` })
  const account = await upsertInstallation(database, { id: 1, account: { id: 1, login: 'acme', type: 'Organization' }, suspended_at: null }, true)
  await syncMemberships(database, 'me', new Map([[1, 'owner']]))
  await database.insert(schema.business).values({ id: 'b1', accountId: account, slug: 'acme', name: 'Acme' })
  await database.insert(schema.asset).values({ id: 'a-www', businessId: 'b1', slug: 'www', kind: 'website', name: 'acme.sk', url: 'https://acme.sk' })
  tokens.me = await connect('me', 'studio')
  tokens.other = await connect('other', 'theirs')
})

const post = (token: string | undefined, body: unknown = {}) =>
  new Request('https://app.test/api/v1/runner/checks', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
const params = (run: string) => ({ params: Promise.resolve({ run }) })

test('without a machine’s token nothing is claimed, reported or finished', async () => {
  for (const token of [undefined, 'jsr_not-a-real-token-at-all-000']) {
    expect((await claim(post(token))).status).toBe(401)
    expect((await report(post(token, { from: 0, lines: [] }), params('x'))).status).toBe(401)
    expect((await finish(post(token, { outcomes: [] }), params('x'))).status).toBe(401)
  }
})

test('a run is claimed by its own machine, reported and finished; another machine is refused', async () => {
  expect((await claim(post(tokens.me))).status).toBe(204)
  const runId = await startCheckRun(await db(), 'me', 'acme', 'fake')
  expect((await claim(post(tokens.other))).status).toBe(204)
  const claimed = await claim(post(tokens.me))
  expect(claimed.status).toBe(200)
  const { job } = (await claimed.json()) as { job: { id: string; request: { business: { id: string } } } }
  expect(job).toMatchObject({ id: runId, request: { business: { id: 'acme' } } })

  expect((await report(post(tokens.other, { from: 0, lines: [] }), params(runId))).status).toBe(404)
  expect((await report(post(tokens.me, { from: 0, lines: 'nope' }), params(runId))).status).toBe(400)
  const reported = await report(post(tokens.me, { from: 0, lines: [] }), params(runId))
  expect(await reported.json()).toEqual({ stop: false })
  // a report from a line the app isn't at: 409, saying where it is
  const ahead = await report(post(tokens.me, { from: 3, lines: ['x'] }), params(runId))
  expect(ahead.status).toBe(409)
  expect(await ahead.json()).toMatchObject({ reported: 0 })

  expect((await finish(post(tokens.other, { outcomes: [] }), params(runId))).status).toBe(404)
  expect((await finish(post(tokens.me, { outcomes: 'nope' }), params(runId))).status).toBe(400)
  expect((await finish(post(tokens.me, { outcomes: [{ asset: 'www', exitCode: 0, stderr: '' }] }), params(runId))).status).toBe(200)
  expect(await (await report(post(tokens.me, { from: 0, lines: [] }), params(runId))).json()).toEqual({ stop: true })
})
