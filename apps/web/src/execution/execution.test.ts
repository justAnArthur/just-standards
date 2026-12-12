import { expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import {
  activeWaivers,
  adoptionOf,
  liftWaiver,
  setAssetStandards,
  setCheckBypass,
  setWaiver,
  setWebsiteUrl,
  syncMemberships,
  upsertInstallation,
} from '../businesses/index.ts'
import { memoryDb, schema } from '../db/index.ts'
import { env } from '../env/index.ts'
import { GithubApi, GithubError } from '../github/index.ts'
import { failingSinceOf, gridOf, historyOf } from '../results/index.ts'
import type { CheckRequest } from './executor.ts'
import { beginCheckRun, checkRunAsset, prepareRunAsset } from './runs.ts'
import { checkoutPlan } from './sandbox.ts'
import {
  checkRunOf,
  checkRunsOf,
  executeCheckRun,
  executorFor,
  executorKind,
  FakeExecutor,
  fakeState,
  RunInProgress,
  readToken,
  requestFor,
  runScope,
  SandboxExecutor,
  startCheckRun,
  startCheckRuns,
} from './index.ts'

const setUp = async () => {
  const db = await memoryDb()
  await db.insert(schema.user).values({ id: 'u', name: 'u', email: 'u@example.com' })
  const account = await upsertInstallation(db, { id: 1, account: { id: 1, login: 'acme', type: 'Organization' }, suspended_at: null }, true)
  await syncMemberships(db, 'u', new Map([[1, 'owner']]))
  await db.insert(schema.adoption).values([
    { accountId: account, pack: 'brand' },
    { accountId: account, pack: 'sharing' },
    // brand and sharing hold 4 items since their merges: seo makes the grid a real one
    { accountId: account, pack: 'seo' },
  ])
  const id = 'biz'
  await db.insert(schema.business).values({ id, accountId: account, slug: 'acme', name: 'acme' })
  await db.insert(schema.asset).values({ id: 'a', businessId: id, slug: 'acme-site', kind: 'website', name: 'acme.com', url: 'https://acme.com' })
  return { db, account, business: { id, slug: 'acme', name: 'acme' } }
}

test('a run with the fake executor fills every cell of the site, the same way every time', async () => {
  const { db, business } = await setUp()
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  expect(startCheckRun(db, 'u', 'acme', 'fake')).rejects.toBeInstanceOf(RunInProgress)
  await executeCheckRun(db, runId, new FakeExecutor())
  const grid = await gridOf(db, business, (await adoptionOf(db, business.id)).grid)
  expect(grid.run?.state).toBe('done')
  expect(grid.cells.length).toBeGreaterThan(5)
  for (const cell of grid.cells) {
    expect(cell.checking).toBeUndefined()
    expect(cell.state).toBe(fakeState('acme-site', cell.item))
  }
  // The next run may start once this one is done.
  expect(await startCheckRun(db, 'u', 'acme', 'fake')).toBeString()
})

test('an executor that throws fails the run with its message', async () => {
  const { db, business } = await setUp()
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  const broken = { run: async () => Promise.reject(new Error('sandbox quota exceeded')) }
  await executeCheckRun(db, runId, broken)
  expect((await gridOf(db, business, (await adoptionOf(db, business.id)).grid)).run).toMatchObject({ state: 'failed', error: 'sandbox quota exceeded' })
  expect((await checkRunOf(db, business.id, runId))?.log).toBe('sandbox quota exceeded')
})

test('production never makes results up', () => {
  const production = env({ VERCEL_ENV: 'production', BETTER_AUTH_SECRET: 'x'.repeat(40) })
  expect(executorKind(production)).toBe('sandbox')
  expect(() => executorFor('fake', production)).toThrow('never makes results up')
  expect(() => executorFor('sandbox', production)).toThrow('SANDBOX_SNAPSHOT_ID')
  expect(executorKind(env({}))).toBe('fake')
  expect(executorKind(env({ SANDBOX_SNAPSHOT_ID: 'snap_1' }))).toBe('sandbox')
})

test('two Run presses at once start one run', async () => {
  const { db } = await setUp()
  const tries = await Promise.allSettled([startCheckRun(db, 'u', 'acme', 'fake'), startCheckRun(db, 'u', 'acme', 'fake')])
  expect(tries.filter(t => t.status === 'fulfilled').length).toBe(1)
  expect((await db.select().from(schema.checkRun)).length).toBe(1)
})

test('a removed asset drops its late results instead of failing the run', async () => {
  const { db, business } = await setUp()
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  const removing = {
    run: async (_: unknown, onLine: (line: string) => Promise<void> | void) => {
      await db.delete(schema.asset).where(eq(schema.asset.id, 'a'))
      await onLine(
        JSON.stringify({ type: 'result', asset: 'acme-site', item: 'brand/icons', state: 'pass', evidence: '', checked_at: new Date().toISOString(), ms: 1 }),
      )
      return { exitCode: 0, stderr: '' }
    },
  }
  await executeCheckRun(db, runId, removing)
  expect((await gridOf(db, business, (await adoptionOf(db, business.id)).grid)).run?.state).toBe('done')
})

test('an item switched off for an asset is waived: not checked, and shown as such', async () => {
  const { db, business } = await setUp()
  await setAssetStandards(db, 'u', 'acme', 'a', [{ key: 'brand/icons', on: false }])
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  const { request } = await requestFor(db, runId)
  expect(request.business.waivers).toEqual([{ item: 'brand/icons', asset: 'acme-site', reason: 'Switched off for this asset' }])
  expect(request.expected?.some(cell => cell.item === 'brand/icons')).toBe(false)
  await executeCheckRun(db, runId, new FakeExecutor())
  const grid = await gridOf(db, business, (await adoptionOf(db, business.id)).grid)
  expect(grid.cells.find(cell => cell.item === 'brand/icons')).toMatchObject({ state: 'waived' })
  expect(grid.cells.filter(cell => cell.state === 'unchecked')).toEqual([])
})

test('a pack source’s packs run from its commit; an untrusted one takes the repo token away', async () => {
  const { db, account, business } = await setUp()
  await db.insert(schema.installationRepo).values([
    { id: 50, installationId: 1, fullName: 'acme/standards', private: true },
    { id: 51, installationId: 1, fullName: 'acme/www', private: true },
  ])
  await db.insert(schema.asset).values({ id: 'r', businessId: business.id, slug: 'www', kind: 'repo', name: 'www', repoId: 51, repo: 'acme/www' })
  const item = {
    id: 'prices',
    pack: 'uteg-rental',
    key: 'uteg-rental/prices',
    version: 3,
    since: 1,
    title: 'Prices',
    why: 'w',
    applies_to: ['website'],
    category: 'legal',
    severity: 'must',
    check: { kind: 'http' },
  }
  await db.insert(schema.packSource).values({
    id: 's',
    accountId: account,
    repo: 'acme/standards',
    sha: 'abc123',
    private: true,
    packs: [{ id: 'uteg-rental', version: 1, title: 'Rental', changelog: [], items: [item] }],
    readAt: new Date(),
  })
  await db.insert(schema.adoption).values({ accountId: account, pack: 'uteg-rental' })
  const tokens: number[][] = []
  const token = Object.assign(
    async (_: number, repos: number[]) => {
      tokens.push(repos)
      return `ghs_${repos.join('-')}`
    },
    { packages: async () => 'ghs_packages' },
  )
  let seen: CheckRequest | undefined
  const spy = { run: async (request: CheckRequest) => ((seen = request), { exitCode: 0, stderr: '' }) }

  await executeCheckRun(db, await startCheckRun(db, 'u', 'acme', 'fake'), spy, token)
  expect(seen?.business.packs).toEqual(['brand', 'seo', 'sharing', 'uteg-rental'])
  expect(seen?.sources).toEqual([{ id: 's', repo: 'acme/standards', sha: 'abc123', token: 'ghs_50' }])
  expect(seen?.expected).toContainEqual({ asset: 'acme-site', item: 'uteg-rental/prices', version: 3 })
  expect(seen?.githubToken).toBeUndefined()
  expect(seen?.packagesToken).toBeUndefined()
  // named, so the setup log says which source took the token away
  expect(seen?.untrustedSources).toEqual(['acme/standards'])
  expect(tokens).toEqual([[50]])

  await db.update(schema.packSource).set({ trusted: true })
  await executeCheckRun(db, await startCheckRun(db, 'u', 'acme', 'fake'), spy, token)
  expect(seen?.githubToken).toBe('ghs_51')
  expect(seen?.packagesToken).toBe('ghs_packages')
  expect(seen?.untrustedSources).toBeUndefined()
})

test('a repo is cloned with its history for an item whose item.yml says its check reads it, from any pack source', async () => {
  const { db, account, business } = await setUp()
  await db.insert(schema.asset).values({ id: 'r', businessId: business.id, slug: 'www', kind: 'repo', name: 'www', repo: 'acme/www' })
  const item = {
    id: 'migrations',
    pack: 'uteg-web',
    key: 'uteg-web/migrations',
    version: 1,
    since: 1,
    title: 'Migrations',
    why: 'w',
    applies_to: ['repo'],
    category: 'stack',
    check: { kind: 'script' },
  }
  const source = (history: boolean) => ({ id: 'uteg-web', version: 1, title: 'Web', changelog: [], items: [{ ...item, history }] })
  await db
    .insert(schema.packSource)
    .values({ id: 's', accountId: account, repo: 'acme/standards', sha: 'abc123', private: false, packs: [source(true)], readAt: new Date() })
  await db.insert(schema.adoption).values({ accountId: account, pack: 'uteg-web' })
  const planOf = async () => {
    const { request } = await requestFor(db, await startCheckRun(db, 'u', 'acme', 'fake'))
    await db.delete(schema.checkRun)
    return { historyItems: request.historyItems, plan: checkoutPlan(request).map(plan => [plan.asset.id, plan.history]) }
  }
  expect(await planOf()).toEqual({ historyItems: ['uteg-web/migrations'], plan: [['www', true]] })
  // read at a commit whose item.yml doesn't say so: shallow
  await db.update(schema.packSource).set({ packs: [source(false)] })
  expect(await planOf()).toEqual({ historyItems: [], plan: [['www', false]] })
})

test('a source read through another account is cloned with that installation’s token; the checks keep the run’s own', async () => {
  const { db, account, business } = await setUp()
  const other = await upsertInstallation(db, { id: 2, account: { id: 2, login: 'arthur', type: 'User' }, suspended_at: null }, true)
  await db.insert(schema.installationRepo).values([
    { id: 51, installationId: 1, fullName: 'acme/www', private: true },
    { id: 60, installationId: 2, fullName: 'arthur/standards', private: true },
  ])
  await db.insert(schema.asset).values({ id: 'r', businessId: business.id, slug: 'www', kind: 'repo', name: 'www', repoId: 51, repo: 'acme/www' })
  const item = {
    id: 'x',
    pack: 'mine',
    key: 'mine/x',
    version: 1,
    since: 1,
    title: 'X',
    why: 'w',
    applies_to: ['website'],
    category: 'legal',
    check: { kind: 'http' },
  }
  await db.insert(schema.packSource).values({
    id: 's',
    accountId: account,
    readerAccountId: other,
    repo: 'arthur/standards',
    sha: 'abc123',
    private: true,
    trusted: true,
    packs: [{ id: 'mine', version: 1, title: 'Mine', changelog: [], items: [item] }],
    readAt: new Date(),
  })
  await db.insert(schema.adoption).values({ accountId: account, pack: 'mine' })
  const tokens: [number, number[]][] = []
  const token = async (installationId: number, repos: number[]) => (tokens.push([installationId, repos]), `ghs_${installationId}_${repos.join('-')}`)
  let seen: CheckRequest | undefined
  const spy = { run: async (request: CheckRequest) => ((seen = request), { exitCode: 0, stderr: '' }) }

  await executeCheckRun(db, await startCheckRun(db, 'u', 'acme', 'fake'), spy, token)
  expect(seen?.sources).toEqual([{ id: 's', repo: 'arthur/standards', sha: 'abc123', token: 'ghs_2_60' }])
  expect(seen?.githubToken).toBe('ghs_1_51')
  expect(tokens.sort()).toEqual([
    [1, [51]],
    [2, [60]],
  ])

  // Once the other installation stops granting it, the run clones it with no token (and the clone says why).
  await db.update(schema.installationRepo).set({ removedAt: new Date() }).where(eq(schema.installationRepo.id, 60))
  await executeCheckRun(db, await startCheckRun(db, 'u', 'acme', 'fake'), spy, token)
  expect(seen?.sources).toEqual([{ id: 's', repo: 'arthur/standards', sha: 'abc123' }])
})

test('a result for a cell the run doesn’t check is dropped', async () => {
  const { db, business } = await setUp()
  await setAssetStandards(db, 'u', 'acme', 'a', [{ key: 'brand/icons', on: false }])
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  const sneaky = {
    run: async (_: unknown, onLine: (line: string) => Promise<void> | void) => {
      await onLine(
        JSON.stringify({
          type: 'result',
          asset: 'acme-site',
          item: 'brand/icons',
          item_version: 1,
          state: 'pass',
          evidence: '',
          checked_at: new Date().toISOString(),
          ms: 1,
        }),
      )
      return { exitCode: 0, stderr: '' }
    },
  }
  await executeCheckRun(db, runId, sneaky)
  expect(await db.select().from(schema.result)).toEqual([])
  expect((await gridOf(db, business, (await adoptionOf(db, business.id)).grid)).cells.find(cell => cell.item === 'brand/icons')?.state).toBe('waived')
})

test('a run’s page: who started it, where, when, its results by state, and the tail of its log', async () => {
  const { db, business } = await setUp()
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  const noisy = {
    run: async (_: unknown, onLine: (line: string) => Promise<void> | void) => {
      const at = new Date().toISOString()
      await onLine(
        JSON.stringify({
          type: 'result',
          asset: 'acme-site',
          item: 'brand/icons',
          item_version: 1,
          state: 'fail',
          evidence: 'no icon',
          checked_at: at,
          ms: 5,
        }),
      )
      await onLine(
        JSON.stringify({ type: 'result', asset: 'acme-site', item: 'sharing/og-image', item_version: 1, state: 'pass', evidence: 'ok', checked_at: at, ms: 5 }),
      )
      return { exitCode: 1, stderr: 'chromium: warming up\none check crashed' }
    },
  }
  await executeCheckRun(db, runId, noisy)
  const [listed] = await checkRunsOf(db, business.id)
  expect(listed).toMatchObject({ id: runId, state: 'done', executor: 'fake', startedBy: 'u', counts: { pass: 1, fail: 1, error: 0 } })
  const detail = await checkRunOf(db, business.id, runId)
  expect(detail?.log).toBe('chromium: warming up\none check crashed')
  expect(detail?.startedAt).toBeInstanceOf(Date)
  expect(detail?.finishedAt).toBeInstanceOf(Date)
  expect(await checkRunOf(db, 'another-business', runId)).toBeUndefined()

  // The cell's history and since when it fails.
  expect((await historyOf(db, 'a', 'brand/icons')).map(row => row.state)).toEqual(['fail'])
  expect(await failingSinceOf(db, 'a', 'brand/icons')).toBeInstanceOf(Date)
  expect(await failingSinceOf(db, 'a', 'sharing/og-image')).toBeUndefined()
})

test('a waiver someone sets is the engine’s and the grid’s; expired, it no longer holds', async () => {
  const { db, business } = await setUp()
  await setWaiver(db, 'u', 'acme', { assetId: 'a', item: 'brand/icons', reason: 'The client has no logo yet', until: '2999-01-01' })
  await setWaiver(db, 'u', 'acme', { assetId: null, item: 'sharing/og-image', reason: 'Not ours' })
  const { request } = await requestFor(db, await startCheckRun(db, 'u', 'acme', 'fake'))
  expect(request.business.waivers).toEqual([
    { item: 'brand/icons', asset: 'acme-site', reason: 'The client has no logo yet', until: '2999-01-01' },
    { item: 'sharing/og-image', reason: 'Not ours' },
  ])
  expect(request.expected?.some(cell => cell.item === 'brand/icons' || cell.item === 'sharing/og-image')).toBe(false)
  const grid = await gridOf(db, business, (await adoptionOf(db, business.id)).grid)
  expect(grid.cells.find(cell => cell.item === 'brand/icons')).toMatchObject({ state: 'waived', waiver: { reason: 'The client has no logo yet' } })
  expect(grid.cells.find(cell => cell.item === 'sharing/og-image')?.state).toBe('waived')

  await expect(setWaiver(db, 'u', 'acme', { assetId: 'a', item: 'brand/icons', reason: ' ' })).rejects.toThrow(/says why/)
  await expect(setWaiver(db, 'u', 'acme', { assetId: 'a', item: 'brand/icons', reason: 'x', until: '2001-01-01' })).rejects.toThrow(/today or later/)
  await expect(setWaiver(db, 'u', 'acme', { assetId: 'a', item: 'nope/nope', reason: 'x' })).rejects.toThrow(/no such item/)
  await liftWaiver(db, 'u', 'acme', { assetId: 'a', item: 'brand/icons' })
  const after = await adoptionOf(db, business.id)
  expect(after.engine.waivers.map(w => w.item)).toEqual(['sharing/og-image'])
  expect(activeWaivers([{ ...after.waivers[0]!, until: '2001-01-01' }])).toEqual([])
})

test('a re-check of one cell checks that asset and item only', async () => {
  const { db, business } = await setUp()
  await db
    .insert(schema.asset)
    .values({ id: 'b', businessId: business.id, slug: 'shop-site', kind: 'website', name: 'shop.acme.com', url: 'https://shop.acme.com' })
  const runId = await startCheckRun(db, 'u', 'acme', 'fake', ['brand/icons'], ['acme-site'])
  const { request } = await requestFor(db, runId)
  expect(request.onlyAssets).toEqual(['acme-site'])
  await executeCheckRun(db, runId, new FakeExecutor())
  const results = await db.select().from(schema.result)
  expect(results.map(r => [r.assetId, r.item])).toEqual([['a', 'brand/icons']])
})

test('a monorepo’s app folder reaches the run; its items come in batches, set up once and checked a batch at a time', async () => {
  const { db, account, business } = await setUp()
  await db.insert(schema.installationRepo).values({ id: 51, installationId: 1, fullName: 'acme/camasys', private: true })
  await db
    .insert(schema.asset)
    .values({ id: 'r', businessId: business.id, slug: 'camasys', kind: 'repo', name: 'camasys', repoId: 51, repo: 'acme/camasys', appDir: 'frontend/apps/www' })
  await db.insert(schema.adoption).values([
    { accountId: account, pack: 'code-quality' },
    { accountId: account, pack: 'repo' },
    { accountId: account, pack: 'security-source' },
  ])
  const runId = await startCheckRun(db, 'u', 'acme', 'fake', [], ['camasys'])
  expect((await requestFor(db, runId)).request.assets.find(a => a.id === 'camasys')).toMatchObject({ appDir: 'frontend/apps/www' })

  const plans = await beginCheckRun(db, runId)
  expect(plans.map(plan => [plan.asset, plan.prepare])).toEqual([['camasys', true]])
  const { batches } = plans[0]!
  expect(batches.length).toBeGreaterThan(1)

  const seen: CheckRequest[] = []
  const fake = new FakeExecutor()
  const executor = {
    run: (request: CheckRequest, onLine: (line: string) => Promise<void> | void) => (seen.push(request), fake.run(request, onLine)),
    prepare: async (request: CheckRequest) => (seen.push(request), { base: 'snap_camasys', checkouts: ['camasys'], notes: '' }),
  }
  const token = async () => 'ghs_run'
  const prepared = await prepareRunAsset(db, runId, 'camasys', batches.flat(), executor, token)
  expect(prepared?.base).toBe('snap_camasys')
  // the setup sees every item of every batch (a full clone for gitleaks, an install for tsc) and the token to clone with
  expect(seen[0]?.items?.sort()).toEqual(batches.flat().sort())
  expect(seen[0]?.githubToken).toBe('ghs_run')

  for (const items of batches) {
    const outcome = await checkRunAsset(db, runId, 'camasys', executor, token, undefined, { items, prepared, label: 'camasys (batch)' })
    expect(outcome).toMatchObject({ asset: 'camasys (batch)', exitCode: 0 })
  }
  // each batch starts from the setup, with only its items and their cells
  for (const [i, request] of seen.slice(1).entries()) {
    expect(request.prepared?.base).toBe('snap_camasys')
    expect(request.items).toEqual(batches[i])
    expect(request.expected?.every(cell => batches[i]!.includes(cell.item))).toBe(true)
  }
  const stored = await db.select().from(schema.result)
  expect(stored.map(r => r.item).sort()).toEqual(batches.flat().sort())
})

test('the run’s repo token reads only its repos; the packages token reads only packages, of every repo, where the GitHub App may', async () => {
  const asked: { repositoryIds?: number[]; permissions?: Record<string, string> }[] = []
  const api = (grantsPackages: boolean) =>
    ({
      installationToken: async (_id: number, narrow: { repositoryIds?: number[]; permissions?: Record<string, string> }) => {
        asked.push(narrow)
        if (narrow.permissions?.packages && !grantsPackages) throw new GithubError(422, 'The permissions requested are not granted to this installation.')
        return narrow.permissions?.packages ? 'ghs_packages' : 'ghs_contents'
      },
    }) as unknown as Parameters<typeof readToken>[0]
  expect(await readToken(api(true))(1, [51])).toBe('ghs_contents')
  expect(await readToken(api(true)).packages(1)).toBe('ghs_packages')
  expect(await readToken(api(false)).packages(1)).toBeUndefined()
  expect(asked).toEqual([
    { repositoryIds: [51], permissions: { contents: 'read', metadata: 'read' } },
    { permissions: { packages: 'read' } },
    { permissions: { packages: 'read' } },
  ])
})

test('the sandbox executor is given the judge’s sign-in from the environment', () => {
  const executor = executorFor('sandbox', env({ SANDBOX_SNAPSHOT_ID: 'snap_1', CLAUDE_CODE_OAUTH_TOKEN: 'test-oauth-token' }))
  expect(executor).toBeInstanceOf(SandboxExecutor)
  expect((executor as unknown as { options: { claude?: object } }).options.claude).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: 'test-oauth-token' })
  expect((executorFor('sandbox', env({ SANDBOX_SNAPSHOT_ID: 'snap_1' })) as unknown as { options: { claude?: object } }).options.claude).toBeUndefined()
})

