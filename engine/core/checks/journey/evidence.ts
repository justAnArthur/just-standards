// What a run leaves behind, as the report's picture is drawn from it: steps.json and the pictures beside it. No text of the
// model is kept but what it typed and its final answer, which is for judging and never shown.
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { JOURNEY_QUOTE_MAX, JourneyShot, JourneyStepOutcome, JourneyTarget } from '../../workspace/index.ts'

const count = z.number().int().nonnegative()
const step = z.number().int().positive()

export const EvidenceStep = z.strictObject({
  n: step,
  /** the step that brought up the page this one acted on */
  from: step.nullable(),
  kind: z.enum(['open', 'click', 'search', 'read', 'stop']),
  via: z.enum(['link', 'typed', 'back', 'redirect']).optional(),
  query: z.string().optional(),
  url: z.string(),
  status: count.optional(),
  title: z.string(),
  outcome: JourneyStepOutcome,
  at: z.iso.datetime(),
  ms: count,
  /** of `ms`, what the model took; absent for the start page, which it isn't asked about */
  modelMs: count.optional(),
  shot: JourneyShot,
  target: JourneyTarget.extend({ role: z.string(), name: z.string(), shot: z.string() }).optional(),
})
export type EvidenceStep = z.infer<typeof EvidenceStep>

export const RunRecord = z.strictObject({
  task: z.string(),
  run: z.union([z.literal(1), z.literal(2)]),
  model: z.string(),
  startedAt: z.iso.datetime(),
  ms: count,
  viewport: z.strictObject({ w: step, h: step }),
  result: z.strictObject({
    outcome: z.enum(['reached', 'not-reachable', 'not-measured', 'our-fault']),
    atStep: count,
    quote: z.strictObject({ text: z.string().max(JOURNEY_QUOTE_MAX), atStep: step }).optional(),
    /** why the quote the model gave was not taken */
    quoteRefused: z.enum(['short', 'not_on_page', 'repeats_goal']).optional(),
  }),
  answer: z.string().optional(),
  /** `uncountedUsd`: of `usd`, what was booked at its worst case because nobody said what it cost */
  cost: z.strictObject({ tokensIn: count.nullable(), tokensOut: count.nullable(), usd: z.number().nonnegative(), uncountedUsd: z.number().nonnegative() }),
  refusedRequests: z.array(z.strictObject({ method: z.string(), url: z.string(), atStep: count })),
  steps: z.array(EvidenceStep),
})
export type RunRecord = z.infer<typeof RunRecord>

/** Writes an attempt's record and pictures into `dir`, in place of what an earlier run left there. */
export async function writeEvidence(dir: string, record: RunRecord, pictures: Map<string, Uint8Array>) {
  await rm(dir, { recursive: true, force: true })
  // Bun.write makes the folder
  await Promise.all([...pictures].map(([path, picture]) => Bun.write(join(dir, path), picture)))
  await Bun.write(join(dir, 'steps.json'), JSON.stringify(RunRecord.parse(record), null, 2))
}
