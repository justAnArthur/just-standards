import { expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { setCheckBypass, syncMemberships, upsertInstallation } from '../businesses/index.ts'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { GithubApi } from '../github/index.ts'
import { decidePairing, heartbeat, type Machine, machineByToken, pollPairing, startPairing } from '../machines/index.ts'
import { CHECK_CLAIM_MS, NIGHTLY_ON_SANDBOX, NO_BYPASS_ON_MEMBER, NOT_CLAIMED, STOPPED_REPORTING, sandboxError } from './machine.ts'
import {
  CheckReportOutOfStep,
  CheckRunRefused,
  failRun,
  checkRunOf,
  checkRunsOf,
  claimCheckRun,
  failStale,
  finishMachineRun,
  onMachine,
  reportCheckRun,
  startCheckRun,
  startNightlyRun,
} from './index.ts'

const setUp = async () => {
  const db = await memoryDb()
  for (const id of ['u', 'teammate', 'stranger']) await db.insert(schema.user).values({ id, name: id, email: `${id}@example.com` })
  const account = await upsertInstallation(db, { id: 1, account: { id: 1, login: 'acme', type: 'Organization' }, suspended_at: null }, true)
  await syncMemberships(db, 'u', new Map([[1, 'owner']]))
  await syncMemberships(db, 'teammate', new Map([[1, 'member']]))
  await db.insert(schema.adoption).values([
    { accountId: account, pack: 'brand' },
    { accountId: account, pack: 'seo' },
  ])
  await db.insert(schema.business).values({ id: 'biz', accountId: account, slug: 'acme', name: 'acme' })
  await db.insert(schema.asset).values({ id: 'a', businessId: 'biz', slug: 'acme-site', kind: 'website', name: 'acme.com', url: 'https://acme.com' })
  return { db, account }
}

/** A paired machine of `userId`, its last heartbeat `secondsAgo`, saying it runs checks unless `capabilities` says otherwise. */
async function machineOf(db: Db, userId: string, { secondsAgo = 0, capabilities = ['check'], name = 'studio' } = {}): Promise<Machine> {
  const started = await startPairing(db, { name, platform: 'darwin' })
  await decidePairing(db, userId, started.userCode, true, new Date(), started.userCode)
  const polled = await pollPairing(db, started.deviceCode, new Date(Date.now() + 10_000))
  if (polled.status !== 'approved') throw new Error('not approved')
  const row = (await machineByToken(db, `Bearer ${polled.token}`))!
  await heartbeat(db, row, { profiles: [], checkouts: [], capabilities }, new Date(Date.now() - secondsAgo * 1000))
  return (await machineByToken(db, `Bearer ${polled.token}`))!
}

const runRow = async (db: Db, id: string) => (await db.select().from(schema.checkRun).where(eq(schema.checkRun.id, id)))[0]!

const result = (asset: string, item: string, state = 'pass') =>
  JSON.stringify({
    type: 'result',
    business: 'acme',
    asset,
    item,
    item_version: 1,
    state,
    evidence: `machine: ${state}`,
    checked_at: new Date().toISOString(),
    ms: 3,
  })

test('a run goes to the person’s online machine that runs checks; otherwise, as before, to the fallback executor', async () => {
  const { db } = await setUp()
  // no machine at all
  let id = await startCheckRun(db, 'u', 'acme', 'fake')
  // nothing to explain: they have no machine
  expect(await runRow(db, id)).toMatchObject({ executor: 'fake', machineId: null, sandboxReason: null })
  expect(await onMachine(db, id)).toBe(false)
  await db.delete(schema.checkRun)

  // an old runner (no capabilities), one gone offline, and someone else's machine: none takes it
  await machineOf(db, 'u', { capabilities: [], name: 'old' })
  await machineOf(db, 'u', { secondsAgo: 5 * 60, name: 'asleep' })
  await machineOf(db, 'stranger', { name: 'theirs' })
  id = await startCheckRun(db, 'u', 'acme', 'fake')
  // the most recent one is online, but its runner is too old: the run says so
  expect(await runRow(db, id)).toMatchObject({ executor: 'fake', machineId: null, sandboxReason: expect.stringContaining('the runner on old doesn') })
  expect((await runRow(db, id)).sandboxReason).toContain('just-standards-runner 0.7 or later')
  await db.delete(schema.checkRun)

  const mine = await machineOf(db, 'u')
  id = await startCheckRun(db, 'u', 'acme', 'fake')
  expect(await runRow(db, id)).toMatchObject({ executor: 'machine', machineId: mine.id, state: 'queued' })
  expect(await onMachine(db, id)).toBe(true)
  // the run's pages say where it runs
  expect((await checkRunsOf(db, 'biz'))[0]).toMatchObject({ executor: 'machine', machine: { name: 'studio', platform: 'darwin' } })
})

test('a member’s run goes to their own machine too; with only offline machines it goes to the sandbox and says why', async () => {
  const { db } = await setUp()
  await machineOf(db, 'teammate', { secondsAgo: 10 * 60, name: 'laptop' })
  let id = await startCheckRun(db, 'teammate', 'acme', 'fake')
  const offline = await runRow(db, id)
  expect(offline).toMatchObject({ executor: 'fake', machineId: null })
  expect(offline.sandboxReason).toMatch(/^no machine of yours that runs checks is online \(laptop was last seen \d{4}-\d\d-\d\d \d\d:\d\d UTC\)/)
  expect((await checkRunsOf(db, 'biz'))[0]).toMatchObject({ sandboxReason: offline.sandboxReason })
  await db.delete(schema.checkRun)

  const members = await machineOf(db, 'teammate', { name: 'members' })
  id = await startCheckRun(db, 'teammate', 'acme', 'fake')
  expect(await runRow(db, id)).toMatchObject({ executor: 'machine', machineId: members.id, sandboxReason: null })
})

test('a member’s machine gets the run with no App token and no bypass secret: its log and failed cells say so', async () => {
  const { db } = await setUp()
  await db.insert(schema.installationRepo).values({ id: 51, installationId: 1, fullName: 'acme/www', private: true })
  await db.insert(schema.asset).values({ id: 'r', businessId: 'biz', slug: 'www', kind: 'repo', name: 'www', repoId: 51, repo: 'acme/www' })
  await setCheckBypass(db, new GithubApi('http://unused'), 'u', 'acme', 'a', 'acme-site-bypass-secret-0123456789')
  const members = await machineOf(db, 'teammate', { name: 'members' })
  const id = await startCheckRun(db, 'teammate', 'acme', 'fake', ['seo/titles', 'brand/icons'], ['acme-site', 'www'])
  const minted: string[] = []
  const token = Object.assign(async () => (minted.push('contents'), 'ghs_contents'), { packages: async () => (minted.push('packages'), 'ghs_packages') })
  const job = (await claimCheckRun(db, members, { token }))!
  // the runner reads with the member's own git and gh sign-in
  expect(job.ownCredentials).toBe(true)
  expect(minted).toEqual([])
  expect(job.request.githubToken).toBeUndefined()
  expect(job.request.packagesToken).toBeUndefined()
  expect(job.request.assets.find(a => a.id === 'acme-site')?.checkBypass).toBeUndefined()
  expect(JSON.stringify(job)).not.toMatch(/ghs_|acme-site-bypass-secret/)
  expect((await runRow(db, id)).bypassWithheld).toEqual(['acme-site'])

  await reportCheckRun(db, members, id, { from: 0, lines: [result('acme-site', 'seo/titles', 'fail'), result('acme-site', 'brand/icons', 'pass')] })
  const stored = new Map((await db.select().from(schema.result)).map(r => [r.item, r.evidence]))
  expect(stored.get('seo/titles')).toBe(`machine: fail\n${NO_BYPASS_ON_MEMBER}`)
  expect(stored.get('brand/icons')).toBe('machine: pass')

  await finishMachineRun(db, members, id, [{ asset: 'acme-site', exitCode: 0, stderr: 'checked' }])
  expect((await checkRunOf(db, 'biz', id))?.log).toBe(`${NO_BYPASS_ON_MEMBER}\nchecked`)
})

test('a heartbeat keeps only the capabilities this app knows; a runner that stops sending them stops getting check runs', async () => {
  const { db } = await setUp()
  const row = await machineOf(db, 'u', { capabilities: ['check', 'teleport'] })
  expect(row.capabilities).toEqual(['check'])
  await heartbeat(db, row, { profiles: [], checkouts: [] })
  expect((await db.select().from(schema.machine).where(eq(schema.machine.id, row.id)))[0]?.capabilities).toEqual([])
  expect((await runRow(db, await startCheckRun(db, 'u', 'acme', 'fake'))).executor).toBe('fake')
})

test('a run whose pack sources aren’t all trusted stays in the sandbox, even with a machine online', async () => {
  const { db, account } = await setUp()
  await machineOf(db, 'u')
  const item = {
    key: 'ext-pack/thing',
    id: 'thing',
    version: 1,
    title: 'Thing',
    applies_to: ['website'],
    category: 'legal',
    severity: 'must',
    check: { kind: 'http' },
  }
  await db.insert(schema.packSource).values({
    id: 'src',
    accountId: account,
    repo: 'someone/packs',
    sha: 'abc1234',
    private: false,
    packs: [{ id: 'ext-pack', version: 1, title: 'Ext', changelog: [], items: [item] }],
    readAt: new Date(),
  })
  await db.insert(schema.adoption).values({ accountId: account, pack: 'ext-pack' })
  const id = await startCheckRun(db, 'u', 'acme', 'fake')
  expect(await runRow(db, id)).toMatchObject({ executor: 'fake', sandboxReason: expect.stringContaining("pack sources that aren't trusted (someone/packs)") })
})

test('a nightly run always goes to the sandbox, even with an owner’s machine online', async () => {
  const { db } = await setUp()
  await machineOf(db, 'u')
  const id = await startNightlyRun(db, 'biz', 'fake', ['acme-site'])
  expect(await runRow(db, id)).toMatchObject({ executor: 'fake', machineId: null, trigger: 'nightly', startedBy: null, sandboxReason: NIGHTLY_ON_SANDBOX })
  expect(await onMachine(db, id)).toBe(false)
})

test('only the machine a run is bound to claims it, with the request, the run’s own tokens and bypass secret, never a deployment secret', async () => {
  const { db } = await setUp()
  await db.insert(schema.installationRepo).values({ id: 51, installationId: 1, fullName: 'acme/www', private: true })
  await db.insert(schema.asset).values({ id: 'r', businessId: 'biz', slug: 'www', kind: 'repo', name: 'www', repoId: 51, repo: 'acme/www' })
  await db.insert(schema.adoption).values({ accountId: (await db.select().from(schema.githubAccount))[0]!.id, pack: 'repo' })
  await setCheckBypass(db, new GithubApi('http://unused'), 'u', 'acme', 'a', 'acme-site-bypass-secret-0123456789')
  const mine = await machineOf(db, 'u')
  const other = await machineOf(db, 'stranger', { name: 'theirs' })
  const id = await startCheckRun(db, 'u', 'acme', 'fake')

  const asked: number[][] = []
  const token = Object.assign(async (_installation: number, repoIds: number[]) => (asked.push(repoIds), 'ghs_contents'), {
    packages: async () => 'ghs_packages',
  })
  expect(await claimCheckRun(db, other, { token })).toBeUndefined()
  const job = (await claimCheckRun(db, mine, { token }))!
  expect(job.id).toBe(id)
  // the App's packages token for the install; no PageSpeed key
  expect(job.request).toMatchObject({ runId: id, business: { id: 'acme' }, githubToken: 'ghs_contents', packagesToken: 'ghs_packages' })
  expect(job).not.toHaveProperty('psiKey')
  expect(asked).toEqual([[51]])
  expect(job.request.assets.find(a => a.id === 'acme-site')?.checkBypass).toBe('acme-site-bypass-secret-0123456789')
  expect(job.request.assets.find(a => a.id === 'www')?.checkBypass).toBeUndefined()
  expect(job.request.expected?.length).toBeGreaterThan(0)
  expect(await runRow(db, id)).toMatchObject({ state: 'running' })
  expect((await runRow(db, id)).startedAt).toBeInstanceOf(Date)
  // claimed once
  expect(await claimCheckRun(db, mine, { token })).toBeUndefined()
  await finishMachineRun(db, mine, id, [{ asset: 'acme-site', exitCode: 0, stderr: '' }])
  // a run that can't get its token fails with why, never left running
  const next = await startCheckRun(db, 'u', 'acme', 'fake')
  const refusing = async (): Promise<string> => Promise.reject(new Error('GitHub said no'))
  expect(await claimCheckRun(db, mine, { token: refusing })).toBeUndefined()
  expect(await runRow(db, next)).toMatchObject({ state: 'failed', error: expect.stringContaining('GitHub said no') })
})

test('a run whose starter is no longer an owner when their machine claims it goes on, without the bypass secrets', async () => {
  const { db } = await setUp()
  await setCheckBypass(db, new GithubApi('http://unused'), 'u', 'acme', 'a', 'acme-site-bypass-secret-0123456789')
  const mine = await machineOf(db, 'u')
  const id = await startCheckRun(db, 'u', 'acme', 'fake')
  await db.update(schema.membership).set({ role: 'member' }).where(eq(schema.membership.userId, 'u'))
  const minted: string[] = []
  const job = (await claimCheckRun(db, mine, { token: async () => (minted.push('contents'), 'ghs_contents') }))!
  expect(job).toMatchObject({ id, ownCredentials: true })
  expect(minted).toEqual([])
  expect(job.request.assets.find(a => a.id === 'acme-site')?.checkBypass).toBeUndefined()
  expect(await runRow(db, id)).toMatchObject({ state: 'running', bypassWithheld: ['acme-site'] })
})

test('a run whose starter left the account before their machine claims it fails, and nothing is handed over', async () => {
  const { db } = await setUp()
  await setCheckBypass(db, new GithubApi('http://unused'), 'u', 'acme', 'a', 'acme-site-bypass-secret-0123456789')
  const members = await machineOf(db, 'teammate', { name: 'members' })
  const id = await startCheckRun(db, 'teammate', 'acme', 'fake')
  await db.delete(schema.membership).where(eq(schema.membership.userId, 'teammate'))
  const minted: string[] = []
  expect(await claimCheckRun(db, members, { token: async () => (minted.push('contents'), 'ghs_contents') })).toBeUndefined()
  expect(minted).toEqual([])
  expect(await runRow(db, id)).toMatchObject({ state: 'failed', error: expect.stringContaining('your GitHub account is no longer a member of acme') })
})

test('a sandbox run’s error says why it went there, and names the usage limit until Vercel’s reset time on a 402', async () => {
  const { db } = await setUp()
  await machineOf(db, 'u', { secondsAgo: 10 * 60, name: 'studio' })
  const id = await startCheckRun(db, 'u', 'acme', 'sandbox')
  const reason = (await runRow(db, id)).sandboxReason!
  const refused =
    'Status code 402 is not ok: Hobby plan usage limit exceeded. Limit will be reset on 2027-01-01T00:00:00.000Z. Please upgrade to a Pro plan to continue using Vercel Sandbox.'
  await failRun(db, id, new Error(refused))
  const error = (await checkRunOf(db, 'biz', id))!.error!
  expect(error).toBe(`Vercel Sandbox is over its Hobby plan usage limit until 2027-01-01 00:00 UTC, and this run went there because ${reason}.\n${refused}`)
  // the run's own error is kept as it was
  expect((await runRow(db, id)).error).toBe(refused)

  const sandbox = (error: string | null, sandboxReason: string | null = null) => sandboxError({ executor: 'sandbox', error, sandboxReason })
  expect(sandbox('Status code 402 is not ok')).toStartWith(
    'Vercel Sandbox is over its Hobby plan usage limit until the limit resets (see the Vercel dashboard’s Usage page).\n',
  )
  expect(sandbox('chromium crashed', NIGHTLY_ON_SANDBOX)).toBe(`It ran in Vercel Sandbox because ${NIGHTLY_ON_SANDBOX}.\nchromium crashed`)
  expect(sandbox('chromium crashed')).toBe('chromium crashed')
  expect(sandbox(null, NIGHTLY_ON_SANDBOX)).toBeNull()
})

test('another error that speaks of a usage limit is never read as Vercel Sandbox’s, and a run elsewhere is left as it was', async () => {
  const claude = 'seo/titles: Claude usage limit reached; your limit resets at 5pm (2027-01-01T17:00:00Z)'
  // a sandbox run without a 402: only why it went there
  expect(sandboxError({ executor: 'sandbox', error: claude, sandboxReason: NIGHTLY_ON_SANDBOX })).toBe(
    `It ran in Vercel Sandbox because ${NIGHTLY_ON_SANDBOX}.\n${claude}`,
  )
  // a run on a machine, or made up locally: as it was, even with a reason stored
  expect(sandboxError({ executor: 'machine', error: claude, sandboxReason: null })).toBe(claude)
  expect(sandboxError({ executor: 'fake', error: `Status code 402 is not ok: ${claude}`, sandboxReason: NIGHTLY_ON_SANDBOX })).toBe(
    `Status code 402 is not ok: ${claude}`,
  )
})

test('reports store the results of the run’s own cells once, other lines are dropped, and a run that ended says stop', async () => {
  const { db } = await setUp()
  const mine = await machineOf(db, 'u')
  const other = await machineOf(db, 'stranger', { name: 'theirs' })
  const id = await startCheckRun(db, 'u', 'acme', 'fake', ['seo/titles'], ['acme-site'])
  await claimCheckRun(db, mine, {})

  const lines = [
    result('acme-site', 'seo/titles', 'fail'),
    // not a cell of this run: another item, another asset
    result('acme-site', 'brand/icons'),
    result('elsewhere', 'seo/titles'),
    'not json at all',
    JSON.stringify({ type: 'progress', done: 1 }),
  ]
  await expect(reportCheckRun(db, other, id, { from: 0, lines })).rejects.toBeInstanceOf(CheckRunRefused)
  expect(await reportCheckRun(db, mine, id, { from: 0, lines })).toEqual({ stop: false })
  // the same report again (its answer was lost): refused with where the app is, nothing stored twice
  const resent = await reportCheckRun(db, mine, id, { from: 0, lines }).catch((error: unknown) => error)
  expect(resent).toBeInstanceOf(CheckReportOutOfStep)
  expect((resent as CheckReportOutOfStep).reported).toBe(5)
  await expect(reportCheckRun(db, mine, id, { from: 7, lines: [] })).rejects.toBeInstanceOf(CheckReportOutOfStep)
  const stored = await db.select().from(schema.result)
  expect(stored.map(r => [r.assetId, r.item, r.state])).toEqual([['a', 'seo/titles', 'fail']])
  expect((await runRow(db, id)).reported).toBe(5)
  await expect(reportCheckRun(db, mine, id, { from: 5, lines: Array.from({ length: 501 }, () => 'x') })).rejects.toBeInstanceOf(CheckRunRefused)

  await expect(finishMachineRun(db, other, id, [])).rejects.toBeInstanceOf(CheckRunRefused)
  await finishMachineRun(db, mine, id, [{ asset: 'acme-site', exitCode: 1, stderr: 'warming up\nchromium crashed' }])
  expect(await checkRunOf(db, 'biz', id)).toMatchObject({ state: 'done', error: 'chromium crashed', counts: { fail: 1 } })
  expect(await reportCheckRun(db, mine, id, { from: 5, lines: [result('acme-site', 'seo/titles')] })).toEqual({ stop: true })
  expect(await db.select().from(schema.result)).toHaveLength(1)
})

test('a report whose results fail to store counts none of its lines; sent again, they are stored', async () => {
  const { db } = await setUp()
  const mine = await machineOf(db, 'u')
  const id = await startCheckRun(db, 'u', 'acme', 'fake', ['seo/titles'], ['acme-site'])
  await claimCheckRun(db, mine, {})
  const lines = ['a log line', result('acme-site', 'seo/titles', 'fail')]
  const broken = async () => Promise.reject(new Error('the database went away'))
  await expect(reportCheckRun(db, mine, id, { from: 0, lines }, new Date(), broken)).rejects.toThrow('the database went away')
  expect((await runRow(db, id)).reported).toBe(0)
  expect(await db.select().from(schema.result)).toHaveLength(0)
  expect(await reportCheckRun(db, mine, id, { from: 0, lines })).toEqual({ stop: false })
  expect((await runRow(db, id)).reported).toBe(2)
  expect((await db.select().from(schema.result)).map(r => r.state)).toEqual(['fail'])
})

test('a sweep doesn’t fail a run its runner claimed or reported on after the sweep read it', async () => {
  const { db } = await setUp()
  const mine = await machineOf(db, 'u')
  const id = await startCheckRun(db, 'u', 'acme', 'fake')
  // the sweep read it queued; the runner claims it before the sweep writes
  await claimCheckRun(db, mine, {})
  await failRun(db, id, NOT_CLAIMED, { state: 'queued', lastReportAt: null })
  expect((await runRow(db, id)).state).toBe('running')
  // the sweep read it quiet; a report lands before the sweep writes
  const read = await runRow(db, id)
  await reportCheckRun(db, mine, id, { from: 0, lines: [] }, new Date(Date.now() + 1000))
  await failRun(db, id, STOPPED_REPORTING, { state: 'running', lastReportAt: read.lastReportAt })
  expect((await runRow(db, id)).state).toBe('running')
  // as it was read: failed
  await failRun(db, id, STOPPED_REPORTING, { state: 'running', lastReportAt: (await runRow(db, id)).lastReportAt })
  expect(await runRow(db, id)).toMatchObject({ state: 'failed', error: STOPPED_REPORTING })
})

test('a run that stored nothing and exited badly fails, naming each asset', async () => {
  const { db } = await setUp()
  await db.insert(schema.asset).values({ id: 'b', businessId: 'biz', slug: 'shop', kind: 'website', name: 'shop', url: 'https://shop.acme.com' })
  const mine = await machineOf(db, 'u')
  const id = await startCheckRun(db, 'u', 'acme', 'fake')
  await claimCheckRun(db, mine, {})
  await finishMachineRun(db, mine, id, [
    { asset: 'acme-site', exitCode: 1, error: 'it ran out of time', stderr: '' },
    { asset: 'shop', exitCode: 0, stderr: '' },
  ])
  expect(await runRow(db, id)).toMatchObject({ state: 'failed', error: 'acme-site: it ran out of time' })
})

test('a queued run its machine doesn’t pick up fails with what to do; one queued behind the machine’s other run waits', async () => {
  const { db } = await setUp()
  await db.insert(schema.business).values({ id: 'biz2', accountId: (await db.select().from(schema.githubAccount))[0]!.id, slug: 'shop', name: 'shop' })
  await db.insert(schema.asset).values({ id: 'b', businessId: 'biz2', slug: 'shop-site', kind: 'website', name: 'shop', url: 'https://shop.acme.com' })
  const mine = await machineOf(db, 'u')
  const first = await startCheckRun(db, 'u', 'acme', 'fake')
  const second = await startCheckRun(db, 'u', 'shop', 'fake')
  await claimCheckRun(db, mine, {})
  const later = Date.now() + CHECK_CLAIM_MS + 1000
  // the machine is busy with the first (it reported just now): the second waits for it
  await heartbeat(db, mine, { profiles: [], checkouts: [], capabilities: ['check'] }, new Date(later - 1000))
  await reportCheckRun(db, mine, first, { from: 0, lines: [] }, new Date(later - 1000))
  await failStale(db, undefined, later)
  expect((await runRow(db, second)).state).toBe('queued')

  // the machine went quiet: the running one stopped reporting, the queued one wasn't picked up
  const quiet = later + 3 * 60_000
  await failStale(db, undefined, quiet)
  expect(await runRow(db, first)).toMatchObject({ state: 'failed', error: STOPPED_REPORTING })
  expect(await runRow(db, second)).toMatchObject({ state: 'failed', error: NOT_CLAIMED })
})

test('a queued run on a machine that is online but takes nothing for minutes fails too', async () => {
  const { db } = await setUp()
  const mine = await machineOf(db, 'u')
  const id = await startCheckRun(db, 'u', 'acme', 'fake')
  const later = Date.now() + CHECK_CLAIM_MS + 1000
  await heartbeat(db, mine, { profiles: [], checkouts: [], capabilities: ['check'] }, new Date(later - 1000))
  await failStale(db, undefined, Date.now() + 60_000)
  expect((await runRow(db, id)).state).toBe('queued')
  await failStale(db, undefined, later)
  expect(await runRow(db, id)).toMatchObject({ state: 'failed', error: NOT_CLAIMED })
})
