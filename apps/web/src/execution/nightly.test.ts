import { beforeEach, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { upsertInstallation } from '../businesses/index.ts'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { GithubApi, GithubError, type Repo } from '../github/index.ts'
import { cronRefusal, nightlyRuns } from './index.ts'

const repo = (id: number, full_name: string, pushed_at: string | null): Repo => ({
  id,
  full_name,
  private: true,
  archived: false,
  default_branch: 'main',
  homepage: null,
  pushed_at,
})

/** GitHub as each installation's repos, or an error for an installation that fails. */
class FakeGithub extends GithubApi {
  failing = new Set<number>()
  constructor(public repos: Record<number, Repo[]>) {
    super('http://unused')
  }
  override installationRepos = async (id: number) => {
    if (this.failing.has(id)) throw new GithubError(502, 'GitHub is down')
    return this.repos[id] ?? []
  }
}

const lastRun = new Date('2026-12-01T03:00:00Z')
const before = '2026-11-30T12:00:00Z'
const after = '2026-12-02T12:00:00Z'

let db: Db
beforeEach(async () => {
  db = await memoryDb()
})

/**
 * An account on installation `n` with a business per repo (`<login>-<repo>`: the repo and its website) and a done run
 * of each at `lastRun`; with no repos, one business of no assets named after the account. Returns the first's id.
 */
const business = async (n: number, login: string, repos: Repo[]) => {
  const account = await upsertInstallation(db, { id: n, account: { id: n, login, type: 'Organization' }, suspended_at: null }, true)
  if (!repos.length) await db.insert(schema.business).values({ id: login, accountId: account, slug: login, name: login })
  const ids: string[] = []
  for (const r of repos) {
    await db.insert(schema.installationRepo).values({ id: r.id, installationId: n, fullName: r.full_name, private: true })
    const name = r.full_name.split('/')[1]!
    const id = `${login}-${name}`
    ids.push(id)
    await db.insert(schema.business).values({ id, accountId: account, slug: id, name })
    await db.insert(schema.asset).values({ id: `${id}-repo`, businessId: id, slug: name, kind: 'repo', name: r.full_name, repoId: r.id, repo: r.full_name })
    await db
      .insert(schema.asset)
      .values({ id: `${id}-site`, businessId: id, slug: `${name}-site`, kind: 'website', name: `${name}.com`, url: `https://${name}.com` })
    await db
      .insert(schema.checkRun)
      .values({ id: `${id}-run`, businessId: id, executor: 'fake', state: 'done', createdAt: lastRun, startedAt: lastRun, finishedAt: lastRun })
  }
  return ids[0] ?? login
}

test('a business whose repo was pushed after its last run gets a nightly run of the repo and its website, started by no one', async () => {
  const github = new FakeGithub({ 1: [repo(10, 'acme/www', after), repo(11, 'acme/api', before)] })
  await business(1, 'acme', github.repos[1]!)
  const outcomes = await nightlyRuns(db, github, 'fake')
  expect(outcomes).toEqual([
    { business: 'acme-api', skipped: 'no repo changed' },
    { business: 'acme-www', runId: expect.any(String), assets: ['www', 'www-site'] },
  ])
  const [run] = await db
    .select()
    .from(schema.checkRun)
    .where(eq(schema.checkRun.id, (outcomes[1] as { runId: string }).runId))
  expect(run).toMatchObject({ businessId: 'acme-www', trigger: 'nightly', startedBy: null, state: 'queued', assets: ['www', 'www-site'], items: [] })
})

test('GitHub is asked once per installation, however many businesses are under it', async () => {
  const github = new FakeGithub({ 1: [repo(10, 'acme/www', after), repo(11, 'acme/api', after), repo(12, 'acme/app', before)] })
  await business(1, 'acme', github.repos[1]!)
  let calls = 0
  const read = github.installationRepos
  github.installationRepos = async (id: number) => {
    calls++
    return read(id)
  }
  expect((await nightlyRuns(db, github, 'fake')).filter(outcome => 'runId' in outcome).map(outcome => outcome.business)).toEqual(['acme-api', 'acme-www'])
  expect(calls).toBe(1)
})

test('a repo never checked counts as changed; a run of other assets or some items does not check it', async () => {
  const github = new FakeGithub({ 1: [repo(10, 'acme/www', before)] })
  const id = await business(1, 'acme', github.repos[1]!)
  await db.delete(schema.checkRun)
  await db.insert(schema.checkRun).values([
    { id: 'other', businessId: id, executor: 'fake', state: 'done', assets: ['www-site'], createdAt: lastRun },
    { id: 'items', businessId: id, executor: 'fake', state: 'done', items: ['website/icons'], createdAt: lastRun },
  ])
  expect(await nightlyRuns(db, github, 'fake')).toEqual([{ business: 'acme-www', runId: expect.any(String), assets: ['www', 'www-site'] }])
})

test('unchanged repos, nightly off and a run under way get no run', async () => {
  const github = new FakeGithub({ 1: [repo(10, 'quiet/www', before)], 2: [repo(20, 'off/www', after)], 3: [repo(30, 'busy/www', after)] })
  await business(1, 'quiet', github.repos[1]!)
  const off = await business(2, 'off', github.repos[2]!)
  await db.update(schema.business).set({ nightly: false }).where(eq(schema.business.id, off))
  const busy = await business(3, 'busy', github.repos[3]!)
  await db.insert(schema.checkRun).values({ id: 'running', businessId: busy, executor: 'fake', state: 'running', startedBy: null })
  expect(await nightlyRuns(db, github, 'fake')).toEqual([
    { business: 'busy-www', skipped: 'a run is under way' },
    { business: 'off-www', skipped: 'nightly is off' },
    { business: 'quiet-www', skipped: 'no repo changed' },
  ])
  expect((await db.select().from(schema.checkRun)).filter(run => run.trigger === 'nightly')).toEqual([])
})

test('an uninstalled or suspended installation, no assets, or websites alone get no run', async () => {
  const github = new FakeGithub({ 1: [repo(10, 'gone/www', after)], 2: [repo(20, 'paused/www', after)] })
  await business(1, 'gone', github.repos[1]!)
  await db.update(schema.githubInstallation).set({ deletedAt: new Date() }).where(eq(schema.githubInstallation.id, 1))
  await business(2, 'paused', github.repos[2]!)
  await db.update(schema.githubInstallation).set({ suspendedAt: new Date() }).where(eq(schema.githubInstallation.id, 2))
  await business(3, 'empty', [])
  const sites = await business(4, 'sites', [])
  await db.insert(schema.asset).values({ id: 'blog', businessId: sites, slug: 'blog-site', kind: 'website', name: 'blog.com', url: 'https://blog.com' })
  expect(await nightlyRuns(db, github, 'fake')).toEqual([
    { business: 'empty', skipped: 'no assets' },
    { business: 'gone-www', skipped: 'no installation' },
    { business: 'paused-www', skipped: 'installation suspended' },
    { business: 'sites', skipped: 'no repo changed' },
  ])
})

test("one installation's GitHub error doesn't stop another's runs", async () => {
  const github = new FakeGithub({ 1: [repo(10, 'broken/www', after)], 2: [repo(20, 'fine/www', after)] })
  await business(1, 'broken', github.repos[1]!)
  await business(2, 'fine', github.repos[2]!)
  github.failing.add(1)
  const errors = console.error
  console.error = () => {}
  try {
    expect(await nightlyRuns(db, github, 'fake')).toEqual([
      { business: 'broken-www', skipped: 'failed: GitHub is down' },
      { business: 'fine-www', runId: expect.any(String), assets: ['www', 'www-site'] },
    ])
  } finally {
    console.error = errors
  }
})

test('the cron route needs the secret as a bearer token, and is off without one', () => {
  const secret = 's'.repeat(32)
  expect(cronRefusal(`Bearer ${secret}`, secret)).toBeUndefined()
  expect(cronRefusal(null, secret)).toBe(401)
  expect(cronRefusal('Bearer wrong', secret)).toBe(401)
  expect(cronRefusal(secret, secret)).toBe(401)
  expect(cronRefusal(`Bearer ${secret}`, undefined)).toBe(503)
  expect(cronRefusal(null, undefined)).toBe(503)
})
