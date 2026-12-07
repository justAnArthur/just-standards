import type { Context, Outcome } from 'just-standards/sdk'
import { type Checkout, type Finding, type NextApp, perApp } from 'just-standards/sdk/next'

/** One app's finding, or that the item doesn't apply to it (cacheComponents off, no middleware or proxy file). */
export type Applies = Finding | { na: string }

/**
 * `perApp`, where an app may also not apply: the outcome is `na` when no app applies, never a pass because the thing
 * checked is absent.
 */
export async function perAppOrNa(ctx: Context, each: (app: NextApp, co: Checkout) => Promise<Applies>): Promise<Outcome> {
  const skipped: string[] = []
  let apps = 0
  const outcome = await perApp(ctx, async (app, co) => {
    apps++
    const found = await each(app, co)
    if (!('na' in found)) return found
    skipped.push(apps > 1 || app.root ? `${app.root || '(root)'}: ${found.na}` : found.na)
    return { pass: `not applicable: ${found.na}` }
  })
  if (outcome.state === 'pass' && apps > 0 && skipped.length === apps) return { state: 'na', evidence: skipped.join('; ') }
  return outcome
}
