import type { Context, Outcome } from 'just-standards/sdk'
import { closing } from 'just-standards/sdk/next'
import { type Checkout, type Finding, type PayloadApp, perPayloadApp } from 'just-standards/sdk/payload'

/** One Payload app's finding, or that the item doesn't apply to it (no upload collection, no redirects to serve). */
export type Applies = Finding | { na: string }

/**
 * `perPayloadApp`, where an app may also not apply: the outcome is `na` when no Payload app applies (or there is
 * none), never a pass because the thing checked is absent.
 */
export async function perPayloadAppOrNa(ctx: Context, each: (app: PayloadApp, co: Checkout) => Promise<Applies>): Promise<Outcome> {
  const skipped: string[] = []
  let apps = 0
  const outcome = await perPayloadApp(ctx, async (app, co) => {
    apps++
    const found = await each(app, co)
    if (!('na' in found)) return found
    skipped.push(app.root ? `${app.root}: ${found.na}` : found.na)
    return { pass: `not applicable: ${found.na}` }
  })
  if (outcome.state === 'pass' && skipped.length === apps) return { state: 'na', evidence: skipped.join('; ') || 'no Payload app' }
  return outcome
}

/** The `{…}` argument of each call to `name(` in `code` (comments out), with where it starts. */
export function callArgs(code: string, name: RegExp) {
  const found: { index: number; block: string }[] = []
  for (const match of code.matchAll(new RegExp(`\\b(${name.source})\\s*\\(\\s*\\{`, 'g'))) {
    const open = match.index + match[0].length - 1
    const end = closing(code, open)
    found.push({ index: match.index, block: code.slice(open, end < 0 ? code.length : end + 1) })
  }
  return found
}
