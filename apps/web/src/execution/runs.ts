// A check run's life: started by a member (one at a time per business), executed by an Executor, its results
// ingested as they arrive, then done or failed.
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { adoptionOf, businessFor, siteUrl } from '../businesses/index.ts'
import { resolveItem } from '../catalog/index.ts'
import { type Db, schema } from '../db/index.ts'
import { parseLine } from '../grid/index.ts'
import { ingestLine } from '../results/index.ts'
import type { CheckRequest, CheckSource, Executor } from './executor.ts'

const { asset, business, checkRun, installationRepo } = schema

/** The most of a run's stderr kept for its page: the tail, where the error usually is. */
const LOG_MAX = 16_000

/** A run still `running` after this long lost its process; another may start. */
const STALE_MS = 30 * 60_000

export class RunInProgress extends Error {}

/** A URL the engine accepts (http or https, with a scheme), or undefined: a repo homepage like `example.com` is fixed up. */
const validUrl = (url: string) => {
  try {
    return siteUrl(url)
  } catch {
    return undefined
  }
}

/** Marks a run failed with why, unless it already ended. */
export async function failRun(db: Db, runId: string, why: unknown): Promise<void> {
  await db
    .update(checkRun)
    .set({ state: 'failed', finishedAt: new Date(), error: String(why instanceof Error ? why.message : why).slice(0, 2000) })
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
  return db.transaction(async tx => {
    // Two presses of Run at once: the second waits here, then sees the first run.
    await tx.select({ id: business.id }).from(business).where(eq(business.id, owned.id)).for('update')
    const [latest] = await tx.select().from(checkRun).where(eq(checkRun.businessId, owned.id)).orderBy(desc(checkRun.createdAt)).limit(1)
    if (latest && (latest.state === 'queued' || latest.state === 'running') && Date.now() - latest.createdAt.getTime() < STALE_MS)
      throw new RunInProgress('a check run is already under way')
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

/**
 * Runs the checks and stores each result as it arrives. `token` gives a read-only installation token for the
 * business's repos (absent: repo checks see only public repos). `signal` ends the run before its Function is killed.
 */
export async function executeCheckRun(
  db: Db,
  runId: string,
  executor: Executor,
  token?: (installationId: number, repoIds: number[]) => Promise<string>,
  signal?: AbortSignal,
): Promise<void> {
  const { request, assets, repoIds, installationId, trusted, privateSources } = await requestFor(db, runId)
  await db.update(checkRun).set({ state: 'running', startedAt: new Date() }).where(eq(checkRun.id, runId))
  try {
    // An untrusted pack source's checks run with no token at all.
    const githubToken = trusted && token && installationId && repoIds.length ? await token(installationId, repoIds) : undefined
    // A private source's clone gets a token of its own, for that repo only.
    for (const source of request.sources ?? []) {
      const repoId = privateSources.get(source.id)
      if (repoId && token && installationId) source.token = await token(installationId, [repoId])
    }
    let stored = 0
    // Only the run's own cells: a line about a waived or unrelated cell (check code printing one) is dropped.
    const expected = new Set((request.expected ?? []).map(cell => `${cell.asset}:${cell.item}`))
    const ours = (line: string) => {
      const value = parseLine(line) as { type?: string; asset?: string; item?: string } | undefined
      return value?.type !== 'result' || expected.has(`${value.asset}:${resolveItem(String(value.item))}`)
    }
    const { exitCode, stderr } = await executor.run(
      { ...request, ...(githubToken ? { githubToken } : {}) },
      async line => {
        if (ours(line) && (await ingestLine(db, runId, assets, line))) stored++
      },
      signal,
    )
    const failed = exitCode !== 0 && stored === 0
    await db
      .update(checkRun)
      .set({
        state: failed ? 'failed' : 'done',
        finishedAt: new Date(),
        error: exitCode === 0 ? null : stderr.trim().slice(-2000) || `exited with ${exitCode}`,
        log: stderr.trim().slice(-LOG_MAX) || null,
      })
      .where(eq(checkRun.id, runId))
  } catch (error) {
    await failRun(db, runId, signal?.aborted ? 'it ran out of time' : error)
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
