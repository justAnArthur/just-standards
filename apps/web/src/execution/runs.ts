// A check run's life: started by a member (one at a time per business), executed by an Executor, its results
// ingested as they arrive, then done or failed.
import { and, count, desc, eq, inArray, isNull, max, sql } from 'drizzle-orm'
import { adoptionOf, businessFor, siteUrl } from '../businesses/index.ts'
import { resolveItem } from '../catalog/index.ts'
import { type Db, schema } from '../db/index.ts'
import { parseLine } from '../grid/index.ts'
import { ingestLine } from '../results/index.ts'
import type { CheckRequest, CheckSource, Executor } from './executor.ts'

const { asset, business, checkRun, installationRepo, result } = schema

/** The most of a run's stderr kept for its page: the tail, where the error usually is. */
const LOG_MAX = 16_000

/**
 * A run queued or running with nothing new for this long lost its process: no step checks an asset for longer than
 * ASSET_MAX_MS, so a live run stores a result or ends well within it.
 */
export const STALE_MS = 15 * 60_000

/** The longest one asset is checked for, wherever the step runs (Vercel Pro allows a Function 800 s). */
export const ASSET_MAX_MS = 12 * 60_000

/** Kept free before the Function's deadline: to stop the sandbox and record what the asset came to. */
const STEP_MARGIN_MS = 45_000

/**
 * How long a step may check an asset for: up to ASSET_MAX_MS, and always before `deadline`, the Function's own (300 s
 * on Hobby), so the step ends the asset itself rather than being killed with the run left `running`.
 */
export function stepBudgetMs(deadline: Date | undefined, now = Date.now()): number {
  const left = deadline ? deadline.getTime() - now - STEP_MARGIN_MS : ASSET_MAX_MS
  return Math.max(10_000, Math.min(ASSET_MAX_MS, left))
}

export class RunInProgress extends Error {}

/** A URL the engine accepts (http or https, with a scheme), or undefined: a repo homepage like `example.com` is fixed up. */
const validUrl = (url: string) => {
  try {
    return siteUrl(url)
  } catch {
    return undefined
  }
}

const message = (why: unknown) => String(why instanceof Error ? why.message : why)

/** Marks a run failed with why, unless it already ended. The reason goes in its log too, when it has none. */
export async function failRun(db: Db, runId: string, why: unknown): Promise<void> {
  const error = message(why).slice(0, 2000)
  await db
    .update(checkRun)
    .set({ state: 'failed', finishedAt: new Date(), error, log: sql`coalesce(${checkRun.log}, ${error})` })
    .where(and(eq(checkRun.id, runId), inArray(checkRun.state, ['queued', 'running'])))
}

/** Records a queued check run for the business (refused while one is under way) and returns its id. */
export async function startCheckRun(
  db: Db,
  userId: string,
  slug: string,
  executor: 'sandbox' | 'fake',
  items: string[] = [],
  assets: string[] = [],
  trigger: 'manual' | 'recheck' | 'nightly' = items.length || assets.length ? 'recheck' : 'manual',
): Promise<string> {
  const owned = await businessFor(db, userId, slug)
  if (!(await db.select({ id: asset.id }).from(asset).where(eq(asset.businessId, owned.id)).limit(1)).length)
    throw new Error('add an asset before running checks')
  // A run that stopped reporting no longer blocks this one.
  await failStale(db, owned.id)
  return db.transaction(async tx => {
    // Two presses of Run at once: the second waits here, then sees the first run.
    await tx.select({ id: business.id }).from(business).where(eq(business.id, owned.id)).for('update')
    const [latest] = await tx.select().from(checkRun).where(eq(checkRun.businessId, owned.id)).orderBy(desc(checkRun.createdAt)).limit(1)
    if (latest && (latest.state === 'queued' || latest.state === 'running')) throw new RunInProgress('a check run is already under way')
    const id = crypto.randomUUID()
    await tx.insert(checkRun).values({ id, businessId: owned.id, executor, state: 'queued', items, assets, trigger, startedBy: userId })
    return id
  })
}

/**
 * What a run checks: the business with every pack some asset follows and a waiver for each item an asset switched
 * off, every asset by the engine's ids, and the pack sources those packs come from. A pack source not marked trusted
 * takes the run's repo token away.
 */
