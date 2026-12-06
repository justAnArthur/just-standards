import { start } from 'workflow/api'
import { db } from '../../../../src/db/index.ts'
import { env } from '../../../../src/env/index.ts'
import { checkRunWorkflow, cronRefusal, executorKind, failRun, nightlyRuns } from '../../../../src/execution/index.ts'
import { github } from '../../../../src/github/index.ts'

export const dynamic = 'force-dynamic'
/** One GitHub read and one insert per business; the checks themselves run in their workflows. */
export const maxDuration = 300

/** Vercel Cron, every night (apps/web/vercel.json): a run per business whose repos changed since they were checked. */
export async function GET(request: Request) {
  const e = env()
  const refusal = cronRefusal(request.headers.get('authorization'), e.CRON_SECRET)
  if (refusal) return new Response(refusal === 503 ? 'the cron is not configured: set CRON_SECRET' : 'unauthorized', { status: refusal })
  const kind = executorKind(e)
  const database = await db()
  const report = []
  for (const outcome of await nightlyRuns(database, github(), kind)) {
    if (!('runId' in outcome)) {
      report.push(outcome)
      continue
    }
    try {
      await start(checkRunWorkflow, [outcome.runId, kind])
      report.push(outcome)
    } catch (error) {
      // Like runChecksAction: a run whose workflow never started is failed, so the next night may start one.
      await failRun(database, outcome.runId, error)
      report.push({ ...outcome, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return Response.json(report)
}
