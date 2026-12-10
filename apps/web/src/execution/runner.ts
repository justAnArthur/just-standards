// A check run on a member's machine, as its runner sees it: claimed with everything a sandbox would get, reported line
// by line (the engine's NDJSON), finished with what each asset came to. Only the machine the run is bound to may.
import { and, asc, eq, sql } from 'drizzle-orm'
import { checkBypassOf } from '../businesses/index.ts'
import { resolveItem } from '../catalog/index.ts'
import { type Db, schema } from '../db/index.ts'
import { parseLine } from '../grid/index.ts'
import type { Machine } from '../machines/index.ts'
import { ingestLine } from '../results/index.ts'
import type { CheckRequest } from './executor.ts'
import { type AssetOutcome, failRun, finishCheckRun, requestFor, type TokenFor } from './runs.ts'
import { checkoutPlan, itemsOf, NPM_LATEST_ITEMS, packagesTokenOf } from './sandbox.ts'

const { checkRun, machine } = schema

/** At most this many lines per report, and this long each (a result's evidence is far shorter). */
export const CHECK_REPORT_LINES = 500
export const CHECK_LINE_MAX = 256_000

/** A runner's request about a run that isn't one of its machine's. */
export class CheckRunRefused extends Error {}

/** What a runner gets for a check run it claimed: the request with its tokens, as a sandbox gets it, and the PageSpeed key. */
export interface CheckJob {
  id: string
  request: CheckRequest
  psiKey?: string
  /**
   * The repo assets to check out, as a sandbox would: with all their history for an item that reads it (gitleaks),
   * installed for one that runs the repo's linter and tsc, and their private packages' latest versions read first for
   * deps-current. The runner knows no items itself.
   */
  checkouts: { asset: string; history: boolean; install: boolean; npmLatest: boolean }[]
}

/** What the deployment hands a claimed run: the installation tokens, GH_PACKAGES_TOKEN and PSI_KEY. */
export interface ClaimSecrets {
  token?: TokenFor
  packagesPat?: string
  psiKey?: string
}

/**
 * The machine's oldest queued check run, now running, as a job: the run's request with a read-only installation token
 * for its repos, the packages token for the install, a clone token for each private pack source, and each website's
 * bypass secret. Undefined when none waits. A run that can't be handed over (a pack source no longer trusted, GitHub
 * refusing a token) is failed with why, never left running.
 */
