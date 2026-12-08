// Fix runs on a member's machine: started from a failing cell, claimed by that machine's runner, reported line by
// line, asked about in the app, ended by the runner (or found lost when it stops reporting).
import { randomUUID } from 'node:crypto'
import type { CellRun, Worker } from '@justanarthur/modo-ui-standards'
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { adoptionOf } from '../businesses/index.ts'
import { type Db, schema } from '../db/index.ts'
import { type Machine, ONLINE_MS, workersOf } from '../machines/index.ts'
import { type FixLine, questionIn } from '../transcript/index.ts'

const { fixRun, fixEvent, fixQuestion, machine, asset, business, membership } = schema

export type FixRunRow = typeof fixRun.$inferSelect
export type FixState = FixRunRow['state']

/** A queued run its machine hasn't claimed in this long is given up. */
export const CLAIM_MS = 10 * 60_000
/** A running run whose runner hasn't reported in this long is lost: the runner reports at least every few seconds. */
export const REPORT_MS = 2 * 60_000
/** At most this many lines per report, this long each, and this many in a run. */
export const REPORT_LINES = 500
export const LINE_MAX = 64_000
export const RUN_LINES = 50_000
/** At most this many items in one run, and this many questions. */
export const RUN_ITEMS = 20
export const RUN_QUESTIONS = 500
/** A question nobody answers in this long is denied, so the run goes on (and ends) without the person. */
export const ANSWER_MS = 20 * 60_000
/** A run is stopped after this long, whatever it is doing. */
export const RUN_MS = 3 * 60 * 60_000

export class FixError extends Error {}

/** A preset someone can fix with: on one of their machines that is online and has a checkout of the asset's repo. */
export interface FixTarget {
  /** `machineId:workerId`, what the start takes. */
  ref: string
  /** `careful@studio`, what the picker shows. */
  name: string
  machine: string
  worker: Worker
}

type Checkout = { repo: string; path: string }
const hasCheckout = (row: Pick<Machine, 'checkouts'>, repo: string) =>
  (row.checkouts as Checkout[]).some(checkout => checkout.repo.toLowerCase() === repo.toLowerCase())

/** The repo an asset's fix runs in: its own, or its business's for a website. */
export async function repoOfAsset(db: Db, row: typeof asset.$inferSelect): Promise<string | undefined> {
  if (row.repo) return row.repo
  // A website's code is its business's repo.
  const [repo] = await db
    .select({ repo: asset.repo })
    .from(asset)
    .where(and(eq(asset.businessId, row.businessId), eq(asset.kind, 'repo')))
    .orderBy(asset.name)
    .limit(1)
  return repo?.repo ?? undefined
}

/**
 * The presets a person can fix an asset with, and why there are none: no machine, none online, none with the repo.
 * Names are `preset@machine`, with the machine's id cut in when two machines share a name.
 */
export async function fixTargets(db: Db, userId: string, repo: string | undefined, now = new Date()): Promise<{ targets: FixTarget[]; none?: string }> {
  if (!repo) return { targets: [], none: 'This asset has no repo to fix in.' }
  const machines = await db
    .select()
    .from(machine)
    .where(and(eq(machine.userId, userId), isNull(machine.revokedAt)))
  if (!machines.length) return { targets: [], none: 'Connect a machine to run fixes on: see Machines.' }
  const online = machines.filter(row => row.lastSeenAt && now.getTime() - row.lastSeenAt.getTime() < ONLINE_MS)
  if (!online.length) return { targets: [], none: 'None of your machines is online: start its runner.' }
  const ready = online.filter(row => hasCheckout(row, repo))
  if (!ready.length) return { targets: [], none: `None of your online machines has a checkout of ${repo}: clone it under ~/Projects.` }
  const names = new Map<string, number>()
  for (const row of ready) names.set(row.name, (names.get(row.name) ?? 0) + 1)
  const targets: FixTarget[] = []
  for (const row of ready) {
    const label = (names.get(row.name) ?? 0) > 1 ? `${row.name}-${row.id.slice(0, 4)}` : row.name
    for (const preset of await workersOf(db, row.id))
      targets.push({
        ref: `${row.id}:${preset.id}`,
        name: `${preset.id}@${label}`,
        machine: row.name,
        worker: {
          id: `${preset.id}@${label}`,
          runtime: 'claude-code',
          profile: preset.profile,
          model: preset.model,
          effort: preset.effort,
          permission_mode: preset.permissionMode,
          allow: preset.allow,
        },
      })
  }
  return targets.length ? { targets } : { targets, none: 'Your machines have no worker presets: add one in Machines.' }
}

