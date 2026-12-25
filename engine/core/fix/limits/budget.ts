import { type AiBudget, AiBudgetSpent, type AiHold, callShare, commandBudget, JUDGE_SHARE } from '../../checks/index.ts'
import { env } from '../../env/index.ts'
import { REVIEW_SHARE, type Review, type RunRecord } from '../../workspace/index.ts'

/**
 * The least a review on `model` starts with: under half of what the most careful judge's call on it may need, it is ended by its limit
 * before it gives a verdict, and paid for all the same.
 */
export const leastReview = (model: string | undefined) => callShare(model, env().STANDARDS_AI_CALL_USD) / 2

/** How long a run that a person stopped waits for judges under way to say what they cost. */
const STOPPED_WAIT_MS = 5000

/** Calls of a Haiku judge that a small cap pays for beside its tenth: a check in code can ask one for each of four languages. */
const SMALL_LOOKS = 5

/**
 * The worker's part of a cap, over all its rounds: what is kept for the reviews isn't its own, nor what the look before the run cost. Where
 * that look took more than the reviews' part can give, the worker's gets smaller. Nobody reviews a proposal.
 */
export function workerPart(
  maxUsd: number,
  mode: 'fix' | 'propose',
  { lookUsd = 0, beforeUsd = 0, reviewUsd = 0, share = REVIEW_SHARE }: Pick<RunBudgetOptions, 'lookUsd' | 'beforeUsd' | 'reviewUsd' | 'share'>,
) {
  const free = maxUsd - beforeUsd
  return Math.max(0, mode === 'fix' ? Math.min(maxUsd * (1 - share), free - reviewUsd - lookUsd) : free)
}

interface RunBudgetOptions {
  /** What the judges of one look at the change have to hold. */
  lookUsd?: number
  /** What the look before the run cost. */
  beforeUsd?: number
  /** The least the run's review starts with. */
  reviewUsd?: number
  /** The part of the cap that is kept for the reviews (`Worker.review.share`). */
  share?: number
  /** Keeps the record: asked before a judge is paid, so that a run that is killed has told of it. */
  keep?: () => Promise<void>
  signal?: AbortSignal
}

/**
 * What a run may still spend of its cap, and what each round cost. The worker keeps to a part of its own over all rounds, since its
 * limit can't be lowered once it runs; the reviews and the AI-judged checks share the rest.
 *
 * What a part may spend is in the record's `uncounted_usd` before it starts, and what it cost takes that place once it says so. One that
 * never says counts with all it was given, however the run ends. Claude Code looks at its limit between two answers, so a process can end
 * over it by one answer.
 */