export async function requestFor(
  db: Db,
  runId: string,
): Promise<{
  request: CheckRequest
  assets: Map<string, string>
  repoIds: number[]
  installationId: number | null
  trusted: boolean
  /** Private sources the installation grants, by source id: the repo to make a clone token for. */
  privateSources: Map<string, number>
}> {
  const [row] = await db
    .select({ run: checkRun, business })
    .from(checkRun)
    .innerJoin(business, eq(business.id, checkRun.businessId))
    .where(eq(checkRun.id, runId))
  if (!row) throw new Error(`no check run ${runId}`)
  const assets = await db.select().from(asset).where(eq(asset.businessId, row.business.id))
  // Only repos the installation still grants: GitHub refuses a token for the whole list otherwise.
  const granted = row.business.installationId
    ? await db
        .select({ id: installationRepo.id, fullName: installationRepo.fullName })
        .from(installationRepo)
        .where(and(eq(installationRepo.installationId, row.business.installationId), isNull(installationRepo.removedAt)))
    : []
  const grantedIds = new Set(granted.map(repo => repo.id))
  const {
    catalog,
    engine: { packs, waivers },
  } = await adoptionOf(db, row.business.id)
  const followed = new Set(packs)
  const used = new Map(catalog.flatMap(({ pack, source }) => (source && followed.has(pack.id) ? [[source.id, source] as const] : [])))
  // The engine's source id is the row's: unique, where `o/a.b` and `o/a-b` would both slug to `o-a-b`.
  const sources: CheckSource[] = [...used.values()].map(source => ({ id: source.id, repo: source.repo, sha: source.sha }))
  const privateSources = new Map(
    [...used.values()].flatMap(source => {
      const repo = source.private && granted.find(g => g.fullName.toLowerCase() === source.repo.toLowerCase())
      return repo ? [[source.id, repo.id] as const] : []
    }),
  )
  const only = new Set(row.run.assets)
  const isWaived = (slug: string, item: string) => waivers.some(w => w.item === item && (!w.asset || w.asset === slug))
  const expected = assets
    .filter(a => !only.size || only.has(a.slug))
    .flatMap(a =>
      catalog
        .filter(({ pack }) => followed.has(pack.id))
        .flatMap(({ pack }) => pack.entries)
        .filter(item => (item.applies_to as string[]).includes(a.kind) && !isWaived(a.slug, item.key))
        .map(item => ({ asset: a.slug, item: item.key, version: item.version })),
    )
  return {
    request: {
      runId,
      business: { id: row.business.slug, name: row.business.name, packs, ...(waivers.length ? { waivers } : {}) },
      ...(sources.length ? { sources } : {}),
      expected,
      assets: assets.map(a => {
        const url = a.url ? validUrl(a.url) : undefined
        return { id: a.slug, kind: a.kind, ...(url ? { url } : {}), ...(a.repo ? { repo: a.repo } : {}) }
      }),
      ...(row.run.items.length ? { items: row.run.items } : {}),
      ...(row.run.assets.length ? { onlyAssets: row.run.assets } : {}),
    },
    assets: new Map(assets.map(a => [a.slug, a.id])),
    repoIds: assets.flatMap(a => (a.repoId && grantedIds.has(a.repoId) ? [a.repoId] : [])),
    installationId: row.business.installationId,
    trusted: [...used.values()].every(source => source.trusted),
    privateSources,
  }
}

/** What checking one asset came to: its exit code, why it stopped early if it did, and the tail of its stderr. */
export interface AssetOutcome {
  asset: string
  exitCode: number
  /** Why the asset's checks ended early or not at all: it ran out of time, its sandbox failed, its step was stopped. */
  error?: string
  stderr: string
}

/** The most of one asset's stderr an outcome carries (outcomes pass between workflow steps). */
const ASSET_STDERR_MAX = 8_000

/**
 * Moves a queued run to running and returns the assets it checks, in order: those it names (every asset when it
 * names none) with at least one cell to fill. Empty when the run already ended (it failed to start, say).
 */
export async function beginCheckRun(db: Db, runId: string): Promise<string[]> {
  const { request } = await requestFor(db, runId)
  const [begun] = await db
    .update(checkRun)
    .set({ state: 'running', startedAt: new Date() })
    .where(and(eq(checkRun.id, runId), eq(checkRun.state, 'queued')))
    .returning({ id: checkRun.id })
  if (!begun) return []
  const withCells = new Set((request.expected ?? []).map(cell => cell.asset))
  return request.assets.map(a => a.id).filter(id => withCells.has(id) && (!request.onlyAssets?.length || request.onlyAssets.includes(id)))
}

/**
 * Checks one asset of a running run and stores each result as it arrives. Never throws for the checks themselves: a
 * sandbox that fails or runs out of time is the asset's outcome, and the results it stored stay. `token` gives a
 * read-only installation token for the business's repos (absent: repo checks see only public repos). `signal` ends
 * the asset's checks before its Function is killed.
 */