/**
 * Starts a fix of some items of one asset with one of the person's presets: queued until its machine's runner claims
 * it. Each item must be a standard of the asset from a pack whose code may run on a member's machine (built in, or
 * from a source an owner trusts). Refused while another run is on one of those cells.
 */
export async function startFix(
  db: Db,
  userId: string,
  input: { businessId: string; assetId: string; items: string[]; ref: string },
  now = new Date(),
): Promise<string> {
  const [row] = await db
    .select()
    .from(asset)
    .where(and(eq(asset.id, input.assetId), eq(asset.businessId, input.businessId)))
  if (!row) throw new FixError('no such asset')
  const items = [...new Set(input.items)]
  if (!items.length || items.length > RUN_ITEMS || items.some(item => !/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(item)))
    throw new FixError(`a fix takes 1 to ${RUN_ITEMS} items, as pack/item`)
  const { catalog, engine } = await adoptionOf(db, input.businessId)
  const adopted = new Set(engine.packs.map(pack => pack.split('@')[0]!))
  for (const key of items) {
    const entry = catalog.find(({ pack }) => pack.id === key.split('/')[0])
    const item = entry?.pack.entries.find(e => e.key === key)
    if (!entry || !item || !adopted.has(entry.pack.id) || !(item.applies_to as string[]).includes(row.kind))
      throw new FixError(`${key} isn’t a standard of this asset`)
    if (entry.source && !entry.source.trusted)
      throw new FixError(`${key} comes from ${entry.source.repo}, which an owner hasn’t marked trusted: its checks would run on your machine`)
  }
  const { targets, none } = await fixTargets(db, userId, await repoOfAsset(db, row), now)
  const target = targets.find(t => t.ref === input.ref)
  if (!target) throw new FixError(none ?? 'that preset isn’t on one of your online machines with this repo')
  await expireRuns(db, now)
  const [machineId, workerId] = [input.ref.slice(0, input.ref.indexOf(':')), input.ref.slice(input.ref.indexOf(':') + 1)]
  const [preset] = (await workersOf(db, machineId)).filter(p => p.id === workerId)
  if (!preset) throw new FixError('that preset is gone')
  const id = randomUUID()
  await db.transaction(async tx => {
    // One start at a time per asset, so two presses can't both queue a fix of the same cell.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${row.id}))`)
    const busy = await tx
      .select({ items: fixRun.items })
      .from(fixRun)
      .where(and(eq(fixRun.assetId, row.id), inArray(fixRun.state, ['queued', 'running'])))
    if (busy.some(run => run.items.some(item => items.includes(item)))) throw new FixError('a fix of this cell is already under way')
    await tx.insert(fixRun).values({
      id,
      businessId: input.businessId,
      assetId: row.id,
      items,
      machineId,
      workerId,
      preset: {
        id: workerId,
        runtime: 'claude-code',
        profile: preset.profile,
        model: preset.model,
        effort: preset.effort,
        permission_mode: preset.permissionMode,
        allow: preset.allow,
        max_cost_usd: preset.maxCostUsd,
      },
      startedBy: userId,
      createdAt: now,
    })
  })
  return id
}

/**
 * Runs nobody will finish: queued and never claimed (not counting the wait behind a run on the same machine, which
 * does one at a time), running with a runner gone quiet, or running past the longest a fix may.
 */