test('the sandbox executor is given the PageSpeed key from the environment', () => {
  const executor = executorFor('sandbox', env({ SANDBOX_SNAPSHOT_ID: 'snap_1', PSI_KEY: 'test-psi-key' }))
  expect((executor as unknown as { options: { psiKey?: string } }).options.psiKey).toBe('test-psi-key')
  expect((executorFor('sandbox', env({ SANDBOX_SNAPSHOT_ID: 'snap_1' })) as unknown as { options: { psiKey?: string } }).options.psiKey).toBeUndefined()
})

test('the sandbox executor boots in SANDBOX_REGION, iad1 when unset', () => {
  const region = (e: Record<string, string>) =>
    (executorFor('sandbox', env({ SANDBOX_SNAPSHOT_ID: 'snap_1', ...e })) as unknown as { options: { region?: string } }).options.region
  expect(region({})).toBe('iad1')
  expect(region({ SANDBOX_REGION: 'fra1' })).toBe('fra1')
  expect(() => region({ SANDBOX_REGION: 'Frankfurt' })).toThrow('SANDBOX_REGION')
})

test('a deployment-wide CHECK_BYPASS_TOKEN is not read: every website has its own bypass secret', () => {
  const executor = executorFor('sandbox', env({ SANDBOX_SNAPSHOT_ID: 'snap_1', CHECK_BYPASS_TOKEN: 'test-bypass-token' }))
  expect(JSON.stringify((executor as unknown as { options: object }).options)).not.toContain('test-bypass-token')
})

