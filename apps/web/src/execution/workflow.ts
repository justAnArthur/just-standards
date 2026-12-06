// One Vercel Workflow per check run: the Function only orchestrates; the checks run in the executor (a sandbox).
import { db } from '../db/index.ts'
import { env } from '../env/index.ts'
import { github } from '../github/index.ts'
import { executorFor, readToken } from './choose.ts'
import { executeCheckRun } from './runs.ts'

export async function checkRunWorkflow(runId: string, kind: 'sandbox' | 'fake') {
  'use workflow'
  await runChecks(runId, kind)
}

async function runChecks(runId: string, kind: 'sandbox' | 'fake') {
  'use step'
  await executeCheckRun(await db(), runId, executorFor(kind, env()), readToken(github()))
}
// A run that failed has already recorded why; running every check again would double its results.
runChecks.maxRetries = 0
