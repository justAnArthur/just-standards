import { type AiBudget, AiBudgetSpent, callShare, commandBudget, JUDGE_SHARE } from '../checks/index.ts'
import { env } from '../env/index.ts'
import type { Review, RunRecord } from '../workspace/index.ts'

/**
 * The part of a run's cost cap that is kept for its reviews: measured on small fixes, a review costs about two thirds of
 * what the worker did. The worker's process gets its limit once, when it starts, for all its rounds.
 */
export const REVIEW_SHARE = 0.4
/**
 * The least a review on `model` starts with: under half of what the most careful judge's call on it may need, it is ended by its limit
 * before it gives a verdict, and paid for all the same.
 */
export const leastReview = (model: string | undefined) => callShare(model, env().STANDARDS_AI_CALL_USD) / 2

/** How long a run that a person stopped waits for judges under way to say what they cost. */
const STOPPED_WAIT_MS = 5000

/**
 * What a run may still spend of its cap, and what each round cost. The worker keeps to a part of its own over all rounds, since its
 * limit can't be lowered once it runs; the reviews and the AI-judged checks share the rest. A part that never says what it cost counts
 * with all it was given. `lookUsd` is what the judges of one look at the change have to hold, `beforeUsd` what the look before the run
 * cost. Claude Code looks at its limit between two answers, so a process can end over it by one answer.
 */
export function runBudget(record: RunRecord, maxUsd: number, mode: 'fix' | 'propose', { lookUsd = 0, beforeUsd = 0 } = {}) {
  if (beforeUsd) record.check_cost_usd = beforeUsd
  // nobody reviews a proposal
  const workerUsd = mode === 'fix' ? maxUsd * (1 - REVIEW_SHARE) : maxUsd
  /** What the worker never accounted for, and the rest: only the rest takes from the reviews' part. */
  let workerUnsaid = 0
  let otherUnsaid = 0
  const uncounted = () => {
    record.uncounted_usd = workerUnsaid + otherUnsaid || undefined
  }
  const reviewLeft = () => {
    // less what the worker went over by, if it did
    const worker = Math.max(workerUsd, record.cost_usd ?? 0)
    return Math.max(0, maxUsd - worker - (record.review_cost_usd ?? 0) - (record.check_cost_usd ?? 0) - otherUnsaid)
  }
  /** The worker ended without a word on its cost: it may have used all it had. */
  const workerSilent = () => {
    workerUnsaid = Math.max(0, workerUsd - (record.cost_usd ?? 0))
    uncounted()
  }
  const part = maxUsd * JUDGE_SHARE
  const judges = commandBudget({ usd: part, callUsd: env().STANDARDS_AI_CALL_USD, beyond: reviewLeft })
  let refusedJudge = false
  /** The judges' calls under way or waiting for their turn, each with what it holds. */
  const open = new Map<Promise<void>, number>()
  const refuse = (error: unknown): never => {
    refusedJudge ||= error instanceof AiBudgetSpent
    throw error
  }
  const judged = (usd: number) => {
    if (usd > 0) record.check_cost_usd = (record.check_cost_usd ?? 0) + usd
  }
  /** What the judges had cost when the worker's last round ended, and what the last review cost, or may have. */
  let judgedBefore = beforeUsd
  let lastReview: number | undefined
  return {
    workerUsd,
    /** What the AI judges of the run's checks keep to: each call counts as it ends, also of a look at the change that is thrown away. */
    judges: {
      check: () => judges.check().catch(refuse),
      async spend(usd) {
        judged(usd)
        await judges.spend(usd)
      },
      async reserve(model) {
        // open from when it is asked for: one that waits for its turn still starts
        const { promise, resolve } = Promise.withResolvers<void>()
        open.set(promise, 0)
        const hold = await judges.reserve(model).catch(error => {
          open.delete(promise)
          resolve()
          return refuse(error)
        })
        open.set(promise, hold.usd)
        return {
          usd: hold.usd,
          async settle(usd) {
            if (!open.delete(promise)) return
            judged(usd)
            await hold.settle(usd)
            resolve()
          },
        }
      },
    } satisfies AiBudget as AiBudget,
    reviewLeft,
    workerSilent,
    /** Whether a judge wasn't asked because no money was left for it; not one that its own call's limit ended. */
    judgeRefused: () => refusedJudge,
    /**
     * Once every judge has said what it cost: a check that asked several ends at the first that failed, while the others still spend. A
     * stopped run doesn't wait long; what is open then counts with all it holds.
     */
    async judgesDone(signal?: AbortSignal) {
      while (open.size && !signal?.aborted) {
        const stop = Promise.withResolvers<void>()
        signal?.addEventListener('abort', () => stop.resolve(), { once: true })
        await Promise.race([Promise.all(open.keys()), stop.promise])
      }
      if (!open.size) return
      await Promise.race([Promise.all(open.keys()), Bun.sleep(STOPPED_WAIT_MS)])
      otherUnsaid += [...open.values()].reduce((sum, usd) => sum + usd, 0)
      open.clear()
      uncounted()
    },
    /** After each result of the worker, whose cost is its whole session's so far: the end of a round, or a `late` one, of a turn that nobody waited for, which adds to the round before. */
    worked(sessionUsd: number | undefined, late = false) {
      const before = record.cost_usd ?? 0
      const said = sessionUsd !== undefined && Math.max(before, sessionUsd)
      if (said === false) workerSilent()
      else {
        record.cost_usd = said
        workerUnsaid = 0
        uncounted()
      }
      const last = record.spent?.at(-1)
      if (late && last) {
        if (said !== false && said > before) last.worker_usd = (last.worker_usd ?? 0) + said - before
        return
      }
      judgedBefore = record.check_cost_usd ?? 0
      lastReview = undefined
      record.spent = [...(record.spent ?? []), said === false ? {} : { worker_usd: said - before }]
    },
    reviewed({ cost_usd, uncounted_usd = 0 }: Pick<Review, 'cost_usd' | 'uncounted_usd'>) {
      lastReview = (cost_usd ?? 0) + uncounted_usd
      if (cost_usd !== undefined) record.review_cost_usd = (record.review_cost_usd ?? 0) + cost_usd
      otherUnsaid += uncounted_usd
      uncounted()
      const last = record.spent?.at(-1)
      if (last && cost_usd !== undefined) last.review_usd = cost_usd
    },
    /**
     * Whether one more round fits, taken to cost what the last one did: half a round is paid for and shows nothing. `unsaid` when the
     * worker never said what the last one cost.
     */
    another(): 'fits' | 'too_big' | 'unsaid' {
      if (workerUnsaid) return 'unsaid'
      const { worker_usd = 0 } = record.spent?.at(-1) ?? {}
      const review = lastReview ?? (worker_usd * REVIEW_SHARE) / (1 - REVIEW_SHARE)
      const looked = (record.check_cost_usd ?? 0) - judgedBefore
      // a judge isn't asked unless all that its call may need is free, whatever the last one came to
      const judging = Math.max(lookUsd, looked)
      const worker = (record.cost_usd ?? 0) + worker_usd <= workerUsd
      const looks = (record.check_cost_usd ?? 0) - beforeUsd + looked <= part
      return worker && looks && review + judging <= reviewLeft() ? 'fits' : 'too_big'
    },
  }
}