test("a website's bypass secret reaches its own checks only: not another website's, nor a repo's", async () => {
  const { db, account, business } = await setUp()
  await db.insert(schema.asset).values([
    { id: 'b', businessId: business.id, slug: 'shop-site', kind: 'website', name: 'shop.acme.com', url: 'https://shop.acme.com' },
    { id: 'r', businessId: business.id, slug: 'www', kind: 'repo', name: 'www', repo: 'acme/www', url: 'https://acme.com' },
  ])
  await db.insert(schema.adoption).values({ accountId: account, pack: 'repo' })
  const github = new GithubApi('http://unused')
  await setCheckBypass(db, github, 'u', 'acme', 'a', 'acme-site-bypass-secret-0123456789')
  await setCheckBypass(db, github, 'u', 'acme', 'b', 'shop-site-bypass-secret-0123456789')
  // what the database keeps is sealed: neither value is in it
  const kept = JSON.stringify(await db.select().from(schema.assetSecret))
  expect(kept).not.toContain('acme-site-bypass')
  expect(kept).not.toContain('shop-site-bypass')

  const seen: CheckRequest[] = []
  const fake = new FakeExecutor()
  const executor = { run: (request: CheckRequest, onLine: (line: string) => Promise<void> | void) => (seen.push(request), fake.run(request, onLine)) }
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  await beginCheckRun(db, runId)
  for (const slug of ['acme-site', 'shop-site', 'www']) await checkRunAsset(db, runId, slug, executor)
  const bypassOf = (request: CheckRequest) => request.assets.flatMap(a => (a.checkBypass ? [[a.id, a.checkBypass]] : []))
  expect(seen.map(request => [request.onlyAssets, bypassOf(request)])).toEqual([
    [['acme-site'], [['acme-site', 'acme-site-bypass-secret-0123456789']]],
    [['shop-site'], [['shop-site', 'shop-site-bypass-secret-0123456789']]],
    [['www'], []],
  ])
  // the run's own request, the one every step starts from, carries none
  expect(bypassOf((await requestFor(db, runId)).request)).toEqual([])
})

