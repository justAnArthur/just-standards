import { type Api, ApiError, Disconnected } from '../api/index.ts'
import type { Refusal } from '../trust/index.ts'

/** How often a refusal is sent again, backing off to 15 s. */
const ATTEMPTS = 8

/**
 * Tells the app this machine doesn't run a job. `told` when it knows; `unknown` when it has no such answer, so the run has to be
 * ended instead; `unheard` when nothing came back: it may have got the refusal, and a run it has given to somewhere else must not
 * be ended from here.
 */
export async function refuseJob(
  ctx: { client: Api; token: string; sleep: (ms: number) => Promise<void> },
  kind: 'job' | 'check',
  run: string,
  refusal: Refusal,
  say: (line: string) => void,
): Promise<'told' | 'unknown' | 'unheard'> {
  for (let attempt = 0, wait = 1000; ; attempt++) {
    try {
      return (await ctx.client.refuse(ctx.token, kind, run, refusal)) ? 'told' : 'unknown'
    } catch (error) {
      if (error instanceof Disconnected) throw error
      const final = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429
      if (final || attempt >= ATTEMPTS) {
        say(`couldn’t refuse it: ${error instanceof Error ? error.message : String(error)}`)
        return 'unheard'
      }
      await ctx.sleep(wait)
      wait = Math.min(wait * 2, 15_000)
    }
  }
}