export async function expireRuns(db: Db, now = new Date()): Promise<void> {
  await db
    .update(fixRun)
    .set({ state: 'failed', error: 'its machine didn’t pick it up: is the runner running?', finishedAt: now })
    .where(
      and(
        eq(fixRun.state, 'queued'),
        lt(fixRun.createdAt, new Date(now.getTime() - CLAIM_MS)),
        sql`not exists (select 1 from fix_run as busy where busy.machine_id = ${fixRun.machineId} and busy.state = 'running')`,
      ),
    )
  // Dates go through the column (lt), never raw into sql``: postgres-js can't send a Date it has no type for.
  const quiet = new Date(now.getTime() - REPORT_MS)
  await db
    .update(fixRun)
    .set({ state: 'failed', error: 'its runner stopped reporting: the machine went offline or the runner was stopped', finishedAt: now })
    .where(and(eq(fixRun.state, 'running'), or(lt(fixRun.lastReportAt, quiet), and(isNull(fixRun.lastReportAt), lt(fixRun.claimedAt, quiet)))))
  await db
    .update(fixRun)
    .set({ state: 'stopped', stopRequested: true, error: 'it ran for 3 hours, the longest a fix may', finishedAt: now })
    .where(and(eq(fixRun.state, 'running'), lt(fixRun.claimedAt, new Date(now.getTime() - RUN_MS))))
}

/** What a runner gets for a run it claimed: the workspace to write and the command's arguments. */
export interface FixJob {
  id: string
  /** The engine's business, with the one asset: `businesses/<id>.yml`. */
  business: {
    id: string
    name: string
    packs: string[]
    waivers?: { item: string; asset?: string; reason: string; until?: string }[]
    assets: { id: string; kind: string; url?: string; repo: string; stack?: string }[]
  }
  asset: string
  repo: string
  items: string[]
  /** The engine's worker: `workers.yml`. */
  worker: Record<string, unknown>
  /** Git pack sources of the business's packs, at their commits: only trusted ones. */
  sources: { id: string; repo: string; sha: string }[]
}

/** The machine's oldest queued run, now running, as a job; none when nothing waits. */
export async function claimJob(db: Db, row: Machine, now = new Date()): Promise<FixJob | undefined> {
  await expireRuns(db, now)
  const [next] = await db
    .select({ id: fixRun.id })
    .from(fixRun)
    .where(and(eq(fixRun.machineId, row.id), eq(fixRun.state, 'queued')))
    .orderBy(asc(fixRun.createdAt))
    .limit(1)
  if (!next) return undefined
  const [run] = await db
    .update(fixRun)
    .set({ state: 'running', claimedAt: now, lastReportAt: now })
    .where(and(eq(fixRun.id, next.id), eq(fixRun.state, 'queued')))
    .returning()
  if (!run) return undefined
  const [found] = await db.select({ asset, business }).from(asset).innerJoin(business, eq(business.id, asset.businessId)).where(eq(asset.id, run.assetId))
  const repo = found && (await repoOfAsset(db, found.asset))
  if (!found || !repo) {
    await endRun(db, run.id, 'failed', 'its asset has no repo any more', now)
    return undefined
  }
  const { catalog, engine } = await adoptionOf(db, found.business.id)
  // The engine loads every pack the business lists, so each needs its source; only trusted sources' code goes to a
  // member's machine. Packs of other sources are left out (the run's own items were trusted when it started).
  const untrusted = new Set(catalog.flatMap(({ pack, source }) => (source && !source.trusted ? [pack.id] : [])))
  if (run.items.some(item => untrusted.has(item.split('/')[0]!))) {
    await endRun(db, run.id, 'failed', 'its pack’s source isn’t trusted any more', now)
    return undefined
  }
  const packs = engine.packs.filter(pack => !untrusted.has(pack.split('@')[0]!))
  const kept = new Set(packs.map(pack => pack.split('@')[0]!))
  const waivers = engine.waivers.filter(waiver => kept.has(waiver.item.split('/')[0]!))
  const sources = new Map(
    catalog.flatMap(({ pack, source }) =>
      source?.trusted && kept.has(pack.id) ? [[source.id, { id: source.id, repo: source.repo, sha: source.sha }] as const] : [],
    ),
  )
  const a = found.asset
  return {
    id: run.id,
    business: {
      id: found.business.slug,
      name: found.business.name,
      packs,
      ...(waivers.length ? { waivers } : {}),
      assets: [{ id: a.slug, kind: a.kind, ...(a.url ? { url: a.url } : {}), repo, ...(a.stack ? { stack: a.stack } : {}) }],
    },
    asset: a.slug,
    repo,
    items: run.items,
    worker: run.preset as Record<string, unknown>,
    sources: [...sources.values()],
  }
}

