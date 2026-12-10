// Check runs on a member's own machine: which machine takes a run when one starts, and when a run bound to a machine
// is given up. Its runner claims, reports and finishes the run through runner.ts.
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { ONLINE_MS } from '../machines/index.ts'

const { checkRun, fixRun, machine, membership } = schema

/** A queued run its machine hasn't claimed in this long, with nothing else of the machine's under way, is given up. */
export const CHECK_CLAIM_MS = 5 * 60_000
/** A running run whose runner hasn't reported in this long is lost: the runner reports every few seconds. */
export const CHECK_REPORT_MS = 2 * 60_000
/** The longest a run on a machine may take; the runner stops the checks a little before. */
export const CHECK_RUN_MS = 60 * 60_000

export const NOT_CLAIMED = 'your machine didn’t pick the run up; run it again — it will use Vercel Sandbox if no machine is online'
export const STOPPED_REPORTING = 'your machine’s runner stopped reporting: the machine went offline or the runner was stopped. The results it stored are kept.'
export const RAN_TOO_LONG = 'it ran for an hour on your machine, the longest a check run may. The results it stored are kept.'

/** Whether the person owns the GitHub account: only an owner's machine gets the account's check runs and bypass secrets. */
export async function ownsAccount(db: Db, accountId: string, userId: string): Promise<boolean> {
  const [owner] = await db
    .select({ userId: membership.userId })
    .from(membership)
    .where(and(eq(membership.accountId, accountId), eq(membership.userId, userId), eq(membership.role, 'owner')))
  return Boolean(owner)
}

/**
 * The machine a run someone started in the app goes to: one of theirs that is online and says it runs checks, the most
 * recently seen, and only while they own the business's account (a run hands its machine the websites' bypass
 * secrets, which only owners may hold). Undefined otherwise: the run goes to Vercel Sandbox. A nightly run, which no
 * one starts, never gets one.
 */
export async function checkMachineFor(db: Db, accountId: string, userId: string, now = new Date()): Promise<string | undefined> {
  if (!(await ownsAccount(db, accountId, userId))) return undefined
  const [found] = await db
    .select({ id: machine.id })
    .from(machine)
    .where(
      and(
        eq(machine.userId, userId),
        isNull(machine.revokedAt),
        gte(machine.lastSeenAt, new Date(now.getTime() - ONLINE_MS)),
        sql`'check' = any(${machine.capabilities})`,
      ),
    )
    .orderBy(desc(machine.lastSeenAt))
    .limit(1)
  return found?.id
}

/** A live run bound to a machine, as the stale sweep sees it. */
export interface MachineRun {
  id: string
  state: 'queued' | 'running' | 'done' | 'failed'
  machineId: string | null
  createdAt: Date
  startedAt: Date | null
  lastReportAt: Date | null
}

/**
 * Why each of these live machine runs is given up, by run id; runs left out go on. A queued run is given up once it
 * waited CHECK_CLAIM_MS and its machine is gone, offline, no longer runs checks, or has had nothing under way (no
 * check or fix run running, or ended) for that long: a machine busy with another run does one at a time, and a run
 * queued behind it waits. A running run is given up when its runner went quiet for CHECK_REPORT_MS, or after
 * CHECK_RUN_MS.
 */
export async function staleMachineRuns(db: Db, runs: MachineRun[], now = Date.now()): Promise<Map<string, string>> {
  const stale = new Map<string, string>()
  const machineIds = [...new Set(runs.flatMap(run => (run.state === 'queued' && run.machineId ? [run.machineId] : [])))]
  const machines = new Map((machineIds.length ? await db.select().from(machine).where(inArray(machine.id, machineIds)) : []).map(row => [row.id, row] as const))
  /** Machines with something under way, or that ended something they claimed in the last CHECK_CLAIM_MS. */
  const busy = new Set<string>()
  const since = new Date(now - CHECK_CLAIM_MS)
  for (const id of machineIds) {
    const [check] = await db
      .select({ id: checkRun.id })
      .from(checkRun)
      .where(and(eq(checkRun.machineId, id), or(eq(checkRun.state, 'running'), and(isNotNull(checkRun.startedAt), gte(checkRun.finishedAt, since)))))
      .limit(1)
    const [underWay] = check
      ? [check]
      : await db
          .select({ id: fixRun.id })
          .from(fixRun)
          .where(and(eq(fixRun.machineId, id), or(eq(fixRun.state, 'running'), and(isNotNull(fixRun.claimedAt), gte(fixRun.finishedAt, since)))))
          .limit(1)
    if (underWay) busy.add(id)
  }
  for (const run of runs) {
    if (run.state === 'queued') {
      if (now - run.createdAt.getTime() < CHECK_CLAIM_MS) continue
      const row = run.machineId ? machines.get(run.machineId) : undefined
      const usable = row && !row.revokedAt && row.lastSeenAt && now - row.lastSeenAt.getTime() < ONLINE_MS && row.capabilities.includes('check')
      if (!usable || !busy.has(row.id)) stale.set(run.id, NOT_CLAIMED)
    } else if (run.state === 'running') {
      const heard = Math.max(run.lastReportAt?.getTime() ?? 0, run.startedAt?.getTime() ?? 0)
      if (now - heard >= CHECK_REPORT_MS) stale.set(run.id, STOPPED_REPORTING)
      else if (run.startedAt && now - run.startedAt.getTime() >= CHECK_RUN_MS) stale.set(run.id, RAN_TOO_LONG)
    }
  }
  return stale
}
