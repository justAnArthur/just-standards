// Check runs on a member's own machine: which machine takes a run when one starts, and when a run bound to a machine
// is given up. Its runner claims, reports and finishes the run through runner.ts.
import { and, desc, eq, gte, inArray, isNotNull, isNull, or } from 'drizzle-orm'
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

/** The person's role in the GitHub account, as of the last sync; undefined when they aren't in it. Only owners' machines get its App tokens and bypass secrets. */
export async function roleIn(db: Db, accountId: string, userId: string): Promise<'owner' | 'member' | undefined> {
  const [found] = await db
    .select({ role: membership.role })
    .from(membership)
    .where(and(eq(membership.accountId, accountId), eq(membership.userId, userId)))
  return found?.role
}

/** What a website checked on a non-owner's machine, without its bypass secret, says in its log and failed cells. */
export const NO_BYPASS_ON_MEMBER =
  "no firewall bypass on a member's machine: the site's firewall may block these checks; an owner's run or Vercel Sandbox has it"

/** Why a nightly run goes to Vercel Sandbox: no one started it, so no one's machine takes it. */
export const NIGHTLY_ON_SANDBOX = 'nightly runs always use Vercel Sandbox'

/** The runner version that runs checks, and how to get it. */
const CHECK_RUNNER = 'just-standards-runner 0.7 or later (`bun add -g just-standards-runner@latest`, then restart it)'

const at = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`

/**
 * Where a run someone started in the app goes: to the most recently seen of their machines that is online and says it
 * runs checks, whether they own the business's account or are a member (a member's machine gets no bypass secrets:
 * see claimCheckRun), unless a pack source isn't trusted (only trusted code runs on a person's machine). Otherwise
 * to Vercel Sandbox, with why when they have a machine: its runner too old to run checks, no machine online, or the
 * untrusted sources by name. A nightly run, which no one starts, never comes here.
 */
export async function routeCheckRun(
  db: Db,
  userId: string,
  untrusted: string[],
  now = new Date(),
): Promise<{ machineId: string } | { sandboxReason?: string }> {
  const theirs = await db
    .select({ id: machine.id, name: machine.name, lastSeenAt: machine.lastSeenAt, capabilities: machine.capabilities })
    .from(machine)
    .where(and(eq(machine.userId, userId), isNull(machine.revokedAt)))
    .orderBy(desc(machine.lastSeenAt))
  // No machine at all: Vercel Sandbox, as for anyone without one.
  if (!theirs.length) return {}
  if (untrusted.length)
    return { sandboxReason: `this business uses pack sources that aren't trusted (${untrusted.join(', ')}), and only trusted code runs on your machine` }
  const online = theirs.filter(m => m.lastSeenAt && m.lastSeenAt.getTime() >= now.getTime() - ONLINE_MS)
  const runsChecks = online.find(m => m.capabilities.includes('check'))
  if (runsChecks) return { machineId: runsChecks.id }
  if (online.length) return { sandboxReason: `the runner on ${online[0]!.name} doesn't run checks: they need ${CHECK_RUNNER}` }
  const last = theirs[0]!
  return {
    sandboxReason: `no machine of yours that runs checks is online (${last.name} was ${last.lastSeenAt ? `last seen ${at(last.lastSeenAt)}` : 'never seen'}): start ${CHECK_RUNNER}`,
  }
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

/**
 * A run's error as its pages show it. For a run on Vercel Sandbox alone (another executor's errors, such as Claude's
 * own usage limit on a machine, are left as they are): with why it went there when it could have gone to a machine,
 * and, when Vercel Sandbox refused it with a 402 (the plan's usage limit), until when, from Vercel's own reset time.
 */
export function sandboxError(run: { executor: string; error: string | null; sandboxReason: string | null }): string | null {
  const { error, sandboxReason } = run
  if (!error || run.executor !== 'sandbox') return error
  if (/\bStatus code 402\b/.test(error)) {
    const iso = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})\b/.exec(error)?.[0]
    const resetAt = iso && !Number.isNaN(Date.parse(iso)) ? at(new Date(iso)) : undefined
    const limit = `Vercel Sandbox is over its Hobby plan usage limit until ${resetAt ?? 'the limit resets (see the Vercel dashboard\u2019s Usage page)'}`
    return `${sandboxReason ? `${limit}, and this run went there because ${sandboxReason}.` : `${limit}.`}\n${error}`
  }
  return sandboxReason ? `It ran in Vercel Sandbox because ${sandboxReason}.\n${error}` : error
}