async function endRun(db: Db, id: string, state: Exclude<FixState, 'queued' | 'running'>, error: string | undefined, now: Date) {
  await db
    .update(fixRun)
    .set({ state, error: error ?? null, finishedAt: now })
    .where(and(eq(fixRun.id, id), inArray(fixRun.state, ['queued', 'running'])))
}

/** A run of this machine that is still running, or a refusal. */
async function runningOn(db: Db, row: Machine, runId: string): Promise<FixRunRow> {
  const [run] = await db.select().from(fixRun).where(eq(fixRun.id, runId))
  if (!run || run.machineId !== row.id) throw new FixError('no such run on this machine')
  if (run.state !== 'running') throw new FixError(`the run is ${run.state}`)
  return run
}

const RECORD_STATES = new Set(['done', 'failed', 'stopped'])

/** An answer as the runner applies it: with the tool's input, which Claude Code runs as given. */
export interface FixAnswer {
  requestId: string
  behavior: 'allow' | 'deny'
  message?: string
  input?: Record<string, unknown>
}

/**
 * Takes a runner's report: its new lines, in order, from line `from` of the run (lines the app already has, from a
 * report whose answer was lost, are dropped). A `run` line updates the record (and ends the run when it says so); a
 * permission question is kept for the app to answer. Back go whether to stop and every answer the runner hasn't
 * acknowledged (`acked`): an answer whose response was lost comes again.
 */
export async function reportRun(
  db: Db,
  row: Machine,
  runId: string,
  report: { lines: { kind: FixLine['kind']; line: string }[]; from?: number; acked?: string[] },
  now = new Date(),
): Promise<{ stop: boolean; answers: FixAnswer[] }> {
  const run = await runningOn(db, row, runId)
  if (report.lines.length > REPORT_LINES) throw new FixError(`at most ${REPORT_LINES} lines a report`)
  const skip = report.from === undefined ? 0 : Math.max(0, run.events - report.from)
  const fresh = report.lines.slice(skip)
  const room = Math.max(0, RUN_LINES - run.events)
  const kept = fresh.slice(0, room).map(({ kind, line }) => ({ kind, line: line.length > LINE_MAX ? line.slice(0, LINE_MAX) : line }))
  let record: Record<string, unknown> | undefined
  let ended: string | undefined
  const questions: { requestId: string; tool: string; input: Record<string, unknown> }[] = []
  for (const { kind, line } of fresh) {
    if (kind === 'run') {
      try {
        const value = JSON.parse(line) as { event?: string; run?: Record<string, unknown> }
        if (value.run && typeof value.run === 'object') {
          record = value.run
          if (value.event === 'finished' && RECORD_STATES.has(String(value.run.state))) ended = String(value.run.state)
        }
      } catch {
        // A line that isn't JSON is kept as it came, and changes nothing.
      }
    }
    if (kind === 'claude') {
      const question = questionIn(line)
      if (question) questions.push(question)
    }
  }
  await db.transaction(async tx => {
    // A runner busy with a run skips its heartbeats: its reports keep the machine online.
    await tx.update(machine).set({ lastSeenAt: now }).where(eq(machine.id, row.id))
    const [counted] = await tx
      .update(fixRun)
      .set({
        events: sql`${fixRun.events} + ${kept.length}`,
        lastReportAt: now,
        ...(record ? { record } : {}),
        ...(ended ? { state: ended as FixState, finishedAt: now, error: typeof record?.error === 'string' ? record.error : null } : {}),
      })
      // Ended meanwhile (stopped, found lost): nothing more is taken.
      .where(and(eq(fixRun.id, runId), eq(fixRun.state, 'running')))
      .returning({ events: fixRun.events })
    if (!counted) throw new FixError('the run has ended')
    const first = counted.events - kept.length
    if (kept.length) await tx.insert(fixEvent).values(kept.map((line, n) => ({ runId, seq: first + n, ...line, at: now })))
    if (questions.length) {
      const [counts] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(fixQuestion)
        .where(eq(fixQuestion.runId, runId))
      const asked = questions.slice(0, Math.max(0, RUN_QUESTIONS - (counts?.count ?? 0)))
      if (asked.length)
        await tx
          .insert(fixQuestion)
          .values(asked.map(q => ({ runId, ...q, askedAt: now })))
          .onConflictDoNothing()
    }
  })
  // Unanswered too long: denied, so the run isn't held by a person who left.
  await db
    .update(fixQuestion)
    .set({ answer: 'deny', message: 'Nobody answered in 20 minutes: denied.', answeredAt: now })
    .where(and(eq(fixQuestion.runId, runId), isNull(fixQuestion.answer), lt(fixQuestion.askedAt, new Date(now.getTime() - ANSWER_MS))))
  if (report.acked?.length)
    await db
      .update(fixQuestion)
      .set({ sentAt: now })
      .where(and(eq(fixQuestion.runId, runId), inArray(fixQuestion.requestId, report.acked.slice(0, RUN_QUESTIONS)), isNull(fixQuestion.sentAt)))
  const answered = await db
    .select()
    .from(fixQuestion)
    .where(and(eq(fixQuestion.runId, runId), isNull(fixQuestion.sentAt), sql`${fixQuestion.answer} is not null`))
  return {
    stop: run.stopRequested,
    answers: answered.map(q => ({
      requestId: q.requestId,
      behavior: q.answer!,
      ...(q.message ? { message: q.message } : {}),
      ...(q.answer === 'allow' ? { input: q.input as Record<string, unknown> } : {}),
    })),
  }
}

