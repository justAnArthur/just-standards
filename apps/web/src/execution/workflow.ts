// One Vercel Workflow per check run: the Function only orchestrates; the checks run in the executor (a sandbox). Each
// asset's items are split into batches (batches.ts), one step and one sandbox each, so no step runs past a Function's
// time limit (300 s on Hobby). A repo with several batches, or whose dependencies are installed, is set up once in a
// step of its own, and its batches start from that snapshot: the clone and the install happen once per asset.
import { getDeadline } from '@vercel/functions'
import { db } from '../db/index.ts'
import { env } from '../env/index.ts'
import { github } from '../github/index.ts'
import { executorFor, readToken } from './choose.ts'
import type { Prepared } from './executor.ts'
import { type AssetOutcome, type AssetPlan, beginCheckRun, checkRunAsset, failRun, finishCheckRun, prepareRunAsset, stepBudgetMs } from './runs.ts'

/** Assets checked at once, and batches of one asset at once: each a step with its own sandbox. */
const AT_ONCE = 3
const BATCHES_AT_ONCE = 2

export async function checkRunWorkflow(runId: string, kind: 'sandbox' | 'fake') {
  'use workflow'
  try {
    const plans = await beginRun(runId)
    const outcomes: AssetOutcome[] = []
    for (let i = 0; i < plans.length; i += AT_ONCE)
      outcomes.push(...(await Promise.all(plans.slice(i, i + AT_ONCE).map(plan => checkAsset(runId, kind, plan)))).flat())
    await finishRun(runId, outcomes)
  } catch (error) {
    // Whatever else went wrong still ends the run, with why.
    await endRun(runId, `the run stopped: ${error instanceof Error ? error.message : String(error)}`)
    throw error
  }
}

/** One asset: set up once where its plan says so, then its batches, then what was set up is thrown away. */
async function checkAsset(runId: string, kind: 'sandbox' | 'fake', { asset, batches, prepare }: AssetPlan): Promise<AssetOutcome[]> {
  const outcomes: AssetOutcome[] = []
  let prepared: Prepared | undefined
  if (prepare)
    // A setup that failed is noted; each batch then sets itself up.
    prepared = await prepareAsset(runId, kind, asset, batches.flat()).catch((error: unknown) => {
      outcomes.push({
        asset: `${asset} (setup)`,
        exitCode: 0,
        stderr: `setting it up once failed, so each batch set itself up: ${String(error instanceof Error ? error.message : error)}`,
      })
      return undefined
    })
  if (prepared?.notes) outcomes.push({ asset: `${asset} (setup)`, exitCode: 0, stderr: prepared.notes })
  for (let i = 0; i < batches.length; i += BATCHES_AT_ONCE)
    outcomes.push(
      ...(await Promise.all(
        batches.slice(i, i + BATCHES_AT_ONCE).map((items, j) => {
          const label = batches.length > 1 ? `${asset} (batch ${i + j + 1} of ${batches.length})` : asset
          // A step that was stopped (its Function killed) is that batch's outcome; the others go on.
          return checkBatch(runId, kind, asset, batches.length > 1 ? items : undefined, prepared, label).catch((error: unknown): AssetOutcome => ({
            asset: label,
            exitCode: 1,
            error: `its step stopped: ${error instanceof Error ? error.message : String(error)}`,
            stderr: '',
          }))
        }),
      )),
    )
  if (prepared) await releaseAsset(kind, prepared).catch(() => undefined)
  return outcomes
}

async function beginRun(runId: string) {
  'use step'
  return beginCheckRun(await db(), runId)
}

/**
 * How long a step may run: until just before this Function's deadline. On Vercel without a deadline to read, assume
 * what an inline step on a 300 s Function has left at worst.
 */
const budget = () => stepBudgetMs(getDeadline() ?? (process.env.VERCEL ? new Date(Date.now() + 4 * 60_000) : undefined))

async function prepareAsset(runId: string, kind: 'sandbox' | 'fake', asset: string, items: string[]) {
  'use step'
  const ms = budget()
  // The sandbox stops itself a minute after the step's end, should the Function die.
  const executor = executorFor(kind, env(), { timeoutMs: ms + 60_000 })
  return prepareRunAsset(await db(), runId, asset, items, executor, readToken(github()), AbortSignal.timeout(ms))
}
// Set up again, it would only cost time: a stopped step falls back to batches that set themselves up.
prepareAsset.maxRetries = 0

async function checkBatch(runId: string, kind: 'sandbox' | 'fake', asset: string, items: string[] | undefined, prepared: Prepared | undefined, label: string) {
  'use step'
  const ms = budget()
  const executor = executorFor(kind, env(), { timeoutMs: ms + 60_000 })
  return checkRunAsset(await db(), runId, asset, executor, readToken(github()), AbortSignal.timeout(ms), {
    ...(items ? { items } : {}),
    ...(prepared ? { prepared } : {}),
    label,
  })
}
// Checking a batch again would store its results twice: a stopped step is reported as the batch's outcome instead.
checkBatch.maxRetries = 0

async function releaseAsset(kind: 'sandbox' | 'fake', prepared: Prepared) {
  'use step'
  await executorFor(kind, env()).release?.(prepared)
}

async function finishRun(runId: string, outcomes: AssetOutcome[]) {
  'use step'
  await finishCheckRun(await db(), runId, outcomes)
}

async function endRun(runId: string, why: string) {
  'use step'
  await failRun(await db(), runId, why)
}
