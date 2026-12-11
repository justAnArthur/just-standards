// A check run's life: started by a member (one at a time per business), executed by an Executor, its results
// ingested as they arrive, then done or failed.
import { and, count, desc, eq, inArray, isNull, max, sql } from 'drizzle-orm'
import { adoptionOf, businessFor, checkBypassOf, siteUrl, sourceReader, sourcesOf } from '../businesses/index.ts'
import { resolveItem } from '../catalog/index.ts'
import { type Db, schema } from '../db/index.ts'
import { parseLine } from '../grid/index.ts'
import { ingestLine } from '../results/index.ts'
import { batchesOf } from './batches.ts'
import { routeCheckRun, staleMachineRuns } from './machine.ts'
import { INSTALL_ITEMS } from './sandbox.ts'
import type { CheckRequest, CheckSource, Executor, Prepared } from './executor.ts'

const { asset, business, checkRun, githubAccount, installationRepo, result } = schema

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

/**
 * Marks a run failed with why, unless it already ended. The reason goes in its log too, when it has none. `seen`: only
 * while it is still as a sweep saw it (in that state, its runner's last report then), so a run claimed or reported on
 * meanwhile goes on.
 */
export async function failRun(db: Db, runId: string, why: unknown, seen?: { state: 'queued' | 'running'; lastReportAt: Date | null }): Promise<void> {
  const error = message(why).slice(0, 2000)
  await db
    .update(checkRun)
    .set({ state: 'failed', finishedAt: new Date(), error, log: sql`coalesce(${checkRun.log}, ${error})` })
    .where(
      and(
        eq(checkRun.id, runId),
        seen ? eq(checkRun.state, seen.state) : inArray(checkRun.state, ['queued', 'running']),
        ...(seen ? [seen.lastReportAt ? eq(checkRun.lastReportAt, seen.lastReportAt) : isNull(checkRun.lastReportAt)] : []),
      ),
    )
}

/**
 * Records a queued check run for the business (refused while one is under way) and returns its id. It goes to a
 * machine of the person's that is online and runs checks, owner or member, when the business's pack sources are all
 * trusted (only trusted code runs on a person's machine): that machine's runner claims it. Otherwise it is
 * `executor`'s, with why when they have a machine (see routeCheckRun), and the caller starts its workflow (see
 * `onMachine`).
 */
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
  const route = await routeCheckRun(db, userId, await untrustedSources(db, owned.id))
  return recordRun(db, owned.id, { executor, items, assets, trigger, startedBy: userId, ...route })
}

/**
 * Records a queued run under the business's lock, refused while another is under way: on `machineId` when given,
 * else on `executor`, with `sandboxReason` when there is one.
 */
export async function recordRun(
  db: Db,
  businessId: string,
  run: {
    executor: 'sandbox' | 'fake'
    items: string[]
    assets: string[]
    trigger: 'manual' | 'recheck' | 'nightly'
    startedBy: string | null
    machineId?: string
    sandboxReason?: string
  },
): Promise<string> {
  // A run that stopped reporting no longer blocks this one.
  await failStale(db, businessId)
  const { machineId, sandboxReason } = run
  return db.transaction(async tx => {
    // Two presses of Run at once: the second waits here, then sees the first run.
    await tx.select({ id: business.id }).from(business).where(eq(business.id, businessId)).for('update')
    const [latest] = await tx.select().from(checkRun).where(eq(checkRun.businessId, businessId)).orderBy(desc(checkRun.createdAt)).limit(1)
    if (latest && (latest.state === 'queued' || latest.state === 'running')) throw new RunInProgress('a check run is already under way')
    const id = crypto.randomUUID()
    await tx.insert(checkRun).values({
      id,
      businessId,
      state: 'queued',
      items: run.items,
      assets: run.assets,
      trigger: run.trigger,
      startedBy: run.startedBy,
      ...(machineId ? { executor: 'machine', machineId } : { executor: run.executor, ...(sandboxReason ? { sandboxReason } : {}) }),
    })
    return id
  })
}

