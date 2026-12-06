// A check run's life: started by a member (one at a time per business), executed by an Executor, its results
// ingested as they arrive, then done or failed.
import { and, desc, eq, inArray } from 'drizzle-orm'
import { businessFor, packsOf } from '../businesses/index.ts'
import { type Db, schema } from '../db/index.ts'
import { ingestLine } from '../results/index.ts'
import type { CheckRequest, Executor } from './executor.ts'

const { asset, business, checkRun } = schema

/** A run still `running` after this long lost its process; another may start. */
const STALE_MS = 30 * 60_000

export class RunInProgress extends Error {}

/** Records a queued check run for the business (refused while one is under way) and returns its id. */
export async function startCheckRun(db: Db, userId: string, slug: string, executor: 'sandbox' | 'fake', items: string[] = []): Promise<string> {
  const owned = await businessFor(db, userId, slug)
  const [latest] = await db.select().from(checkRun).where(eq(checkRun.businessId, owned.id)).orderBy(desc(checkRun.createdAt)).limit(1)
  if (latest && (latest.state === 'queued' || latest.state === 'running') && Date.now() - latest.createdAt.getTime() < STALE_MS)
    throw new RunInProgress('a check run is already under way')
  const id = crypto.randomUUID()
  await db.insert(checkRun).values({ id, businessId: owned.id, executor, state: 'queued', items, startedBy: userId })
  return id
}

/** What a run checks: the business with its adopted packs and every asset, by the engine's ids. */
export async function requestFor(
  db: Db,
  runId: string,
): Promise<{ request: CheckRequest; assets: Map<string, string>; repoIds: number[]; installationId: number | null }> {
  const [row] = await db
    .select({ run: checkRun, business })
    .from(checkRun)
    .innerJoin(business, eq(business.id, checkRun.businessId))
    .where(eq(checkRun.id, runId))
  if (!row) throw new Error(`no check run ${runId}`)
  const assets = await db.select().from(asset).where(eq(asset.businessId, row.business.id))
  return {
    request: {
      runId,
      business: { id: row.business.slug, name: row.business.name, packs: await packsOf(db, row.business.id) },
      assets: assets.map(a => ({ id: a.slug, kind: a.kind, ...(a.url ? { url: a.url } : {}), ...(a.repo ? { repo: a.repo } : {}) })),
      ...(row.run.items.length ? { items: row.run.items } : {}),
    },
    assets: new Map(assets.map(a => [a.slug, a.id])),
    repoIds: assets.flatMap(a => (a.repoId ? [a.repoId] : [])),
    installationId: row.business.installationId,
  }
}

/**
 * Runs the checks and stores each result as it arrives. `token` gives a read-only installation token for the
 * business's repos (absent: repo checks see only public repos).
 */
export async function executeCheckRun(
  db: Db,
  runId: string,
  executor: Executor,
  token?: (installationId: number, repoIds: number[]) => Promise<string>,
): Promise<void> {
  const { request, assets, repoIds, installationId } = await requestFor(db, runId)
  await db.update(checkRun).set({ state: 'running', startedAt: new Date() }).where(eq(checkRun.id, runId))
  try {
    const githubToken = token && installationId && repoIds.length ? await token(installationId, repoIds) : undefined
    let stored = 0
    const { exitCode, stderr } = await executor.run({ ...request, ...(githubToken ? { githubToken } : {}) }, async line => {
      if (await ingestLine(db, runId, assets, line)) stored++
    })
    const failed = exitCode !== 0 && stored === 0
    await db
      .update(checkRun)
      .set({
        state: failed ? 'failed' : 'done',
        finishedAt: new Date(),
        error: exitCode === 0 ? null : stderr.trim().slice(-2000) || `exited with ${exitCode}`,
      })
      .where(eq(checkRun.id, runId))
  } catch (error) {
    await db
      .update(checkRun)
      .set({ state: 'failed', finishedAt: new Date(), error: String(error instanceof Error ? error.message : error).slice(0, 2000) })
      .where(eq(checkRun.id, runId))
    throw error
  }
}

/** Runs left queued or running past the stale limit are failed, so the grid stops spinning. */
export async function failStale(db: Db, businessId: string): Promise<void> {
  const rows = await db
    .select()
    .from(checkRun)
    .where(and(eq(checkRun.businessId, businessId), inArray(checkRun.state, ['queued', 'running'])))
  const stale = rows.filter(row => Date.now() - row.createdAt.getTime() >= STALE_MS).map(row => row.id)
  if (stale.length) await db.update(checkRun).set({ state: 'failed', finishedAt: new Date(), error: 'it stopped reporting' }).where(inArray(checkRun.id, stale))
}
