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

/** A business on installation `n` with a repo asset (and its website) per repo, and a done run at `lastRun`. */
const business = async (n: number, login: string, repos: Repo[]) => {
  const id = await upsertInstallation(db, { id: n, account: { id: n, login, type: 'Organization' }, suspended_at: null }, true)
  for (const r of repos) {
    await db.insert(schema.installationRepo).values({ id: r.id, installationId: n, fullName: r.full_name, private: true })
    const name = r.full_name.split('/')[1]
    await db.insert(schema.asset).values({ id: `${id}-${name}`, businessId: id, slug: name!, kind: 'repo', name: r.full_name, repoId: r.id, repo: r.full_name })
    await db
      .insert(schema.asset)
      .values({
        id: `${id}-${name}-site`,
        businessId: id,
        slug: `${name}-site`,
        kind: 'website',
        name: `${name}.com`,
        url: `https://${name}.com`,
        parentId: `${id}-${name}`,
      })
  }
  await db
    .insert(schema.checkRun)
    .values({ id: `${login}-run`, businessId: id, executor: 'fake', state: 'done', createdAt: lastRun, startedAt: lastRun, finishedAt: lastRun })
  return id
}

test('a repo pushed after the last run gets a nightly run of it and its website, started by no one', async () => {
  const github = new FakeGithub({ 1: [repo(10, 'acme/www', after), repo(11, 'acme/api', before)] })
  await business(1, 'acme', github.repos[1]!)
  const [outcome] = await nightlyRuns(db, github, 'fake')
  expect(outcome).toEqual({ business: 'acme', runId: expect.any(String), assets: ['www', 'www-site'] })
  const [run] = await db
    .select()
    .from(schema.checkRun)
    .where(eq(schema.checkRun.id, (outcome as { runId: string }).runId))
  expect(run).toMatchObject({ trigger: 'nightly', startedBy: null, state: 'queued', assets: ['www', 'www-site'], items: [] })
})

test('a repo never checked counts as changed; a run of other assets or some items does not check it', async () => {
  const github = new FakeGithub({ 1: [repo(10, 'acme/www', before)] })
  const id = await business(1, 'acme', github.repos[1]!)
  await db.delete(schema.checkRun)
  await db.insert(schema.checkRun).values([
    { id: 'other', businessId: id, executor: 'fake', state: 'done', assets: ['api'], createdAt: lastRun },
    { id: 'items', businessId: id, executor: 'fake', state: 'done', items: ['website/icons'], createdAt: lastRun },
  ])
  expect(await nightlyRuns(db, github, 'fake')).toEqual([{ business: 'acme', runId: expect.any(String), assets: ['www', 'www-site'] }])
})

test('unchanged repos, nightly off and a run under way get no run', async () => {
  const github = new FakeGithub({ 1: [repo(10, 'quiet/www', before)], 2: [repo(20, 'off/www', after)], 3: [repo(30, 'busy/www', after)] })
  await business(1, 'quiet', github.repos[1]!)
  const off = await business(2, 'off', github.repos[2]!)
  await db.update(schema.business).set({ nightly: false }).where(eq(schema.business.id, off))
  const busy = await business(3, 'busy', github.repos[3]!)
  await db.insert(schema.checkRun).values({ id: 'running', businessId: busy, executor: 'fake', state: 'running', startedBy: null })
  expect(await nightlyRuns(db, github, 'fake')).toEqual([
    { business: 'busy', skipped: 'a run is under way' },
    { business: 'off', skipped: 'nightly is off' },
    { business: 'quiet', skipped: 'no repo changed' },
  ])
  expect((await db.select().from(schema.checkRun)).filter(run => run.trigger === 'nightly')).toEqual([])
})

test('an uninstalled or suspended installation, or no assets, get no run', async () => {
  const github = new FakeGithub({ 1: [repo(10, 'gone/www', after)], 2: [repo(20, 'paused/www', after)] })
  await business(1, 'gone', github.repos[1]!)
  await db.update(schema.githubInstallation).set({ deletedAt: new Date() }).where(eq(schema.githubInstallation.id, 1))
  await business(2, 'paused', github.repos[2]!)
  await db.update(schema.githubInstallation).set({ suspendedAt: new Date() }).where(eq(schema.githubInstallation.id, 2))
  await business(3, 'empty', [])
  expect(await nightlyRuns(db, github, 'fake')).toEqual([
    { business: 'empty', skipped: 'no assets' },
    { business: 'gone', skipped: 'no installation' },
    { business: 'paused', skipped: 'installation suspended' },
  ])
})

test("one business's GitHub error doesn't stop another's run", async () => {
  const github = new FakeGithub({ 1: [repo(10, 'broken/www', after)], 2: [repo(20, 'fine/www', after)] })
  await business(1, 'broken', github.repos[1]!)
  await business(2, 'fine', github.repos[2]!)
  github.failing.add(1)
  const errors = console.error
  console.error = () => {}
  try {
    expect(await nightlyRuns(db, github, 'fake')).toEqual([
      { business: 'broken', skipped: 'failed: GitHub is down' },
      { business: 'fine', runId: expect.any(String), assets: ['www', 'www-site'] },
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
