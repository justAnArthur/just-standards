import type { AiBudget, Setup } from '../../checks/index.ts'
import type { Preview, Result, Review, RunRecord } from '../../workspace/index.ts'
import type { Finish } from '../mcp.ts'
import type { Delivery } from '../prompt.ts'
import type { ReviewOptions } from '../review.ts'

/**
 * Where a run's files come from, how its change is delivered, and who reviews it. How a worker is told to work there is in the prompt
 * (prompt.ts), which reads it from the asset and from here.
 */
export interface FixTarget {
  delivery: Delivery
  /** `accept` is asked once the files are there, with the asset's folder: when it throws, they go again. */
  open(name: string, options: { base?: string; signal?: AbortSignal; accept: (folder: string) => Promise<void> }): Promise<Opened>
  /** Once the run is recorded: what the worktree needs before the worker starts, and what the worker may use. */
  prepare(worktree: string, signal?: AbortSignal): Promise<{ setup?: Setup; session: Session }>
  /** After each round of a run that fixes; one that only proposes delivers nothing. With a proposal filed, nothing is checked. */
  deliver(record: RunRecord, round: Round): Promise<Delivered>
  /** Whether what the worker said at the end shows that it was done, though its limit ended it. */
  finished(finish: Finish | undefined): boolean
  /** The commit that a review would read now: the one that was delivered. */
  delivered(record: RunRecord): Promise<string>
  /** The independent verdict on a change that passed its checks. */
  review(record: RunRecord, options: ReviewOptions): Promise<Review>
  /** The message that sends the worker back: items still failing, or the reviewer's reject. */
  sendBack(why: { preview: Preview; missing?: string[] } | { review: Review }): string
  /** What stays of a change two reviews rejected, in a sentence for the proposal. */
  kept(record: RunRecord): string
  /** Once the worker is gone, however the run ended: a rejected change is marked as one, and what a proposal doesn't need goes. */
  setAside(record: RunRecord): Promise<void>
  /** The end of a run nobody stopped and nothing broke: how its change is left. Returns why there is nothing to show, if so. */
  settle(record: RunRecord, failing: string[]): Promise<string | undefined>
}

export interface Opened {
  checkout: string
  worktree: string
  branch: string
  base_sha?: string
  /** Where the asset is in the worktree, when it isn't all of it. */
  app_dir?: string
}

export interface Round {
  finish?: Finish
  said: string
  proposed: boolean
  /** False for a worker that its limit ended: its change is recorded, and nothing is checked. */
  check: boolean
  /** What the AI judges of its checks keep to. */
  judges: AiBudget
  /** For checks that somebody else makes and pays: `begins` says the most they may cost, and holds it until `cost` says what they did. */
  outside: { begins(): Promise<number>; cost(usd: number): Promise<void> }
  signal?: AbortSignal
}

export interface Session {
  /** Claude Code's permission rules, pre-approved beside the worker's own. */
  allow: string[]
}

export type Delivered =
  /** The whole run has no change, not only this round. */
  | { state: 'nothing' }
  /** Something was checked. If the change can't be looked up now, the earlier preview comes back with the state it had. */
  | { state: 'checked'; preview: Preview }
  /**
   * Not everything could be checked yet, or nothing ("only production can show these", an error, a head never read). What
   * failed already still sends the worker back; otherwise the run ends unreviewed.
   */
  | { state: 'waiting'; preview?: Preview }

/** A preview's result the worker must still fix: not met, or couldn't be measured. Met, not applicable and manual are done. */
export const stillFails = (result: Result) => !['pass', 'na', 'manual'].includes(result.state)
