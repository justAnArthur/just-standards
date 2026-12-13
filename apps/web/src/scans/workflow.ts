// One Vercel Workflow per anonymous scan: the Function only orchestrates; the engine's scan runs in the executor (a
// sandbox). One step runs it, never retried (a retry would scan the site again); the AI reservation is settled after,
// whatever happened.
import { getDeadline } from '@vercel/functions'
import { db } from '../db/index.ts'
import { env } from '../env/index.ts'
import { executorFor, stepBudgetMs } from '../execution/index.ts'
import { failScan, runScan, settleAi } from './scans.ts'

export async function scanWorkflow(scanId: string, kind: 'sandbox' | 'fake') {
  'use workflow'
  try {
    await scanStep(scanId, kind)
  } catch (error) {
    await endScan(scanId, error instanceof Error ? error.message : String(error))
    throw error
  } finally {
    await settleStep(scanId)
  }
}

/**
 * How long the scan may run: until just before this Function's deadline (on Vercel without one, what a 300 s Function
 * has left). This is the limit a scan meets on Hobby: past it the scan is stopped and ends `timed_out` (README.md, Time).
 */
const budget = () => stepBudgetMs(getDeadline() ?? (env().VERCEL_ENV ? new Date(Date.now() + 4 * 60_000) : undefined))

async function scanStep(scanId: string, kind: 'sandbox' | 'fake') {
  'use step'
  const ms = budget()
  // The sandbox stops itself a minute after the step's end, should the Function die.
  const executor = executorFor(kind, env(), { timeoutMs: ms + 60_000 })
  await runScan(await db(), scanId, executor, AbortSignal.timeout(ms))
}
scanStep.maxRetries = 0

async function endScan(scanId: string, why: string) {
  'use step'
  console.error(`anonymous scan ${scanId.slice(0, 12)} stopped: ${why.slice(0, 200)}`)
  await failScan(await db(), scanId, 'the scan stopped before it finished', 'stopped')
}

async function settleStep(scanId: string) {
  'use step'
  await settleAi(await db(), scanId)
}
