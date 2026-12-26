// What AI-judged items may spend on an anonymous scan, per day (O9, R6): checked at every call of the AI judge, so a
// pack helper that wraps `ai()` is held to it too. When it is spent, only the AI-judged items pause ("AI checks paused
// today": an `error` with the reason `budget`, O8); the rest of a scan runs.
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { env } from '../env/index.ts'
import { REVIEW_SHARE } from '../workspace/index.ts'

/** The AI judge was asked when the daily AI budget is spent, or when none is set. */
export class AiBudgetSpent extends Error {}

/** The AI judge was asked for an item that doesn't declare `cost: model`. */
export class AiNotDeclared extends Error {}

export interface AiBudget {
  /**
   * Holds a call's share before it starts: the smaller of the per-call estimate and what is left. Throws
   * AiBudgetSpent when nothing is left, counting what calls in flight hold, so calls at once can't all start while
   * nothing is spent yet. `model` is the one the call runs on: a budget that sizes its holds by it (`commandBudget`) reads it.
   * With `whole`, that sum is held, all of it, or AiBudgetSpent is thrown: never a part.
   */
  reserve(model?: string, whole?: number): Promise<AiHold>
  /** Throws AiBudgetSpent when no more may be spent. */
  check(): Promise<void>
  /** Records what a call cost. */
  spend(usd: number): Promise<void>
}

/** A call's share of the budget, held while it runs. */
export interface AiHold {
  /** What the call holds, USD: the most it may spend (the judge's --max-budget-usd). */
  usd: number
  /** Records what the call cost (0 when it never reached the judge) and gives the hold back. */
  settle(usd: number): Promise<void>
}

/** What a call holds when no estimate is given: about what one Haiku judge call costs; what it really cost is settled after. */
const CALL_USD = 0.02

/**
 * How many times a Haiku call's share one call on a model may need, by what the models charge per token: $0.10 pays
 * Sonnet for some 40,000 tokens read and an answer, Opus costs twice that and Fable four times. Haiku's share is the
 * most generous: it costs a twentieth of Sonnet, and the same share also fits the older, dearer Haiku.
 */
const SHARES: [RegExp, number][] = [
  [/opus/i, 10],
  [/sonnet/i, 5],
  [/haiku/i, 1],
]
/** Fable's and Mythos's, and any name not known here: the dearest. */
const DEAREST = 20
/** The most one judge call on `model` holds of a command's budget (`commandBudget`). */
export const callShare = (model: string | undefined, callUsd = CALL_USD) => callUsd * shareOf(model)
const shareOf = (model: string | undefined) => SHARES.find(([name]) => name.test(model ?? ''))?.[1] ?? DEAREST

/** Sums of shares such as 0.1 + 0.2 land a hair over the cap they fill. */
const ROUNDING = 1e-9

/**
 * A budget's reservations, one at a time in this process: what is left is read and held in one step, so two calls
 * can't both take the last of it. `spent` reads what was spent; `refused` says why nothing is left.
 */
function holding(usd: number, callUsd: number, spent: () => Promise<number>, record: (usd: number) => Promise<void>, refused: (sum: number) => string) {
  let held = 0
  let queue: Promise<unknown> = Promise.resolve()
  const reserve = (_model?: string, whole?: number) => {
    const next = queue.then(async (): Promise<AiHold> => {
      const sum = (await spent()) + held
      if (sum >= usd || (whole !== undefined && sum + whole > usd + ROUNDING)) throw new AiBudgetSpent(refused(sum))
      const share = whole ?? Math.min(callUsd, usd - sum)
      held += share
      let settled = false
      return {
        usd: share,
        async settle(cost) {
          if (settled) return
          settled = true
          await record(cost)
          held -= share
        },
      }
    })
    queue = next.catch(() => undefined)
    return next
  }
  return { reserve, held: () => held }
}

const day = () => new Date().toISOString().slice(0, 10)

/**
 * A budget of `usd` a day (UTC), its spend appended to `<ledger>/<date>.jsonl`, one line a call: several scans at once,
 * in one process or several, add to the same day. A call holds its share (`callUsd`) while it runs, within this
 * process; one alone is let through while the day's spend is under the budget, as before.
 */
export function dailyBudget({ usd, ledger, callUsd = CALL_USD }: { usd: number; ledger: string; callUsd?: number }): AiBudget {
  const file = () => join(ledger, `${day()}.jsonl`)
  const spent = async () => {
    const ledgerFile = Bun.file(file())
    if (!(await ledgerFile.exists())) return 0
    return (await ledgerFile.text())
      .split('\n')
      .filter(Boolean)
      .reduce((sum, line) => sum + ((JSON.parse(line) as { usd: number }).usd || 0), 0)
  }
  const spend = async (cost: number) => {
    if (!(cost > 0)) return
    await mkdir(ledger, { recursive: true })
    await appendFile(file(), `${JSON.stringify({ usd: cost, at: new Date().toISOString() })}\n`)
  }
  const refused = (sum: number) => `AI checks paused today: the daily AI budget of $${usd.toFixed(2)} is spent ($${sum.toFixed(4)})`
  const holds = holding(usd, callUsd, spent, spend, refused)
  return {
    reserve: holds.reserve,
    async check() {
      const sum = (await spent()) + holds.held()
      if (sum >= usd) throw new AiBudgetSpent(refused(sum))
    },
    spend,
  }
}