export function runBudget(
  record: RunRecord,
  maxUsd: number,
  mode: 'fix' | 'propose',
  { lookUsd = 0, beforeUsd = 0, reviewUsd = 0, share, keep = async () => {}, signal }: RunBudgetOptions = {},
) {
  if (beforeUsd) record.check_cost_usd = beforeUsd
  const workerUsd = workerPart(maxUsd, mode, { lookUsd, beforeUsd, reviewUsd, share })
  /** The worker is at a turn, or never said what one cost. */
  let workerDue = false
  /** It never said what the last turn that ended had cost. */
  let workerUnsaid = false
  /** What the review under way may cost. */
  let reviewDue = 0
  /** What checks may cost that somebody else makes, until they say what they did. */
  let outsideDue = 0
  /** What others never accounted for: it takes from the reviews' part. */
  let otherUnsaid = 0
  /** The judges' calls under way or waiting for their turn, each with what it holds. */
  const open = new Map<Promise<void>, number>()
  const uncounted = () => {
    const judging = [...open.values()].reduce((sum, usd) => sum + usd, 0)
    const working = workerDue ? Math.max(0, workerUsd - (record.cost_usd ?? 0)) : 0
    record.uncounted_usd = working + reviewDue + outsideDue + otherUnsaid + judging || undefined
  }
  const reviewLeft = () => {
    // less what the worker went over by, if it did
    const worker = Math.max(workerUsd, record.cost_usd ?? 0)
    return Math.max(0, maxUsd - worker - (record.review_cost_usd ?? 0) - (record.check_cost_usd ?? 0) - otherUnsaid)
  }
  const part = Math.max(
    maxUsd * JUDGE_SHARE,
    Math.min(maxUsd - workerUsd - beforeUsd - reviewUsd, SMALL_LOOKS * callShare('haiku', env().STANDARDS_AI_CALL_USD)),
  )
  const judges = commandBudget({ usd: part, callUsd: env().STANDARDS_AI_CALL_USD, beyond: reviewLeft })
  let refusedJudge = false
  /** What a review costs beside a round that had none yet: at least what one starts with. */
  const reviewOf = (workerUsd: number) => Math.max(reviewUsd, (workerUsd * REVIEW_SHARE) / (1 - REVIEW_SHARE))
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
        if (signal?.aborted) {
          await hold.settle(0)
          open.delete(promise)
          resolve()
          return refuse(new AiBudgetSpent('AI checks paused: the run was stopped'))
        }
        open.set(promise, hold.usd)
        uncounted()
        const held: AiHold = {
          usd: hold.usd,
          async settle(usd) {
            if (!open.delete(promise)) return
            judged(usd)
            uncounted()
            await hold.settle(usd)
            resolve()
          },
        }
        try {
          await keep()
        } catch (error) {
          // it isn't asked then
          await held.settle(0)
          throw error
        }
        return held
      },
    } satisfies AiBudget as AiBudget,
    reviewLeft,
    /** Checks that somebody else makes and pays, out of the judges' part (`Round.outside`). One that never says what it cost counts with all it might. */
    outside: {
      async begins() {
        outsideDue = Math.max(0, Math.min(part - ((record.check_cost_usd ?? 0) - beforeUsd), reviewLeft()))
        uncounted()
        await keep()
        return outsideDue
      },
      async cost(usd: number) {
        outsideDue = 0
        judged(usd)
        await judges.spend(usd)
        uncounted()
      },
    },
    /** A turn of the worker begins, asked for or not. */
    turnBegins() {
      workerDue = true
      uncounted()
    },
    /** Its session never began: it cost nothing. */
    neverBegan() {
      workerDue = false
      uncounted()
    },
    /** A review begins that may cost so much. */
    reviewBegins(usd: number) {
      reviewDue = usd
      uncounted()
    },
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
      if (said !== false) record.cost_usd = said
      workerUnsaid = workerDue = said === false
      uncounted()
      const last = record.spent?.at(-1)
      if (late && last) {
        if (said !== false && said > before) last.worker_usd = (last.worker_usd ?? 0) + said - before
        return
      }
      judgedBefore = record.check_cost_usd ?? 0
      record.spent = [...(record.spent ?? []), said === false ? {} : { worker_usd: said - before }]
    },
    reviewed({ cost_usd, uncounted_usd = 0 }: Pick<Review, 'cost_usd' | 'uncounted_usd'>) {
      lastReview = (cost_usd ?? 0) + uncounted_usd
      if (cost_usd !== undefined) record.review_cost_usd = (record.review_cost_usd ?? 0) + cost_usd
      reviewDue = 0
      otherUnsaid += uncounted_usd
      uncounted()
      const last = record.spent?.at(-1)
      if (last && cost_usd !== undefined) last.review_usd = cost_usd
    },
    /**
     * Whether one more round fits: half of what the first one cost the worker, and a review as dear as the last. Measured, a later round costs a
     * tenth of the first in the middle, and at most half in nine of ten. One that costs more ends at the cap, never past it. `unsaid` when the
     * worker never said what the last one cost.
     */
    another(): 'fits' | 'too_big' | 'unsaid' {
      if (workerUnsaid) return 'unsaid'
      const again = (record.spent?.[0]?.worker_usd ?? 0) / 2
      const review = lastReview ?? reviewOf(record.spent?.at(-1)?.worker_usd ?? 0)
      const looked = (record.check_cost_usd ?? 0) - judgedBefore
      // a judge isn't asked unless all that its call may need is free, whatever the last one came to
      const judging = Math.max(lookUsd, looked)
      const worker = (record.cost_usd ?? 0) + again <= workerUsd
      const looks = (record.check_cost_usd ?? 0) - beforeUsd + looked <= part
      return worker && looks && review + judging <= reviewLeft() ? 'fits' : 'too_big'
    },
  }
}