/** Whether a recorded run went to a machine, whose runner claims it: then no workflow is started for it. */
export async function onMachine(db: Db, runId: string): Promise<boolean> {
  const [row] = await db.select({ executor: checkRun.executor }).from(checkRun).where(eq(checkRun.id, runId))
  return row?.executor === 'machine'
}

/** The pack sources the business's followed packs come from, by id. */
async function sourcesUsed(db: Db, businessId: string) {
  const {
    catalog,
    engine: { packs, waivers },
  } = await adoptionOf(db, businessId)
  const followed = new Set(packs)
  const used = new Map(catalog.flatMap(({ pack, source }) => (source && followed.has(pack.id) ? [[source.id, source] as const] : [])))
  return { catalog, packs, waivers, followed, used }
}

/** The business's pack sources not marked trusted, as `owner/name`: their code runs only in Vercel Sandbox, with no token. */
async function untrustedSources(db: Db, businessId: string): Promise<string[]> {
  return [...(await sourcesUsed(db, businessId)).used.values()].filter(source => !source.trusted).map(source => source.repo)
}

/** Which businesses a press of Run checks covers: the given ones with assets, all of them or the named ones among them. */
export function runScope(businesses: { slug: string; assets: number }[], wanted: 'all' | string[]): string[] {
  const named = wanted === 'all' ? undefined : new Set(wanted)
  return businesses.filter(b => b.assets > 0 && (!named || named.has(b.slug))).map(b => b.slug)
}

/** What Run checks came to for one business of a scope: its run, or why it got none. */
export type ScopedRun = { business: string; runId: string } | { business: string; skipped: string }

/**
 * A check run for each of these businesses (one each, as startCheckRun records them): a business with a run under
 * way, no assets, or not the user's is skipped, with why; the rest go on.
 */
