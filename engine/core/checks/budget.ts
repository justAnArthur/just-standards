// What AI-judged items may spend on an anonymous scan, per day (O9, R6): checked at every call of the AI judge, so a
// pack helper that wraps `ai()` is held to it too. When it is spent, only the AI-judged items pause ("AI checks paused
// today": an `error` with the reason `budget`, O8); the rest of a scan runs.
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { env } from '../env/index.ts'

/** The AI judge was asked when the daily AI budget is spent, or when none is set. */
export class AiBudgetSpent extends Error {}

/** The AI judge was asked for an item that doesn't declare `cost: model`. */
export class AiNotDeclared extends Error {}

export interface AiBudget {
  /** Throws AiBudgetSpent when no more may be spent today. */
  check(): Promise<void>
  /** Records what a call cost. */
  spend(usd: number): Promise<void>
}

const day = () => new Date().toISOString().slice(0, 10)

/**
 * A budget of `usd` a day (UTC), its spend appended to `<ledger>/<date>.jsonl`, one line a call: several scans at once,
 * in one process or several, add to the same day. A call is let through while the day's spend is under the budget,
 * so the calls running when it is reached may go over it by their own cost.
 */
export function dailyBudget({ usd, ledger }: { usd: number; ledger: string }): AiBudget {
  const file = () => join(ledger, `${day()}.jsonl`)
  const spent = async () => {
    const ledgerFile = Bun.file(file())
    if (!(await ledgerFile.exists())) return 0
    return (await ledgerFile.text())
      .split('\n')
      .filter(Boolean)
      .reduce((sum, line) => sum + ((JSON.parse(line) as { usd: number }).usd || 0), 0)
  }
  return {
    async check() {
      const sum = await spent()
      if (sum >= usd) throw new AiBudgetSpent(`AI checks paused today: the daily AI budget of $${usd.toFixed(2)} is spent ($${sum.toFixed(4)})`)
    },
    async spend(cost) {
      if (!(cost > 0)) return
      await mkdir(ledger, { recursive: true })
      await appendFile(file(), `${JSON.stringify({ usd: cost, at: new Date().toISOString() })}\n`)
    },
  }
}

/** A budget that lets nothing through, saying why: AI-judged items then pause, and the rest runs. */
export function noBudget(why: string): AiBudget {
  return {
    async check() {
      throw new AiBudgetSpent(`AI checks paused: ${why}`)
    },
    async spend() {},
  }
}

/**
 * The daily AI budget the environment sets: STANDARDS_AI_DAILY_USD a day, spent from STANDARDS_AI_LEDGER. Without both,
 * none: AI-judged items pause rather than spend without a limit.
 */
export function budgetFromEnv(): AiBudget {
  const { STANDARDS_AI_DAILY_USD: usd, STANDARDS_AI_LEDGER: ledger } = env()
  if (usd === undefined || !ledger) return noBudget('no daily AI budget is set (STANDARDS_AI_DAILY_USD and STANDARDS_AI_LEDGER)')
  return dailyBudget({ usd, ledger })
}