export async function checkRunAsset(
  db: Db,
  runId: string,
  assetSlug: string,
  executor: Executor,
  token?: (installationId: number, repoIds: number[]) => Promise<string>,
  signal?: AbortSignal,
): Promise<AssetOutcome> {
  const [run] = await db.select({ state: checkRun.state }).from(checkRun).where(eq(checkRun.id, runId))
  // A run failed meanwhile (the stale sweep, say) isn't brought back by a late step.
  if (run?.state !== 'running') return { asset: assetSlug, exitCode: 1, error: 'the run had already ended', stderr: '' }
  const { request, assets, repoIds, installationId, trusted, privateSources } = await requestFor(db, runId)
  try {
    // An untrusted pack source's checks run with no token at all.
    const githubToken = trusted && token && installationId && repoIds.length ? await token(installationId, repoIds) : undefined
    // A private source's clone gets a token of its own, for that repo only.
    for (const source of request.sources ?? []) {
      const repoId = privateSources.get(source.id)
      if (repoId && token && installationId) source.token = await token(installationId, [repoId])
    }
    // Only this asset's cells: a line about a waived or unrelated cell (check code printing one) is dropped.
    const cells = (request.expected ?? []).filter(cell => cell.asset === assetSlug)
    const expected = new Set(cells.map(cell => `${cell.asset}:${cell.item}`))
    const ours = (line: string) => {
      const value = parseLine(line) as { type?: string; asset?: string; item?: string } | undefined
      return value?.type !== 'result' || expected.has(`${value.asset}:${resolveItem(String(value.item))}`)
    }
    const { exitCode, stderr } = await executor.run(
      { ...request, expected: cells, onlyAssets: [assetSlug], ...(githubToken ? { githubToken } : {}) },
      async line => {
        if (ours(line)) await ingestLine(db, runId, assets, line)
      },
      signal,
    )
    return { asset: assetSlug, exitCode, stderr: stderr.trim().slice(-ASSET_STDERR_MAX), ...(signal?.aborted ? { error: ranOutOfTime } : {}) }
  } catch (error) {
    return { asset: assetSlug, exitCode: 1, error: signal?.aborted ? ranOutOfTime : message(error).slice(0, 1000), stderr: '' }
  }
}

const ranOutOfTime = 'it ran out of time before its checks finished; the results it stored are kept'

/**
 * Ends a running run from what its assets came to: done when every asset finished or some results were stored,
 * failed when none were. The error names each asset that didn't finish and why; the log is their stderr.
 */
export async function finishCheckRun(db: Db, runId: string, outcomes: AssetOutcome[]): Promise<void> {
  const [{ stored } = { stored: 0 }] = await db.select({ stored: count() }).from(result).where(eq(result.checkRunId, runId))
  const several = outcomes.length > 1
  const problems = outcomes.flatMap(o => {
    if (!o.error && o.exitCode === 0) return []
    const why = o.error ?? (o.stderr.split('\n').at(-1) || `exited with ${o.exitCode}`)
    return [several ? `${o.asset}: ${why}` : why]
  })
  const log = outcomes
    .filter(o => o.stderr)
    .map(o => (several ? `== ${o.asset} ==\n${o.stderr}` : o.stderr))
    .join('\n\n')
  await db
    .update(checkRun)
    .set({
      state: problems.length && stored === 0 ? 'failed' : 'done',
      finishedAt: new Date(),
      error: problems.length ? problems.join('\n').slice(-2000) : null,
      // An asset that stopped early with nothing on stderr still says why in the log.
      log: (log || problems.join('\n')).slice(-LOG_MAX) || null,
    })
    .where(and(eq(checkRun.id, runId), eq(checkRun.state, 'running')))
}

/**
 * A whole run in this process, one asset after another: what the workflow does in steps, for tests and local
 * development. `signal` bounds the whole run.
 */
export async function executeCheckRun(
  db: Db,
  runId: string,
  executor: Executor,
  token?: (installationId: number, repoIds: number[]) => Promise<string>,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const outcomes: AssetOutcome[] = []
    for (const slug of await beginCheckRun(db, runId)) outcomes.push(await checkRunAsset(db, runId, slug, executor, token, signal))
    await finishCheckRun(db, runId, outcomes)
  } catch (error) {
    await failRun(db, runId, error)
    throw error
  }
}

/**
 * Fails the runs left queued or running with nothing new (no start, no result) for STALE_MS: their process was
 * stopped (a Function time limit, a crash) before it could end them. One business's, or every business's.
 */
export async function failStale(db: Db, businessId?: string, now = Date.now()): Promise<void> {
  const live = inArray(checkRun.state, ['queued', 'running'])
  const rows = await db
    .select({ id: checkRun.id, createdAt: checkRun.createdAt, startedAt: checkRun.startedAt })
    .from(checkRun)
    .where(businessId ? and(eq(checkRun.businessId, businessId), live) : live)
  if (!rows.length) return
  const latest = new Map(
    (
      await db
        .select({ run: result.checkRunId, at: max(result.checkedAt) })
        .from(result)
        .where(
          inArray(
            result.checkRunId,
            rows.map(row => row.id),
          ),
        )
        .groupBy(result.checkRunId)
    ).map(row => [row.run, row.at]),
  )
  const lastSign = (row: (typeof rows)[number]) => Math.max(row.createdAt.getTime(), row.startedAt?.getTime() ?? 0, latest.get(row.id)?.getTime() ?? 0)
  for (const row of rows) {
    if (now - lastSign(row) < STALE_MS) continue
    const minutes = Math.round((now - lastSign(row)) / 60_000)
    await failRun(
      db,
      row.id,
      `it stopped reporting: nothing new for ${minutes} min, so whatever ran it was stopped (a time limit or a crash) before it could end the run. The results it stored are kept.`,
    )
  }
}