export async function startCheckRuns(db: Db, userId: string, slugs: string[], executor: 'sandbox' | 'fake'): Promise<ScopedRun[]> {
  const outcomes: ScopedRun[] = []
  for (const slug of slugs)
    try {
      outcomes.push({ business: slug, runId: await startCheckRun(db, userId, slug, executor) })
    } catch (error) {
      if (error instanceof RunInProgress) outcomes.push({ business: slug, skipped: 'a run is under way' })
      else outcomes.push({ business: slug, skipped: error instanceof Error ? error.message : String(error) })
    }
  return outcomes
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
  /** Private sources an installation here grants, by source id: the installation and repo to make a clone token for. */
  privateSources: Map<string, { installationId: number; repoId: number }>
  /** Each followed item's check kind, by key: how long it takes is guessed from it. */
  kinds: Map<string, string | undefined>
}> {
  const [row] = await db
    .select({ run: checkRun, business, installationId: githubAccount.installationId })
    .from(checkRun)
    .innerJoin(business, eq(business.id, checkRun.businessId))
    .innerJoin(githubAccount, eq(githubAccount.id, business.accountId))
    .where(eq(checkRun.id, runId))
  if (!row) throw new Error(`no check run ${runId}`)
  const assets = await db.select().from(asset).where(eq(asset.businessId, row.business.id))
  // Only repos the account's installation still grants: GitHub refuses a token for the whole list otherwise.
  const granted = row.installationId
    ? await db
        .select({ id: installationRepo.id })
        .from(installationRepo)
        .where(and(eq(installationRepo.installationId, row.installationId), isNull(installationRepo.removedAt)))
    : []
  const grantedIds = new Set(granted.map(repo => repo.id))
  const { catalog, packs, waivers, followed, used } = await sourcesUsed(db, row.business.id)
  // The engine's source id is the row's: unique, where `o/a.b` and `o/a-b` would both slug to `o-a-b`.
  const sources: CheckSource[] = [...used.values()].map(source => ({ id: source.id, repo: source.repo, sha: source.sha }))
  const untrusted = [...used.values()].filter(source => !source.trusted).map(source => source.repo)
  // A private source is cloned through the installation that read it: the account's own, or another account's that an
  // owner of that account added it through. Its token reads that repo only and goes to the clone, never to the checks.
  const rows = new Map((await sourcesOf(db, row.business.accountId)).map(source => [source.id, source]))
  const privateSources = new Map<string, { installationId: number; repoId: number }>()
  for (const source of used.values()) {
    const stored = rows.get(source.id)
    const reader = source.private && stored ? await sourceReader(db, stored, row.installationId) : undefined
    if (reader) privateSources.set(source.id, { installationId: reader.installationId, repoId: reader.repoId })
  }
  const followedItems = catalog.filter(({ pack }) => followed.has(pack.id)).flatMap(({ pack }) => pack.entries)
  const only = new Set(row.run.assets)
  const isWaived = (slug: string, item: string) => waivers.some(w => w.item === item && (!w.asset || w.asset === slug))
  const expected = assets
    .filter(a => !only.size || only.has(a.slug))
    .flatMap(a =>
      followedItems
        .filter(item => (item.applies_to as string[]).includes(a.kind) && !isWaived(a.slug, item.key))
        .map(item => ({ asset: a.slug, item: item.key, version: item.version })),
    )
  return {
    request: {
      runId,
      business: { id: row.business.slug, name: row.business.name, packs, ...(waivers.length ? { waivers } : {}) },
      ...(sources.length ? { sources } : {}),
      ...(untrusted.length ? { untrustedSources: untrusted } : {}),
      expected,
      // read from each item's item.yml as the catalog holds it, a pack source's at the commit the run clones
      historyItems: followedItems.filter(item => 'history' in item && item.history === true).map(item => item.key),
      assets: assets.map(a => {
        const url = a.url ? validUrl(a.url) : undefined
        return { id: a.slug, kind: a.kind, ...(url ? { url } : {}), ...(a.repo ? { repo: a.repo } : {}), ...(a.appDir ? { appDir: a.appDir } : {}) }
      }),
      ...(row.run.items.length ? { items: row.run.items } : {}),
      ...(row.run.assets.length ? { onlyAssets: row.run.assets } : {}),
    },
    assets: new Map(assets.map(a => [a.slug, a.id])),
    repoIds: assets.flatMap(a => (a.repoId && grantedIds.has(a.repoId) ? [a.repoId] : [])),
    installationId: row.installationId,
    trusted: untrusted.length === 0,
    privateSources,
    kinds: new Map(
      catalog
        .filter(({ pack }) => followed.has(pack.id))
        .flatMap(({ pack }) => pack.entries.map(item => [item.key, (item as { check?: { kind?: string } }).check?.kind] as const)),
    ),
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

/** An asset a run checks, and its items in batches: one step and one sandbox each (see batches.ts). */
export interface AssetPlan {
  asset: string
  batches: string[][]
  /**
   * Set up once, in a step of its own, before its batches: a repo with several batches, or whose dependencies are
   * installed (an install and the checks after it don't fit one step).
   */
  prepare: boolean
}

/**
 * Moves a queued run to running and returns the assets it checks, in order, with their items in batches: those it
 * names (every asset when it names none) with at least one cell to fill. Empty when the run already ended (it failed
 * to start, say).
 */
export async function beginCheckRun(db: Db, runId: string): Promise<AssetPlan[]> {
  const { request, kinds } = await requestFor(db, runId)
  const [begun] = await db
    .update(checkRun)
    .set({ state: 'running', startedAt: new Date() })
    .where(and(eq(checkRun.id, runId), eq(checkRun.state, 'queued')))
    .returning({ id: checkRun.id })
  if (!begun) return []
  return request.assets
    .filter(a => !request.onlyAssets?.length || request.onlyAssets.includes(a.id))
    .map(a => {
      const cells = (request.expected ?? []).filter(cell => cell.asset === a.id).map(cell => cell.item)
      const items = request.items?.length ? cells.filter(item => request.items?.includes(item)) : cells
      const batches = batchesOf(items, kinds)
      const clone = a.kind === 'repo' && Boolean(a.repo)
      return { asset: a.id, batches, prepare: clone && (batches.length > 1 || items.some(item => INSTALL_ITEMS.has(item))) }
    })
    .filter(plan => plan.batches.length > 0)
}

/** A read-only token for `repoIds`; `packages`, where it can, one that reads only the installation's packages. */
export type TokenFor = ((installationId: number, repoIds: number[]) => Promise<string>) & {
  packages?: (installationId: number) => Promise<string | undefined>
}

/**
 * The request that checks one asset (`items` of it, or all its cells), with the run's tokens: a read-only installation
 * token for its repos unless a pack source isn't trusted, and a private source's clone token for that repo only.
 */
async function assetRequest(db: Db, runId: string, assetSlug: string, token: TokenFor | undefined, items?: string[]) {
  const { request, assets, repoIds, installationId, trusted, privateSources } = await requestFor(db, runId)
  // An untrusted pack source's checks run with no token at all.
  const githubToken = trusted && token && installationId && repoIds.length ? await token(installationId, repoIds) : undefined
  const packagesToken = githubToken && installationId ? await token?.packages?.(installationId) : undefined
  for (const source of request.sources ?? []) {
    const reader = privateSources.get(source.id)
    if (reader && token) source.token = await token(reader.installationId, [reader.repoId])
  }
  // A website's bypass secret goes to its own checks alone: not to another asset's request, nor to a repo's.
  const assetId = assets.get(assetSlug)
  const checked = request.assets.find(a => a.id === assetSlug)
  // opened for the URL this request visits: a URL changed since the request was read gets nothing
  const checkBypass = checked?.kind === 'website' && assetId ? await checkBypassOf(db, assetId, checked.url) : undefined
  if (checked && checkBypass) checked.checkBypass = checkBypass
  // Only this asset's cells (of these items): a line about another cell (check code printing one) is dropped.
  const only = items?.length ? new Set(items) : undefined
  const cells = (request.expected ?? []).filter(cell => cell.asset === assetSlug && (!only || only.has(cell.item)))
  const named = items?.length ? items : request.items
  return {
    request: {
      ...request,
      expected: cells,
      onlyAssets: [assetSlug],
      ...(named?.length ? { items: named } : {}),
      ...(githubToken ? { githubToken } : {}),
      ...(packagesToken ? { packagesToken } : {}),
    } satisfies CheckRequest,
    assets,
    cells,
  }
}

/**
 * Sets an asset up once for its batches (its clone, its dependencies) where the executor can, and returns what its
 * batches start from; undefined where there is nothing to set up. Throws when setting up fails: the batches then set
 * themselves up.
 */
export async function prepareRunAsset(
  db: Db,
  runId: string,
  assetSlug: string,
  items: string[],
  executor: Executor,
  token?: TokenFor,
  signal?: AbortSignal,
): Promise<Prepared | undefined> {
  if (!executor.prepare) return undefined
  const { request } = await assetRequest(db, runId, assetSlug, token, items)
  return executor.prepare(request, signal)
}

/** One batch of an asset: `items` of it (all its cells when absent), started from what `prepareRunAsset` made. */
export interface Batch {
  items?: string[]
  prepared?: Prepared
  /** How the outcome names it: `camasys (batch 2 of 3)`. */
  label?: string
}

/**
 * Checks one asset of a running run, or a batch of its items, and stores each result as it arrives. Never throws for
 * the checks themselves: a sandbox that fails or runs out of time is the outcome, and the results it stored stay.
 * `token` gives a read-only installation token for the business's repos (absent: repo checks see only public repos).
 * `signal` ends the checks before their Function is killed.
 */
export async function checkRunAsset(
  db: Db,
  runId: string,
  assetSlug: string,
  executor: Executor,
  token?: TokenFor,
  signal?: AbortSignal,
  batch: Batch = {},
): Promise<AssetOutcome> {
  const name = batch.label ?? assetSlug
  const [run] = await db.select({ state: checkRun.state }).from(checkRun).where(eq(checkRun.id, runId))
  // A run failed meanwhile (the stale sweep, say) isn't brought back by a late step.
  if (run?.state !== 'running') return { asset: name, exitCode: 1, error: 'the run had already ended', stderr: '' }
  try {
    const { request, assets, cells } = await assetRequest(db, runId, assetSlug, token, batch.items)
    const expected = new Set(cells.map(cell => `${cell.asset}:${cell.item}`))
    const ours = (line: string) => {
      const value = parseLine(line) as { type?: string; asset?: string; item?: string } | undefined
      return value?.type !== 'result' || expected.has(`${value.asset}:${resolveItem(String(value.item))}`)
    }
    const { exitCode, stderr } = await executor.run(
      { ...request, ...(batch.prepared ? { prepared: batch.prepared } : {}) },
      async line => {
        if (ours(line)) await ingestLine(db, runId, assets, line)
      },
      signal,
    )
    return { asset: name, exitCode, stderr: stderr.trim().slice(-ASSET_STDERR_MAX), ...(signal?.aborted ? { error: ranOutOfTime } : {}) }
  } catch (error) {
    return { asset: name, exitCode: 1, error: signal?.aborted ? ranOutOfTime : message(error).slice(0, 1000), stderr: '' }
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
export async function executeCheckRun(db: Db, runId: string, executor: Executor, token?: TokenFor, signal?: AbortSignal): Promise<void> {
  try {
    const outcomes: AssetOutcome[] = []
    for (const { asset, batches } of await beginCheckRun(db, runId))
      for (const [i, items] of batches.entries())
        outcomes.push(
          await checkRunAsset(
            db,
            runId,
            asset,
            executor,
            token,
            signal,
            batches.length > 1 ? { items, label: `${asset} (batch ${i + 1} of ${batches.length})` } : {},
          ),
        )
    await finishCheckRun(db, runId, outcomes)
  } catch (error) {
    await failRun(db, runId, error)
    throw error
  }
}

/**
 * Fails the runs left queued or running with nothing new (no start, no result) for STALE_MS: their process was
 * stopped (a Function time limit, a crash) before it could end them. A run bound to a machine goes by its runner's
 * claim and reports instead (see staleMachineRuns). One business's, or every business's.
 */
export async function failStale(db: Db, businessId?: string, now = Date.now()): Promise<void> {
  const live = inArray(checkRun.state, ['queued', 'running'])
  const rows = await db
    .select({
      id: checkRun.id,
      state: checkRun.state,
      executor: checkRun.executor,
      machineId: checkRun.machineId,
      createdAt: checkRun.createdAt,
      startedAt: checkRun.startedAt,
      lastReportAt: checkRun.lastReportAt,
    })
    .from(checkRun)
    .where(businessId ? and(eq(checkRun.businessId, businessId), live) : live)
  if (!rows.length) return
  const onMachines = rows.filter(row => row.executor === 'machine')
  const seen = new Map(onMachines.map(row => [row.id, row]))
  for (const [id, why] of await staleMachineRuns(db, onMachines, now)) {
    const row = seen.get(id)!
    // A run its runner claimed or reported on since it was read here isn't failed for what it was then.
    await failRun(db, id, why, { state: row.state === 'queued' ? 'queued' : 'running', lastReportAt: row.lastReportAt })
  }
  const elsewhere = rows.filter(row => row.executor !== 'machine')
  if (!elsewhere.length) return
  const latest = new Map(
    (
      await db
        .select({ run: result.checkRunId, at: max(result.checkedAt) })
        .from(result)
        .where(
          inArray(
            result.checkRunId,
            elsewhere.map(row => row.id),
          ),
        )
        .groupBy(result.checkRunId)
    ).map(row => [row.run, row.at]),
  )
  const lastSign = (row: (typeof rows)[number]) => Math.max(row.createdAt.getTime(), row.startedAt?.getTime() ?? 0, latest.get(row.id)?.getTime() ?? 0)
  for (const row of elsewhere) {
    if (now - lastSign(row) < STALE_MS) continue
    const minutes = Math.round((now - lastSign(row)) / 60_000)
    await failRun(
      db,
      row.id,
      `it stopped reporting: nothing new for ${minutes} min, so whatever ran it was stopped (a time limit or a crash) before it could end the run. The results it stored are kept.`,
    )
  }
}