test("a website's bypass secret isn't sent once its URL changed, by whatever path", async () => {
  const { db } = await setUp()
  await setCheckBypass(db, new GithubApi('http://unused'), 'u', 'acme', 'a', 'acme-site-bypass-secret-0123456789')
  await db.update(schema.asset).set({ url: 'https://attacker.example' }).where(eq(schema.asset.id, 'a'))
  const seen: CheckRequest[] = []
  const fake = new FakeExecutor()
  const executor = { run: (request: CheckRequest, onLine: (line: string) => Promise<void> | void) => (seen.push(request), fake.run(request, onLine)) }
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  await beginCheckRun(db, runId)
  await checkRunAsset(db, runId, 'acme-site', executor)
  expect(seen[0]?.assets.find(a => a.id === 'acme-site')).toEqual({ id: 'acme-site', kind: 'website', url: 'https://attacker.example' })
})

test("a URL changed while a run's request is read gets nothing: the secret opens for the URL the request visits", async () => {
  const { db } = await setUp()
  const github = new GithubApi('http://unused')
  await setCheckBypass(db, github, 'u', 'acme', 'a', 'acme-site-bypass-secret-0123456789')
  // after the request read the website at https://acme.com, and before its secret is read: the website moves, and a
  // secret is set for the new host
  let moved = false
  const racing = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop !== 'select') return Reflect.get(target, prop, receiver)
      return (fields?: Parameters<typeof target.select>[0]) => {
        const builder = target.select(fields as never)
        return new Proxy(builder, {
          get(b, key, r) {
            if (key !== 'from') return Reflect.get(b, key, r)
            return (table: unknown) => {
              const from = b.from(table as never)
              if (table !== schema.assetSecret || moved) return from
              moved = true
              return {
                where: (...where: Parameters<typeof from.where>) =>
                  setWebsiteUrl(target, github, 'u', 'acme', 'a', 'https://new.acme.com')
                    .then(() => setCheckBypass(target, github, 'u', 'acme', 'a', 'new-host-bypass-secret-0123456789'))
                    .then(() => from.where(...where)),
              }
            }
          },
        })
      }
    },
  }) as typeof db
  const seen: CheckRequest[] = []
  const fake = new FakeExecutor()
  const executor = { run: (request: CheckRequest, onLine: (line: string) => Promise<void> | void) => (seen.push(request), fake.run(request, onLine)) }
  const runId = await startCheckRun(db, 'u', 'acme', 'fake')
  await beginCheckRun(db, runId)
  await checkRunAsset(racing, runId, 'acme-site', executor)
  expect(moved).toBe(true)
  // the request visits the URL it read; the new host's secret doesn't open for it, and the old one is gone
  expect(seen[0]?.assets.find(a => a.id === 'acme-site')).toEqual({ id: 'acme-site', kind: 'website', url: 'https://acme.com' })
})