/** The runner's last word on a run: how it ended when the engine couldn't say (it refused, or was killed). */
export async function finishRun(db: Db, row: Machine, runId: string, state: 'done' | 'failed' | 'stopped', error: string | undefined, now = new Date()) {
  const [run] = await db.select().from(fixRun).where(eq(fixRun.id, runId))
  if (!run || run.machineId !== row.id) throw new FixError('no such run on this machine')
  await endRun(db, runId, state, error?.slice(0, 4000), now)
}

/** Allows or denies a tool a run asked for: only who started the run answers, since it runs on their machine. */
export async function answerQuestion(db: Db, userId: string, runId: string, requestId: string, allow: boolean, now = new Date()): Promise<void> {
  const [run] = await db.select().from(fixRun).where(eq(fixRun.id, runId))
  if (!run || run.startedBy !== userId) throw new FixError('only who started a fix answers for it')
  if (run.state !== 'running') throw new FixError('the run has ended')
  const [answered] = await db
    .update(fixQuestion)
    .set({ answer: allow ? 'allow' : 'deny', message: allow ? null : 'The person running this fix denied it.', answeredBy: userId, answeredAt: now })
    .where(and(eq(fixQuestion.runId, runId), eq(fixQuestion.requestId, requestId), isNull(fixQuestion.answer)))
    .returning()
  if (!answered) throw new FixError('that question was already answered')
}

/**
 * Stops a run: one still queued at once, a running one at its runner's next report. Who started it may, and so may an
 * owner of the business's account (a run left behind by someone who is gone).
 */
export async function stopFix(db: Db, userId: string, runId: string, now = new Date()): Promise<void> {
  const [run] = await db.select().from(fixRun).where(eq(fixRun.id, runId))
  if (!run) throw new FixError('no such run')
  if (run.startedBy !== userId) {
    const [member] = await db
      .select({ role: membership.role })
      .from(membership)
      .innerJoin(business, eq(business.accountId, membership.accountId))
      .where(and(eq(business.id, run.businessId), eq(membership.userId, userId)))
    if (member?.role !== 'owner') throw new FixError('only who started a fix, or an owner, stops it')
  }
  if (run.state === 'queued') return endRun(db, runId, 'stopped', 'stopped before its machine picked it up', now)
  if (run.state === 'running') await db.update(fixRun).set({ stopRequested: true }).where(eq(fixRun.id, runId))
}

/** A page of a run's lines. */
export const VIEW_LINES = 2000

