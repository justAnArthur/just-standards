// What drives a run: a model that reads a step and answers with one action. `scripted` is the stand-in the tests use.
import type { Action, TOOLS } from './tools.ts'

export interface Usage {
  /** null where the model's route doesn't tell them */
  inputTokens: number | null
  outputTokens: number | null
  usd: number
  /** of `usd`, what was booked at its worst case because nobody said what it cost */
  uncountedUsd?: number
}

/** All a model is told. Nothing a page wrote is in it outside `page`, which is fenced. */
export interface Step {
  goal: string
  /** where to stop, in plain words: nothing past it is tried */
  lastSafeStep: string
  /** counted from 1, refused actions included */
  number: number
  page: string
  /** `action` is absent where an answer was none: nothing of it is said back. `note` is the model's own, to be fenced */
  history: { action?: Action; result: string; note?: string }[]
  tools: typeof TOOLS
}

export interface Model {
  /** kept in the run's record */
  readonly name: string
  /** `signal` aborts when the run is over. `action` is unread: the loop refuses what is not an `Action`. */
  next(input: Step, signal?: AbortSignal): Promise<{ action: unknown; usage: Usage }>
  /** what every call so far has cost, one still under way at its worst; absent where the answers alone tell it */
  spent?(): Required<Pick<Usage, 'usd' | 'uncountedUsd'>>
}

/** Thrown where no run can go on: it is never tried again. Its message is ours: a model's own words may hold a page's. */
export class Halt extends Error {
  override name = 'Halt'
  /** what the step it stops had cost by then */
  usd = 0
  uncountedUsd = 0
  constructor(
    readonly kind: 'prerequisite' | 'budget' | 'error',
    message: string,
  ) {
    super(message)
  }
}

/** An action, or one made from what the step shows (a ref is only known there). */
export type Scripted = Action | ((step: Step) => Action | Promise<Action>)

/** A stand-in that plays `steps`, the n-th at the n-th step: a run tried again plays them from the start. */
export const scripted = (steps: Scripted[]): Model => ({
  name: 'scripted',
  async next(input) {
    const step = steps[input.number - 1]
    if (!step) throw new Error('the script has no more actions')
    return { action: typeof step === 'function' ? await step(input) : step, usage: { inputTokens: 0, outputTokens: 0, usd: 0 } }
  },
})
