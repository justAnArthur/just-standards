import { start } from 'workflow/api'
import { db } from '../../../../src/db/index.ts'
import { env } from '../../../../src/env/index.ts'
import { checkRunWorkflow, cronRefusal, executorKind, failRun, failStale, nightlyRuns, onMachine } from '../../../../src/execution/index.ts'
import { github } from '../../../../src/github/index.ts'

export const dynamic = 'force-dynamic'
/** One GitHub read per installation and one insert per business; the checks themselves run in their workflows. */
export const maxDuration = 300

/** Vercel Cron, every night (apps/web/vercel.json): a run per business whose repos changed since they were checked. */
export async function GET(request: Request) {
  const e = env()
  const refusal = cronRefusal(request.headers.get('authorization'), e.CRON_SECRET)
  if (refusal) return new Response(refusal === 503 ? 'the cron is not configured: set CRON_SECRET' : 'unauthorized', { status: refusal })
  const kind = executorKind(e)
  const database = await db()
  // Every business's runs that stopped reporting end now, not only those of businesses that get a run tonight.
  await failStale(database)
  // Each run's workflow starts as soon as it is recorded: a timeout later leaves no run queued with nothing behind it.
  const report = await nightlyRuns(database, github(), kind, async runId => {
    try {
      // A run that went to an owner's machine is claimed by its runner: no workflow.
      if (await onMachine(database, runId)) return undefined
      await start(checkRunWorkflow, [runId, kind])
      return undefined
    } catch (error) {
      // Like runChecksAction: a run whose workflow never started is failed, so the next night may start one.
      await failRun(database, runId, error)
      return error instanceof Error ? error.message : String(error)
    }
  })
  return Response.json(report)
}