export async function claimCheckRun(db: Db, row: Machine, secrets: ClaimSecrets, now = new Date()): Promise<CheckJob | undefined> {
  const [next] = await db
    .select({ id: checkRun.id })
    .from(checkRun)
    .where(and(eq(checkRun.machineId, row.id), eq(checkRun.executor, 'machine'), eq(checkRun.state, 'queued')))
    .orderBy(asc(checkRun.createdAt))
    .limit(1)
  if (!next) return undefined
  const [begun] = await db
    .update(checkRun)
    .set({ state: 'running', startedAt: now, lastReportAt: now })
    .where(and(eq(checkRun.id, next.id), eq(checkRun.state, 'queued')))
    .returning({ id: checkRun.id })
  if (!begun) return undefined
  try {
    const { request, assets, repoIds, installationId, trusted, privateSources } = await requestFor(db, begun.id)
    if (!trusted)
      throw new Error(
        `a pack source of this business isn't trusted any more (${request.untrustedSources?.join(', ')}), so its checks don't run on a member's machine; run it again and it will use Vercel Sandbox`,
      )
    const { token } = secrets
    const githubToken = token && installationId && repoIds.length ? await token(installationId, repoIds) : undefined
    const appPackages = githubToken && installationId ? await token?.packages?.(installationId) : undefined
    // As in the sandbox: the deployment's PAT, else the App's packages token, and none for a run without a repo token.
    const packagesToken = packagesTokenOf(
      { ...request, ...(githubToken ? { githubToken } : {}), ...(appPackages ? { packagesToken: appPackages } : {}) },
      secrets.packagesPat,
    )
    for (const source of request.sources ?? []) {
      const reader = privateSources.get(source.id)
      if (reader && token) source.token = await token(reader.installationId, [reader.repoId])
    }
    // Each website's own bypass secret, for the URL the run visits: the runner hands it to that website's checks alone.
    const only = new Set(request.onlyAssets ?? [])
    for (const checked of request.assets) {
      const assetId = assets.get(checked.id)
      if (checked.kind !== 'website' || !assetId || (only.size && !only.has(checked.id))) continue
      const bypass = await checkBypassOf(db, assetId, checked.url)
      if (bypass) checked.checkBypass = bypass
    }
    const handed: CheckRequest = { ...request, ...(githubToken ? { githubToken } : {}), ...(packagesToken ? { packagesToken } : {}) }
    return {
      id: begun.id,
      request: handed,
      ...(secrets.psiKey ? { psiKey: secrets.psiKey } : {}),
      checkouts: checkoutPlan(handed).map(plan => ({
        asset: plan.asset.id,
        history: plan.history,
        install: plan.install,
        npmLatest: itemsOf(handed, plan.asset.id).some(item => NPM_LATEST_ITEMS.has(item)),
      })),
    }
  } catch (error) {
    await failRun(db, begun.id, `it couldn't be handed to your machine: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

/** A run of this machine's, or a refusal. */
async function runOf(db: Db, row: Machine, runId: string) {
  const [run] = await db.select().from(checkRun).where(eq(checkRun.id, runId))
  if (!run || run.executor !== 'machine' || run.machineId !== row.id) throw new CheckRunRefused('no such check run on this machine')
  return run
}

/**
 * Takes a runner's report: the engine's new lines, in order, from line `from` of the run (lines already taken, from a
 * report whose answer was lost, are dropped). Each result for a cell the run fills is stored; any other line is not.
 * Answers whether to stop: the run ended here (it was found lost, say), so the runner stops its checks.
 */
export async function reportCheckRun(
  db: Db,
  row: Machine,
  runId: string,
  report: { from: number; lines: string[] },
  now = new Date(),
): Promise<{ stop: boolean }> {
  if (report.lines.length > CHECK_REPORT_LINES) throw new CheckRunRefused(`at most ${CHECK_REPORT_LINES} lines a report`)
  // A busy runner skips its heartbeats: its reports keep the machine online.
  await db.update(machine).set({ lastSeenAt: now }).where(eq(machine.id, row.id))
  // The lines are counted before they are stored, so a report sent twice at once stores them once.
  for (let attempt = 0; attempt < 3; attempt++) {
    const run = await runOf(db, row, runId)
    if (run.state !== 'running') return { stop: true }
    const fresh = report.lines.slice(Math.max(0, run.reported - report.from))
    const [counted] = await db
      .update(checkRun)
      .set({ reported: sql`${checkRun.reported} + ${fresh.length}`, lastReportAt: now })
      .where(and(eq(checkRun.id, runId), eq(checkRun.state, 'running'), eq(checkRun.reported, run.reported)))
      .returning({ id: checkRun.id })
    if (!counted) continue
    const results = fresh.filter(line => line.length <= CHECK_LINE_MAX && (parseLine(line) as { type?: string } | undefined)?.type === 'result')
    if (results.length) {
      const { request, assets } = await requestFor(db, runId)
      const named = request.items?.length ? new Set(request.items) : undefined
      const expected = new Set((request.expected ?? []).filter(cell => !named || named.has(cell.item)).map(cell => `${cell.asset}:${cell.item}`))
      for (const line of results) {
        const value = parseLine(line) as { asset?: string; item?: string }
        if (expected.has(`${value.asset}:${resolveItem(String(value.item))}`)) await ingestLine(db, runId, assets, line)
      }
    }
    return { stop: false }
  }
  // Not a refusal: the runner sends the report again.
  throw new Error('the run’s reports crossed: send it again')
}

/** The runner's last word on a run: what each asset came to, which ends it as a sandbox run ends (finishCheckRun). */
export async function finishMachineRun(db: Db, row: Machine, runId: string, outcomes: AssetOutcome[], now = new Date()): Promise<void> {
  await runOf(db, row, runId)
  await db.update(machine).set({ lastSeenAt: now }).where(eq(machine.id, row.id))
  await finishCheckRun(db, runId, outcomes)
}