/**
 * A budget of `usd` for this run alone, with no day and no file: a web scan's share of the day's budget, which the web
 * app reserved and settles from what the run's results say they cost.
 */
export function runBudget({ usd, callUsd = CALL_USD }: { usd: number; callUsd?: number }): AiBudget {
  let total = 0
  const spend = async (cost: number) => {
    if (cost > 0) total += cost
  }
  const refused = () => `AI checks paused: this scan's AI budget ($${usd.toFixed(2)}) is spent`
  const holds = holding(usd, callUsd, async () => total, spend, refused)
  return {
    reserve: holds.reserve,
    async check() {
      if (total + holds.held() >= usd) throw new AiBudgetSpent(refused())
    },
    spend,
  }
}

/**
 * A budget of `usd` for one command that runs each item on its own model (`standards check`). A call holds all it may
 * need, `callUsd` times its model's share, or doesn't start: never on a rest too small for it, as Claude Code checks
 * its limit only after each response. One that would fit once those under way have ended waits for them: most cost a
 * part of what they hold, and a check may ask several at once. So what is spent and held together never passes `usd`. What
 * still can: a judge running then that ends over its own share, by the response it was on.
 *
 * With `beyond`, `usd` is a part of something larger: a call starts while any of the part is free, and what it needs past
 * that comes out of `beyond()`, all that is left of the whole.
 */
export function commandBudget({ usd, callUsd = CALL_USD, beyond }: { usd: number; callUsd?: number; beyond?: () => number }): AiBudget {
  let spent = 0
  let held = 0
  /** Resolves when a call under way ends. */
  let ending = Promise.withResolvers<void>()
  const spend = async (cost: number) => {
    if (cost > 0) spent += cost
  }
  const left = () => Math.max(0, usd - spent - held)
  const fits = (share: number) => left() > ROUNDING && share <= (beyond ? beyond() - held : left()) + ROUNDING
  return {
    // nothing is awaited between reading what is left and holding it
    async reserve(model, whole) {
      const share = whole ?? callShare(model, callUsd)
      while (!fits(share) && held > ROUNDING) await ending.promise
      if (!fits(share))
        throw new AiBudgetSpent(
          `AI checks paused: $${left().toFixed(4)} of this run's AI budget ($${usd.toFixed(2)}) is free, and a call${model ? ` on ${model}` : ''} may need $${share.toFixed(2)}`,
        )
      held += share
      let settled = false
      return {
        usd: share,
        async settle(cost) {
          if (settled) return
          settled = true
          held -= share
          await spend(cost)
          ending.resolve()
          ending = Promise.withResolvers<void>()
        },
      }
    },
    // what calls under way hold may come back: only what is spent refuses
    async check() {
      if (usd - spent <= ROUNDING) throw new AiBudgetSpent(`AI checks paused: this run's AI budget ($${usd.toFixed(2)}) is spent`)
    },
    spend,
  }
}

/** The most of a fix run's cap that the AI-judged checks of all rounds may take, out of the reviews' part: a run without a review shows less. */
export const JUDGE_SHARE = 0.1
/**
 * STANDARDS_AI_RUN_USD for one item's check right before a fix run with a cap of `maxUsd`, of which `spentUsd` went to the
 * items before it: the judges' part of the cap, as in the run itself. The last call may take a little more than is free of it: a check in code asks one for each language, say, on Haiku.
 */
export const lookUsd = (maxUsd: number, spentUsd: number) => {
  const left = maxUsd * JUDGE_SHARE - spentUsd
  return left > ROUNDING ? Math.min(left + callShare('haiku', env().STANDARDS_AI_CALL_USD), Math.max(0, maxUsd * REVIEW_SHARE - spentUsd)) : 0
}

/**
 * The AI budget of a command that isn't a scan: STANDARDS_AI_RUN_USD, or undefined when it isn't set, and the command then
 * spends without a limit. The daily budget is the anonymous scan's alone.
 */
export function commandBudgetFromEnv(): AiBudget | undefined {
  const { STANDARDS_AI_RUN_USD: usd, STANDARDS_AI_CALL_USD: callUsd } = env()
  return usd === undefined ? undefined : commandBudget({ usd, callUsd })
}

/** A budget that lets nothing through, saying why: AI-judged items then pause, and the rest runs. */
export function noBudget(why: string): AiBudget {
  const refuse = async (): Promise<never> => {
    throw new AiBudgetSpent(`AI checks paused: ${why}`)
  }
  return { reserve: refuse, check: refuse, async spend() {} }
}

/**
 * The AI budget the environment sets: STANDARDS_AI_RUN_USD for this run alone (a web scan's share), else
 * STANDARDS_AI_DAILY_USD a day, spent from STANDARDS_AI_LEDGER. Without either, none: AI-judged items pause rather
 * than spend without a limit. STANDARDS_AI_CALL_USD is what each call holds while it runs.
 */
export function budgetFromEnv(): AiBudget {
  const { STANDARDS_AI_RUN_USD: run, STANDARDS_AI_DAILY_USD: usd, STANDARDS_AI_LEDGER: ledger, STANDARDS_AI_CALL_USD: callUsd } = env()
  if (run !== undefined) return runBudget({ usd: run, callUsd })
  if (usd === undefined || !ledger) return noBudget('no daily AI budget is set (STANDARDS_AI_DAILY_USD and STANDARDS_AI_LEDGER)')
  return dailyBudget({ usd, ledger, callUsd })
}
