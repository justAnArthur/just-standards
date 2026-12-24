import { type AiBudget, AiBudgetSpent, commandBudget } from '../checks/index.ts'
import { env } from '../env/index.ts'
import type { Review, RunRecord } from '../workspace/index.ts'

/**
 * The part of a run's cost cap that is kept for its reviews: measured on small fixes, a review costs about two thirds of
 * what the worker did. The worker's process gets its limit once, when it starts, for all its rounds.
 */
export const REVIEW_SHARE = 0.4
/** The most of the cap that the AI-judged checks of all rounds may take, out of the reviews' part: a run without a review shows less. */
export const JUDGE_SHARE = 0.1

/**
 * What a run may still spend of its cap, and what each round cost. The worker keeps to a part of its own over all rounds, since its
 * limit can't be lowered once it runs; the reviews and the AI-judged checks share the rest. A part that never says what it cost counts
 * with all it was given. `lookUsd` is what the judges of one look at the change have to hold. Claude Code looks at its limit between two answers, so a process can end over it by one answer.
 */
export function runBudget(record: RunRecord, maxUsd: number, mode: 'fix' | 'propose', lookUsd = 0) {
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
  const judges = commandBudget({ usd: maxUsd * JUDGE_SHARE, callUsd: env().STANDARDS_AI_CALL_USD })
  let refusedJudge = false
  /** What the judges' calls under way hold. */
  let held = 0
  const refuse = (error: unknown): never => {
    refusedJudge ||= error instanceof AiBudgetSpent
    throw error
  }
  const judged = (usd: number) => {
    if (usd > 0) record.check_cost_usd = (record.check_cost_usd ?? 0) + usd
  }
  /** What the judges had cost when the worker's last round ended, and what the last review cost, or may have. */
  let judgedBefore = 0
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
        const hold = await judges.reserve(model).catch(refuse)
        // what a review never accounted for may have used what the judges have on paper
        if (hold.usd + held > reviewLeft()) {
          await hold.settle(0)
          return refuse(new AiBudgetSpent(`AI checks paused: too little is left of the run's cost cap of $${maxUsd}`))
        }
        held += hold.usd
        let settled = false
        return {
          usd: hold.usd,
          async settle(usd) {
            if (settled) return
            settled = true
            held -= hold.usd
            judged(usd)
            await hold.settle(usd)
          },
        }
      },
    } satisfies AiBudget as AiBudget,
    reviewLeft,
    workerSilent,
    /** Whether a judge wasn't asked because no money was left for it; not one that its own call's limit ended. */
    judgeRefused: () => refusedJudge,
    /** After each result of the worker, whose cost is its whole session's so far. */
    worked(sessionUsd: number | undefined) {
      const before = record.cost_usd ?? 0
      if (sessionUsd === undefined) workerSilent()
      else {
        record.cost_usd = sessionUsd
        workerUnsaid = 0
        uncounted()
      }
      judgedBefore = record.check_cost_usd ?? 0
      lastReview = undefined
      record.spent = [...(record.spent ?? []), { worker_usd: Math.max(0, (record.cost_usd ?? 0) - before) }]
    },
    reviewed({ cost_usd = 0, uncounted_usd = 0 }: Pick<Review, 'cost_usd' | 'uncounted_usd'>) {
      lastReview = cost_usd + uncounted_usd
      record.review_cost_usd = (record.review_cost_usd ?? 0) + cost_usd
      otherUnsaid += uncounted_usd
      uncounted()
      const last = record.spent?.at(-1)
      if (last) last.review_usd = cost_usd
    },
    /**
     * Whether one more round fits, taken to cost what the last one did: half a round is paid for and shows nothing. `unsaid` when the
     * worker never said what the last one cost.
     */
    another(): 'fits' | 'too_big' | 'unsaid' {
      if (workerUnsaid) return 'unsaid'
      const { worker_usd = 0 } = record.spent?.at(-1) ?? {}
      const review = lastReview ?? (worker_usd * REVIEW_SHARE) / (1 - REVIEW_SHARE)
      // a judge isn't asked unless all that its call may need is free, whatever the last one came to
      const judging = Math.max(lookUsd, (record.check_cost_usd ?? 0) - judgedBefore)
      const worker = (record.cost_usd ?? 0) + worker_usd <= workerUsd
      const looks = (record.check_cost_usd ?? 0) + judging <= maxUsd * JUDGE_SHARE
      return worker && looks && review + judging <= reviewLeft() ? 'fits' : 'too_big'
    },
  }
}