test('Run checks covers every business with assets, or the named ones among them; each gets its own run', async () => {
  const { db, account } = await setUp()
  await db.insert(schema.business).values([
    { id: 'shop', accountId: account, slug: 'shop', name: 'shop' },
    { id: 'empty', accountId: account, slug: 'empty', name: 'empty' },
  ])
  await db.insert(schema.asset).values({ id: 's', businessId: 'shop', slug: 'shop-site', kind: 'website', name: 'shop.com', url: 'https://shop.com' })
  const seen = [
    { slug: 'acme', assets: 1 },
    { slug: 'shop', assets: 1 },
    { slug: 'empty', assets: 0 },
  ]
  expect(runScope(seen, 'all')).toEqual(['acme', 'shop'])
  expect(runScope(seen, ['shop', 'empty', 'not-mine'])).toEqual(['shop'])

  const busy = await startCheckRun(db, 'u', 'acme', 'fake')
  const outcomes = await startCheckRuns(db, 'u', ['acme', 'shop', 'not-mine'], 'fake')
  expect(outcomes).toEqual([
    { business: 'acme', skipped: 'a run is under way' },
    { business: 'shop', runId: expect.any(String) },
    { business: 'not-mine', skipped: expect.stringContaining('no business not-mine') },
  ])
  const runs = await db.select().from(schema.checkRun)
  expect(runs.map(run => [run.businessId, run.id === busy]).sort()).toEqual([
    ['biz', true],
    ['shop', false],
  ])
  // The shop's run checks only the shop's assets.
  const { request } = await requestFor(db, (outcomes[1] as { runId: string }).runId)
  expect(request.business.id).toBe('shop')
  expect(request.assets.map(a => a.id)).toEqual(['shop-site'])
})

test('the sandbox executor is given the GitHub Packages PAT from the environment', () => {
  const options = (e: Record<string, string>) => (executorFor('sandbox', env(e)) as unknown as { options: { packagesToken?: string } }).options
  expect(options({ SANDBOX_SNAPSHOT_ID: 'snap_1', GH_PACKAGES_TOKEN: 'ghp_test_packages' }).packagesToken).toBe('ghp_test_packages')
  expect(options({ SANDBOX_SNAPSHOT_ID: 'snap_1' }).packagesToken).toBeUndefined()
})
