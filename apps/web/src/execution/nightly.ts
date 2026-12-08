// The nightly check: each business that wants it gets one run, of its repo and websites when the repo was pushed to
// since it was last checked. Started with no user, from the cron.
import { createHash, timingSafeEqual } from 'node:crypto'
import { and, desc, eq, sql } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import type { GithubApi } from '../github/index.ts'
import { failStale, RunInProgress } from './runs.ts'

const { asset, business, checkRun, githubAccount, githubInstallation } = schema

/** Per business: the run it got and on which assets, or why it got none. */
export type NightlyOutcome = { business: string; runId: string; assets: string[]; error?: string } | { business: string; skipped: string }

/**
 * Whether a cron request may run: `Authorization: Bearer <CRON_SECRET>`, as Vercel Cron sends it. 503 while no
 * secret is set (the route is then off), 401 for a missing or wrong one, undefined when it may.
 */
export function cronRefusal(authorization: string | null, secret: string | undefined): 401 | 503 | undefined {
  if (!secret) return 503
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return authorization && timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`)) ? undefined : 401
}

/** Records a queued nightly run on the assets, under the same lock and in-progress rule as startCheckRun. */
export async function startNightlyRun(db: Db, businessId: string, executor: 'sandbox' | 'fake', assets: string[]): Promise<string> {
  // A run that stopped reporting no longer blocks the night's.
  await failStale(db, businessId)
  return db.transaction(async tx => {
    await tx.select({ id: business.id }).from(business).where(eq(business.id, businessId)).for('update')
    const [latest] = await tx.select().from(checkRun).where(eq(checkRun.businessId, businessId)).orderBy(desc(checkRun.createdAt)).limit(1)
    if (latest && (latest.state === 'queued' || latest.state === 'running')) throw new RunInProgress('a check run is already under way')
    const id = crypto.randomUUID()
    await tx.insert(checkRun).values({ id, businessId, executor, state: 'queued', assets, trigger: 'nightly', startedBy: null })
    return id
  })
}

/**
 * The asset slugs a business's nightly run checks: when its repo was pushed to after the last run that checked it
 * (done, every item, on every asset or on the repo; any trigger), or was never checked, the repo and its websites.
 * Empty when nothing changed, and for a business of websites alone. `pushes` is when GitHub last saw a push, by repo
 * id; a repo it doesn't list is left alone.
 */
function changedAssets(
  assets: (typeof asset.$inferSelect)[],
  runs: { assets: string[]; createdAt: Date; startedAt: Date | null }[],
  pushes: Map<number, Date | null>,
): string[] {
  // A push during a run may not have been seen by it: the run counts from when it started.
  const lastChecked = (slug: string) => {
    const run = runs.find(r => !r.assets.length || r.assets.includes(slug))
    return run && (run.startedAt ?? run.createdAt)
  }
  const changed = assets.some(a => {
    if (a.kind !== 'repo' || !a.repoId || !pushes.has(a.repoId)) return false
    const checked = lastChecked(a.slug)
    const pushed = pushes.get(a.repoId)
    return !checked || (pushed != null && pushed > checked)
  })
  return changed ? assets.map(a => a.slug) : []
}

/** Why a business gets no nightly run, before GitHub is asked; undefined when it may get one. Its account's installation counts. */
const notTonight = (b: { nightly: boolean; installationId: number | null; deletedAt: Date | null; suspendedAt: Date | null }) =>
  !b.nightly ? 'nightly is off' : !b.installationId || b.deletedAt ? 'no installation' : b.suspendedAt ? 'installation suspended' : undefined

/**
 * Decides and records the night's runs: per business with `nightly` on, a live installation and assets, one run of
 * its repo and websites when the repo changed. GitHub is asked once per installation. A business's failure (GitHub
 * refusing, say) is reported and the rest go on. The runs are only recorded: the caller starts their workflows.
 */
export async function nightlyRuns(
  db: Db,
  api: GithubApi,
  executor: 'sandbox' | 'fake',
  /** Called as each run is recorded, so its workflow starts then, not after every business was looked at. */
  onRun?: (runId: string) => Promise<string | undefined>,
): Promise<NightlyOutcome[]> {
  const businesses = await db
    .select({
      id: business.id,
      slug: business.slug,
      nightly: business.nightly,
      installationId: githubAccount.installationId,
      deletedAt: githubInstallation.deletedAt,
      suspendedAt: githubInstallation.suspendedAt,
    })
    .from(business)
    .innerJoin(githubAccount, eq(githubAccount.id, business.accountId))
    .leftJoin(githubInstallation, eq(githubInstallation.id, githubAccount.installationId))
    .orderBy(business.slug)
  const outcomes: NightlyOutcome[] = []
  // One read of an installation's repos serves every business under it.
  const pushesOf = new Map<number, Promise<Map<number, Date | null>>>()
  const pushes = (installationId: number) => {
    if (!pushesOf.has(installationId))
      pushesOf.set(
        installationId,
        api.installationRepos(installationId).then(repos => new Map(repos.map(repo => [repo.id, repo.pushed_at ? new Date(repo.pushed_at) : null]))),
      )
    return pushesOf.get(installationId)!
  }
  for (const b of businesses) {
    const skip = (skipped: string) => outcomes.push({ business: b.slug, skipped })
    const why = notTonight(b)
    if (why || !b.installationId) {
      skip(why ?? 'no installation')
      continue
    }
    try {
      const assets = await db.select().from(asset).where(eq(asset.businessId, b.id))
      if (!assets.length) {
        skip('no assets')
        continue
      }
      const runs = await db
        .select({ assets: checkRun.assets, createdAt: checkRun.createdAt, startedAt: checkRun.startedAt })
        .from(checkRun)
        .where(and(eq(checkRun.businessId, b.id), eq(checkRun.state, 'done'), sql`cardinality(${checkRun.items}) = 0`))
        .orderBy(desc(checkRun.createdAt))
      const changed = changedAssets(assets, runs, await pushes(b.installationId))
      if (!changed.length) {
        skip('no repo changed')
        continue
      }
      const runId = await startNightlyRun(db, b.id, executor, changed)
      const error = onRun ? await onRun(runId) : undefined
      outcomes.push({ business: b.slug, runId, assets: changed, ...(error ? { error } : {}) })
    } catch (error) {
      if (error instanceof RunInProgress) {
        skip('a run is under way')
        continue
      }
      console.error(`nightly: ${b.slug}`, error)
      skip(`failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500))
    }
  }
  return outcomes
}
