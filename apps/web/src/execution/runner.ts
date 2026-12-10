// A check run on a member's machine, as its runner sees it: claimed with everything a sandbox would get, reported line
// by line (the engine's NDJSON), finished with what each asset came to. Only the machine the run is bound to may.
import { and, asc, eq } from 'drizzle-orm'
import { checkBypassOf } from '../businesses/index.ts'
import { resolveItem } from '../catalog/index.ts'
import { type Db, schema } from '../db/index.ts'
import { parseLine } from '../grid/index.ts'
import type { Machine } from '../machines/index.ts'
import { ingestLine } from '../results/index.ts'
import type { CheckRequest } from './executor.ts'
import { NO_BYPASS_ON_MEMBER, roleIn } from './machine.ts'
import { type AssetOutcome, failRun, finishCheckRun, requestFor, type TokenFor } from './runs.ts'
import { checkoutPlan, itemsOf, NPM_LATEST_ITEMS } from './sandbox.ts'

const { checkRun, machine } = schema

/** At most this many lines per report, and this long each (a result's evidence is far shorter). */
export const CHECK_REPORT_LINES = 500
export const CHECK_LINE_MAX = 256_000

/** A runner's request about a run that isn't one of its machine's. */
export class CheckRunRefused extends Error {}

/**
 * A runner's report that doesn't start where the app is: its first line isn't the next the run expects (a report whose
 * answer was lost, say). `reported` is how many lines the app has: the runner sends again from there.
 */
export class CheckReportOutOfStep extends Error {
  constructor(readonly reported: number) {
    super(`the app has ${reported} lines of this run: send from there`)
  }
}

/**
 * What a runner gets for a check run it claimed: the request with the run's own tokens. Never a deployment secret
 * (GH_PACKAGES_TOKEN, PSI_KEY): the machine uses its own npm and gh sign-in, and its own PageSpeed key.
 */
export interface CheckJob {
  id: string
  request: CheckRequest
  /**
   * The repo assets to check out, as a sandbox would: with all their history for an item that reads it (gitleaks),
   * installed for one that runs the repo's linter and tsc, and their private packages' latest versions read first for
   * deps-current. The runner knows no items itself.
   */
  checkouts: { asset: string; history: boolean; install: boolean; npmLatest: boolean }[]
  /**
   * The machine's person isn't an owner of the account: the run carries no GitHub App token and no bypass secret, and
   * the runner reads the repos, private pack sources and packages with their own git and gh sign-in instead.
   */
  ownCredentials: boolean
}

/** What a claimed run gets from the deployment: installation tokens scoped to the run, and nothing else. */
export interface ClaimSecrets {
  token?: TokenFor
}

/**
 * The machine's oldest queued check run, now running, as a job. To an owner of the account (as of now): the run's
 * request with a read-only installation token for its repos, the packages token for the install, a clone token for
 * each private pack source, and each website's bypass secret. To a member: none of these (`ownCredentials`; the
 * websites that went without a bypass secret are in `bypassWithheld`). Undefined when none waits. A run that can't be
 * handed over (its person no longer in the account, a pack source no longer trusted, GitHub refusing a token) is
 * failed with why, never left running, and nothing of it is handed over.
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
    .returning({ id: checkRun.id, businessId: checkRun.businessId })
  if (!begun) return undefined
  try {
    const { request, assets, repoIds, installationId, trusted, privateSources } = await requestFor(db, begun.id)
    // As of now: someone who left the account gets nothing of it; only owners get its tokens and bypass secrets.
    const [account] = await db
      .select({ id: schema.githubAccount.id, name: schema.githubAccount.name })
      .from(schema.business)
      .innerJoin(schema.githubAccount, eq(schema.githubAccount.id, schema.business.accountId))
      .where(eq(schema.business.id, begun.businessId))
    const role = account ? await roleIn(db, account.id, row.userId) : undefined
    if (!account || !role)
      throw new Error(
        `your GitHub account is no longer a member of ${account?.name ?? "this business's account"}, so its checks don't run on your machine; someone in it can run them again`,
      )
    const owner = role === 'owner'
    if (!trusted)
      throw new Error(
        `a pack source of this business isn't trusted any more (${request.untrustedSources?.join(', ')}), so its checks don't run on your machine; run it again and it will use Vercel Sandbox`,
      )
    // A member's machine gets no App token: it reads with its person's own git and gh sign-in.
    const token = owner ? secrets.token : undefined
    const githubToken = token && installationId && repoIds.length ? await token(installationId, repoIds) : undefined
    // The App's packages token alone, never the deployment's PAT; none for a run without a repo token.
    const packagesToken = githubToken && installationId ? await token?.packages?.(installationId) : undefined
    for (const source of request.sources ?? []) {
      const reader = privateSources.get(source.id)
      if (reader && token) source.token = await token(reader.installationId, [reader.repoId])
    }
    // Each website's own bypass secret, for the URL the run visits: the runner hands it to that website's checks alone.
    // A website that has one goes without it on a non-owner's machine, and its log and failed cells say so.
    const only = new Set(request.onlyAssets ?? [])
    const withheld: string[] = []
    for (const checked of request.assets) {
      const assetId = assets.get(checked.id)
      if (checked.kind !== 'website' || !assetId || (only.size && !only.has(checked.id))) continue
      const bypass = await checkBypassOf(db, assetId, checked.url)
      if (bypass && owner) checked.checkBypass = bypass
      else if (bypass) withheld.push(checked.id)
    }
    if (withheld.length) await db.update(checkRun).set({ bypassWithheld: withheld }).where(eq(checkRun.id, begun.id))
    const handed: CheckRequest = { ...request, ...(githubToken ? { githubToken } : {}), ...(packagesToken ? { packagesToken } : {}) }
    return {
      id: begun.id,
      ownCredentials: !owner,
      request: handed,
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

/** Stores one engine line of a run: `ingestLine`, which tests replace to fail one. */
type Ingest = (db: Db, runId: string, assets: Map<string, string>, line: string) => Promise<unknown>

