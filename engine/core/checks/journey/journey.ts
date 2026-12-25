// The journey a scan asks for: which task, whether there is time and money for it, two runs, and what they say together.
import { access, constants, mkdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Journey } from '../../workspace/index.ts'
import { type AiBudget, AiBudgetSpent, type AiHold } from '../budget.ts'
import { blankedAll, splitDetector } from '../bypass.ts'
import { crawled, unreadCrawlHome } from '../web/index.ts'
import { claude } from './claude.ts'
import { errandOf } from './errand.ts'
import { Halt, type Model } from './model.ts'
import { shown, verdictOf } from './proof.ts'
import { type Run, walk } from './run.ts'

export const JOURNEY_MODEL = 'claude-sonnet-5-6'
/** What both runs together may cost: held whole before the first. */
export const JOURNEY_USD = 0.4
const JOURNEY_MS = 240_000
const RUN_MS = 120_000
/** Kept of the scan's time for a run cut off to end in: its page closed, its evidence written, its money settled. */
const WIND_DOWN_MS = 5000
/** A finding takes two runs, each a page load and a few steps of several seconds: with less, money buys runs cut off. */
const LEAST_MS = 60_000
const ROUNDING = 1e-9
/** After a run that ended so, a second one would end the same way. */
const NO_SECOND = ['prerequisite', 'budget', 'refused', 'unavailable', 'time'] as const

export interface JourneyOptions {
  /** where the pictures and steps.json of each run go */
  dir: string
  budget: AiBudget
  /** aborts when the scan's time is up */
  signal?: AbortSignal
  /** when it does (`performance.now()`) */
  endsAt?: number
  /** tests' stand-in; `claude` otherwise */
  model?: Model
}

type NotWalked = Extract<Journey, { state: 'not_walked' }>
const notWalked = (reason: NotWalked['reason'], task?: NotWalked['task'], runs: NotWalked['runs'] = []): NotWalked => ({
  state: 'not_walked',
  ...(task ? { task } : {}),
  reason,
  runs,
})

const outOfTime = (task: NonNullable<NotWalked['task']>): Journey => ({ state: 'unclear', task, reason: 'time', runs: [] })

/**
 * `model` as the runs see it: never sent a page that shows the bypass secret, and its cost kept whatever becomes of the
 * run that asked.
 */
function kept(model: Model) {
  const shows = splitDetector()
  const sum = { usd: 0, uncountedUsd: 0 }
  const add = ({ usd, uncountedUsd = 0 }: { usd: number; uncountedUsd?: number }) => {
    sum.usd += usd
    sum.uncountedUsd += uncountedUsd
  }
  const guarded: Model = {
    name: model.name,
    async next(input, signal) {
      if (shows(`${input.page}\n${JSON.stringify(input.history)}`)) throw new Halt('error', 'the page shows the bypass secret')
      const next = await model.next(input, signal).catch((error: unknown) => {
        if (error instanceof Halt) add(error)
        throw error
      })
      add(next.usage)
      return next
    },
  }
  return { model: guarded, spent: () => model.spent?.() ?? sum }
}

async function walked(url: string, { dir, signal, model }: { dir: string; signal: AbortSignal; model: Model }, errand: Errand): Promise<Journey> {
  const { task } = errand
  const run = (number: 1 | 2) => walk(new URL(url), errand, model, { run: number, dir, maxMs: RUN_MS, signal })
  const judged = (runs: [Run, Run], made: Run[]) => ({ ...verdictOf(task, runs), task, runs: made.map(one => shown(one.record)) }) as Journey
  const first = await run(1)
  const over = NO_SECOND.find(reason => reason === first.ended)
  if (over) {
    const answered = first.record.steps.some(step => step.modelMs !== undefined)
    return answered ? judged([first, first], [first]) : notWalked(over, task, [shown(first.record)])
  }
  if (signal.aborted) return { state: 'unclear', task, reason: 'time', runs: [shown(first.record)] }
  const second = await run(2)
  return judged([first, second], [first, second])
}

type Errand = NonNullable<Awaited<ReturnType<typeof errandOf>>>

async function journeyOf(url: string, { dir, budget, signal, endsAt, model }: JourneyOptions): Promise<Journey> {
  // what this scan has read, and nothing is asked of the site to decide
  const pages = crawled(url)
  if (!pages?.length) return notWalked('no_crawl')
  const unread = unreadCrawlHome(url, pages[0])?.reason
  if (unread) return notWalked(unread === 'refused' ? 'refused' : 'unavailable')
  const errand = await errandOf(pages, url)
  if (!errand) return notWalked('no_task')
  const left = endsAt === undefined ? JOURNEY_MS : Math.min(JOURNEY_MS, endsAt - performance.now() - WIND_DOWN_MS)
  if (signal?.aborted || left < LEAST_MS) return notWalked('time', errand.task)
  // before any money: evidence that can't be written is our error
  await mkdir(dir, { recursive: true })
  await access(dir, constants.W_OK)

  let hold: AiHold
  try {
    hold = await budget.reserve(JOURNEY_MODEL, JOURNEY_USD)
  } catch (error) {
    if (error instanceof AiBudgetSpent) return notWalked('budget', errand.task)
    throw error
  }
  // a host's own budget may give a part, which pays for no walk
  if (hold.usd < JOURNEY_USD - ROUNDING) {
    await hold.settle(0)
    return notWalked('budget', errand.task)
  }
  const over = AbortSignal.any([AbortSignal.timeout(left), ...(signal ? [signal] : [])])
  const asked = kept(model ?? claude({ model: JOURNEY_MODEL, hold, signal: over }))
  let said: Journey
  try {
    const walking = walked(url, { dir, signal: over, model: asked.model }, errand).catch(() => notWalked('error', errand.task))
    // whatever hangs past that, what was spent is still settled and said
    const late = new Promise<Journey>(resolve => {
      over.addEventListener('abort', () => void sleep(WIND_DOWN_MS, undefined, { ref: false }).then(() => resolve(outOfTime(errand.task))), { once: true })
    })
    said = await Promise.race([walking, late])
  } finally {
    await hold.settle(asked.spent().usd)
  }
  const { usd, uncountedUsd } = asked.spent()
  return { ...said, cost_usd: usd - uncountedUsd, ...(uncountedUsd ? { uncounted_usd: uncountedUsd } : {}) }
}

/**
 * An agent walks the site at `url` toward one task, twice. Called within a scan, whose crawl says which task and whose
 * bypass secret, if any, is blanked in everything returned.
 */
export const journey = async (url: string, options: JourneyOptions): Promise<Journey> => blankedAll(await journeyOf(url, options))