/** A run as its pane shows it: the row, its lines after `after`, its open questions, and the machine's name. */
export async function fixRunView(db: Db, businessId: string, runId: string, after = -1, now = new Date()) {
  await expireRuns(db, now)
  const [found] = await db
    .select({ run: fixRun, machine: machine.name, asset: asset.slug })
    .from(fixRun)
    .innerJoin(asset, eq(asset.id, fixRun.assetId))
    .leftJoin(machine, eq(machine.id, fixRun.machineId))
    .where(and(eq(fixRun.id, runId), eq(fixRun.businessId, businessId)))
  if (!found) return undefined
  const [lines, questions] = await Promise.all([
    db
      .select({ seq: fixEvent.seq, kind: fixEvent.kind, line: fixEvent.line })
      .from(fixEvent)
      .where(and(eq(fixEvent.runId, runId), gt(fixEvent.seq, after)))
      .orderBy(asc(fixEvent.seq))
      .limit(VIEW_LINES),
    // Only the open ones: an answered question shows in the transcript as the tool it let run, or not.
    db
      .select()
      .from(fixQuestion)
      .where(and(eq(fixQuestion.runId, runId), isNull(fixQuestion.answer)))
      .orderBy(asc(fixQuestion.askedAt))
      .limit(20),
  ])
  const { run } = found
  return {
    id: run.id,
    asset: found.asset,
    items: run.items,
    worker: run.workerId,
    model: String((run.preset as { model?: string }).model ?? ''),
    machine: found.machine ?? 'a removed machine',
    state: run.state,
    stopRequested: run.stopRequested,
    error: run.error ?? undefined,
    record: (run.record ?? undefined) as Record<string, unknown> | undefined,
    startedBy: run.startedBy,
    createdAt: run.createdAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString(),
    /** More lines wait after these: ask again. */
    more: lines.length === VIEW_LINES,
    lines,
    questions: questions.map(q => ({ requestId: q.requestId, tool: q.tool, input: q.input as Record<string, unknown>, askedAt: q.askedAt.toISOString() })),
  }
}
export type FixRunView = NonNullable<Awaited<ReturnType<typeof fixRunView>>>

/** A business's fix runs, newest first: on one cell (`asset` slug and `item`), or all. */
export async function fixRunsOf(db: Db, businessId: string, cell?: { asset: string; item: string }, limit = 50) {
  await expireRuns(db)
  const rows = await db
    .select({ run: fixRun, asset: asset.slug })
    .from(fixRun)
    .innerJoin(asset, eq(asset.id, fixRun.assetId))
    .where(and(eq(fixRun.businessId, businessId), ...(cell ? [eq(asset.slug, cell.asset), sql`${cell.item} = any(${fixRun.items})`] : [])))
    .orderBy(desc(fixRun.createdAt))
    .limit(limit)
  return rows.map(({ run, asset: slug }) => {
    const record = (run.record ?? {}) as {
      pr?: { url: string; number: number; state: 'open' | 'merged' | 'closed' }
      cost_usd?: number
      branch?: string
      outcome?: string
    }
    return {
      id: run.id,
      asset: slug,
      items: run.items,
      worker: run.workerId,
      model: String((run.preset as { model?: string }).model ?? ''),
      state: run.state,
      branch: record.branch ?? '',
      pr: record.pr,
      outcome: record.outcome,
      costUsd: record.cost_usd,
      createdAt: run.createdAt,
      finishedAt: run.finishedAt,
    }
  })
}
export type FixRunSummary = Awaited<ReturnType<typeof fixRunsOf>>[number]

/**
 * What fix runs put on the grid's cells: a run under way its worker, else the latest run's open PR until the cell
 * passes. Keyed `asset:pack/item`.
 */
export async function fixOverlay(db: Db, businessId: string): Promise<Map<string, CellRun>> {
  const runs = await fixRunsOf(db, businessId, undefined, 200)
  const overlay = new Map<string, CellRun>()
  const seen = new Set<string>()
  // Newest first: the newest run on a cell decides it.
  for (const run of runs)
    for (const item of run.items) {
      const key = `${run.asset}:${item}`
      if (seen.has(key)) continue
      seen.add(key)
      if (run.state === 'queued' || run.state === 'running') overlay.set(key, { state: 'running', worker: run.worker })
      else if (run.pr?.state === 'open') overlay.set(key, { state: 'pr-open', url: run.pr.url, number: run.pr.number })
    }
  return overlay
}

/** The cells with their fix runs laid over; a cell that passes keeps no PR on it. */
export function overlayFixes<T extends { asset: string; item: string; state: string; run?: CellRun }>(cells: T[], overlay: Map<string, CellRun>): T[] {
  return cells.map(cell => {
    const run = overlay.get(`${cell.asset}:${cell.item}`)
    if (!run || (run.state === 'pr-open' && cell.state === 'pass')) return cell
    return { ...cell, run }
  })
}
