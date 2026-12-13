// The scan result contract, v1 (apps/site/sample-result.md): what `standards scan --json` prints, checked before it is
// kept or served. Strict: a key the contract doesn't have is refused, never kept, so nothing beyond it is stored.
import { z } from 'zod'
import { Area, Basis, Severity } from '../../../../engine/core/workspace/schema.ts'

const count = z.number().int().nonnegative()
const counts = { met: count, of: count, must_not_met: count, manual: count, couldnt_measure: count }
const FindingState = z.enum(['met', 'not_met', 'manual', 'couldnt_measure'])

export const ScanResult = z.strictObject({
  contract: z.string().startsWith('just-standards scan result, v1'),
  url: z.url({ protocol: /^https?$/ }),
  checked_at: z.iso.datetime(),
  standard: z.strictObject({ version: z.string(), label: z.string() }),
  jurisdiction: z.strictObject({
    applied: z.array(z.string()),
    confidence: z.enum(['confident', 'unclear']),
    detected_from: z.array(
      z.strictObject({ signal: z.enum(['domain', 'language', 'currency', 'imprint']), value: z.string().nullable(), reading: z.string() }),
    ),
    note: z.string(),
  }),
  summary: z.strictObject(counts),
  areas: z.array(z.strictObject({ id: Area, name: z.string(), ...counts })),
  findings: z.array(
    z.strictObject({
      item: z.string(),
      title: z.string(),
      area: Area,
      severity: Severity,
      state: FindingState,
      evidence: z.string(),
      basis: Basis,
      checked_at: z.iso.datetime(),
      fix_prompt: z.string().optional(),
    }),
  ),
  not_applicable: z.array(z.strictObject({ item: z.string(), title: z.string(), area: Area, reason: z.string() })),
  states: z.strictObject({ met: z.string(), not_met: z.string(), manual: z.string(), couldnt_measure: z.string() }),
})
export type ScanResult = z.infer<typeof ScanResult>

/** An engine result's state in the contract's words; `na` for not applicable. */
export const contractState = (state: string): string =>
  ({ pass: 'met', fail: 'not_met', manual: 'manual', error: 'couldnt_measure', na: 'na' })[state] ?? 'couldnt_measure'
