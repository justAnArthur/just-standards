// One Vercel Workflow per check run: the Function only orchestrates; the checks run in the executor (a sandbox).
import { db } from '../db/index.ts'
import { env } from '../env/index.ts'
import { github } from '../github/index.ts'
import { executorFor, readToken } from './choose.ts'
import { executeCheckRun, failRun } from './runs.ts'

export async function checkRunWorkflow(runId: string, kind: 'sandbox' | 'fake') {
  'use workflow'
  await runChecks(runId, kind)
}

/** Under the Function's own limit (800 s on Pro), so the run is marked failed rather than killed mid-step. */
const STEP_BUDGET_MS = 12 * 60_000

async function runChecks(runId: string, kind: 'sandbox' | 'fake') {
  'use step'
  const database = await db()
  try {
    await executeCheckRun(database, runId, executorFor(kind, env()), readToken(github()), AbortSignal.timeout(STEP_BUDGET_MS))
  } catch (error) {
    // Anything that fails before the checks start (no snapshot, say) still ends the run, with why.
    await failRun(database, runId, error)
    throw error
  }
}
// A run that failed has already recorded why; running every check again would double its results.
runChecks.maxRetries = 0