/**
 * Takes a runner's report: the engine's next lines, in order, starting at line `from` of the run, which must be the
 * next the app expects (CheckReportOutOfStep otherwise: the runner sends again from where the app is). Each result
 * for a cell the run fills is stored, and the lines counted, in one transaction: lines are stored once, or not at all
 * and sent again. Any other line is not stored. Answers whether to stop: the run ended here (it was found lost, say).
 */
export async function reportCheckRun(
  db: Db,
  row: Machine,
  runId: string,
  report: { from: number; lines: string[] },
  now = new Date(),
  ingest: Ingest = ingestLine,
): Promise<{ stop: boolean }> {
  if (report.lines.length > CHECK_REPORT_LINES) throw new CheckRunRefused(`at most ${CHECK_REPORT_LINES} lines a report`)
  const first = await runOf(db, row, runId)
  // A busy runner skips its heartbeats: its reports keep the machine online.
  await db.update(machine).set({ lastSeenAt: now }).where(eq(machine.id, row.id))
  if (first.state !== 'running') return { stop: true }
  const results = report.lines.filter(line => line.length <= CHECK_LINE_MAX && (parseLine(line) as { type?: string } | undefined)?.type === 'result')
  let expected = new Set<string>()
  let assets = new Map<string, string>()
  if (results.length) {
    const read = await requestFor(db, runId)
    const named = read.request.items?.length ? new Set(read.request.items) : undefined
    expected = new Set((read.request.expected ?? []).filter(cell => !named || named.has(cell.item)).map(cell => `${cell.asset}:${cell.item}`))
    assets = read.assets
  }
  return db.transaction(async tx => {
    // Held until the lines are stored and counted: a report sent twice at once waits here, then is out of step.
    const [run] = await tx.select().from(checkRun).where(eq(checkRun.id, runId)).for('update')
    if (!run || run.state !== 'running') return { stop: true }
    if (run.reported !== report.from) throw new CheckReportOutOfStep(run.reported)
    const withheld = new Set(run.bypassWithheld)
    for (const line of results) {
      const value = parseLine(line) as { asset?: string; item?: string; state?: string; evidence?: unknown }
      if (!expected.has(`${value.asset}:${resolveItem(String(value.item))}`)) continue
      // A website checked without its bypass secret: a failure may be its firewall's, and the cell says so.
      const blocked = withheld.has(String(value.asset)) && (value.state === 'fail' || value.state === 'error')
      await ingest(tx, runId, assets, blocked ? JSON.stringify({ ...value, evidence: withBypassNote(value.evidence) }) : line)
    }
    await tx
      .update(checkRun)
      .set({ reported: report.from + report.lines.length, lastReportAt: now })
      .where(eq(checkRun.id, runId))
    return { stop: false }
  })
}

/** A failed cell's evidence, then why the website's firewall may be behind it. */
const withBypassNote = (evidence: unknown) => [typeof evidence === 'string' ? evidence : '', NO_BYPASS_ON_MEMBER].filter(Boolean).join('\n')

/**
 * The runner's last word on a run: what each asset came to, which ends it as a sandbox run ends (finishCheckRun). The
 * log of each website that went without its bypass secret starts by saying so.
 */
export async function finishMachineRun(db: Db, row: Machine, runId: string, outcomes: AssetOutcome[], now = new Date()): Promise<void> {
  const run = await runOf(db, row, runId)
  await db.update(machine).set({ lastSeenAt: now }).where(eq(machine.id, row.id))
  const withheld = new Set(run.bypassWithheld)
  await finishCheckRun(
    db,
    runId,
    outcomes.map(o => (withheld.has(o.asset) ? { ...o, stderr: [NO_BYPASS_ON_MEMBER, o.stderr].filter(Boolean).join('\n') } : o)),
  )
}
