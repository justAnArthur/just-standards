// Check runs as their pages show them: who started each, where it ran, when, how long, and what its results came to.
import { and, count, desc, eq, inArray } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { sandboxError } from './machine.ts'

const { checkRun, machine, result, user } = schema

export interface CheckRunSummary {
  id: string
  state: 'queued' | 'running' | 'done' | 'failed'
  executor: 'sandbox' | 'fake' | 'machine'
  /** The machine a run on one ran on, by name and platform; null for another executor, or once the machine is removed. */
  machine: { name: string; platform: string } | null
  /** Why it went to Vercel Sandbox though its starter has a machine (see routeCheckRun); null otherwise. */
  sandboxReason: string | null
  target: string
  /** Why it ran: Run checks, a re-check, or the nightly check. */
  trigger: 'manual' | 'recheck' | 'nightly'
  /** `pack/item`; every followed item when empty. */
  items: string[]
  /** Who pressed Run checks; null once their account is gone. */
  startedBy: string | null
  /** Why it failed or what went wrong; for a sandbox run, with why it went there and the sandbox's usage limit (sandboxError). */
  error: string | null
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
  /** Results the run stored, by state. */
  counts: { pass: number; fail: number; error: number; na: number }
}

export interface CheckRunDetail extends CheckRunSummary {
  log: string | null
}

async function countsOf(db: Db, runIds: string[]) {
  const rows = runIds.length
    ? await db
        .select({ run: result.checkRunId, state: result.state, n: count() })
        .from(result)
        .where(inArray(result.checkRunId, runIds))
        .groupBy(result.checkRunId, result.state)
    : []
  const counts = new Map<string, CheckRunSummary['counts']>()
  for (const row of rows) {
    const entry = counts.get(row.run) ?? { pass: 0, fail: 0, error: 0, na: 0 }
    entry[row.state] = row.n
    counts.set(row.run, entry)
  }
  return counts
}

const columns = {
  id: checkRun.id,
  state: checkRun.state,
  executor: checkRun.executor,
  machineName: machine.name,
  machinePlatform: machine.platform,
  target: checkRun.target,
  trigger: checkRun.trigger,
  items: checkRun.items,
  startedBy: user.name,
  error: checkRun.error,
  sandboxReason: checkRun.sandboxReason,
  log: checkRun.log,
  createdAt: checkRun.createdAt,
  startedAt: checkRun.startedAt,
  finishedAt: checkRun.finishedAt,
}

/** A row with its machine's columns as one field, and its error as its pages tell it. */
const withMachine = <T extends { machineName: string | null; machinePlatform: string | null; error: string | null; sandboxReason: string | null }>({
  machineName,
  machinePlatform,
  ...row
}: T) => ({
  ...row,
  error: sandboxError(row.error, row.sandboxReason),
  machine: machineName ? { name: machineName, platform: machinePlatform ?? '' } : null,
})

/** A business's check runs, newest first. */
export async function checkRunsOf(db: Db, businessId: string, limit = 20): Promise<CheckRunSummary[]> {
  const rows = await db
    .select(columns)
    .from(checkRun)
    .leftJoin(user, eq(user.id, checkRun.startedBy))
    .leftJoin(machine, eq(machine.id, checkRun.machineId))
    .where(eq(checkRun.businessId, businessId))
    .orderBy(desc(checkRun.createdAt))
    .limit(limit)
  const counts = await countsOf(
    db,
    rows.map(row => row.id),
  )
  return rows.map(({ log: _, ...row }) => ({ ...withMachine(row), counts: counts.get(row.id) ?? { pass: 0, fail: 0, error: 0, na: 0 } }))
}

/** One of the business's check runs, with its log; undefined when it isn't the business's. */
export async function checkRunOf(db: Db, businessId: string, runId: string): Promise<CheckRunDetail | undefined> {
  const [row] = await db
    .select(columns)
    .from(checkRun)
    .leftJoin(user, eq(user.id, checkRun.startedBy))
    .leftJoin(machine, eq(machine.id, checkRun.machineId))
    .where(and(eq(checkRun.id, runId), eq(checkRun.businessId, businessId)))
  if (!row) return undefined
  return { ...withMachine(row), counts: (await countsOf(db, [row.id])).get(row.id) ?? { pass: 0, fail: 0, error: 0, na: 0 } }
}
