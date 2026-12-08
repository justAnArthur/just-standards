// One Vercel Workflow per check run: the Function only orchestrates; the checks run in the executor (a sandbox), one
// step and one sandbox per asset, so a run of many assets isn't bound by one Function's time limit.
import { getDeadline } from '@vercel/functions'
import { db } from '../db/index.ts'
import { env } from '../env/index.ts'
import { github } from '../github/index.ts'
import { executorFor, readToken } from './choose.ts'
import { type AssetOutcome, beginCheckRun, checkRunAsset, failRun, finishCheckRun, stepBudgetMs } from './runs.ts'

/** Assets checked at once: the workflow runs up to three steps in one Function, each with its own sandbox. */
const AT_ONCE = 3

export async function checkRunWorkflow(runId: string, kind: 'sandbox' | 'fake') {
  'use workflow'
  try {
    const assets = await beginRun(runId)
    const outcomes: AssetOutcome[] = []
    for (let i = 0; i < assets.length; i += AT_ONCE)
      outcomes.push(
        ...(await Promise.all(
          // A step that was stopped (its Function killed) is that asset's outcome; the other assets go on.
          assets.slice(i, i + AT_ONCE).map(asset =>
            checkAsset(runId, kind, asset).catch((error: unknown): AssetOutcome => ({
              asset,
              exitCode: 1,
              error: `its step stopped: ${error instanceof Error ? error.message : String(error)}`,
              stderr: '',
            })),
          ),
        )),
      )
    await finishRun(runId, outcomes)
  } catch (error) {
    // Whatever else went wrong still ends the run, with why.
    await endRun(runId, `the run stopped: ${error instanceof Error ? error.message : String(error)}`)
    throw error
  }
}

async function beginRun(runId: string) {
  'use step'
  return beginCheckRun(await db(), runId)
}

async function checkAsset(runId: string, kind: 'sandbox' | 'fake', asset: string) {
  'use step'
  // Ends the asset before this Function's own deadline; the sandbox stops itself a minute after, should the Function die.
  // On Vercel without a deadline to read, assume what an inline step on a 300 s Function has left at worst.
  const deadline = getDeadline() ?? (process.env.VERCEL ? new Date(Date.now() + 4 * 60_000) : undefined)
  const budget = stepBudgetMs(deadline)
  const executor = executorFor(kind, env(), { timeoutMs: budget + 60_000 })
  return checkRunAsset(await db(), runId, asset, executor, readToken(github()), AbortSignal.timeout(budget))
}
// Checking an asset again would store its results twice: a stopped step is reported as the asset's outcome instead.
checkAsset.maxRetries = 0

async function finishRun(runId: string, outcomes: AssetOutcome[]) {
  'use step'
  await finishCheckRun(await db(), runId, outcomes)
}

async function endRun(runId: string, why: string) {
  'use step'
  await failRun(await db(), runId, why)
}
