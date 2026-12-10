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

/** An app's constants: `const PAGES = 'pages'` and `const PREVIEWED = ['pages', POSTS] as const`, by name. */
export interface Constants {
  strings: Map<string, string>
  arrays: Map<string, string>
}

/** The string and array constants of `texts` (one app's code): a config often names its slugs through them. */
export function constantsIn(texts: string[]): Constants {
  const strings = new Map<string, string>()
  const arrays = new Map<string, string>()
  for (const text of texts) {
    for (const m of text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+?)?=\s*(['"`])([^'"`$\n]+)\2/g)) strings.set(m[1]!, m[3]!)
    for (const m of text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+?)?=\s*\[([^\]]*)\]/g)) arrays.set(m[1]!, m[2]!)
  }
  return { strings, arrays }
}

/** The names in an array's body: literals, constants (`PAGES_SLUG`) and spread array constants (`...PREVIEWED`). */
function namesIn(body: string, constants: Constants, depth = 0): string[] {
  const names: string[] = []
  for (const m of body.matchAll(/(['"`])([^'"`]+)\1|(\.\.\.)?\s*([A-Za-z_$][\w$]*)/g)) {
    if (m[2]) names.push(m[2])
    else if (m[3]) {
      const array = constants.arrays.get(m[4]!)
      if (array !== undefined && depth < 3) names.push(...namesIn(array, constants, depth + 1))
    } else {
      const value = constants.strings.get(m[4]!)
      if (value) names.push(value)
    }
  }
  return names
}

/** The names a config lists under `key`: `key: ['a', B, ...C]` or `key: C`, constants resolved. */
export function listedUnder(block: string, key: string, constants: Constants): string[] {
  const literal = block.match(new RegExp(`\\b${key}\\s*:\\s*\\[([^\\]]*)\\]`))
  if (literal) return namesIn(literal[1]!, constants)
  const named = block.match(new RegExp(`\\b${key}\\s*:\\s*([A-Za-z_$][\\w$]*)\\b`))?.[1]
  const array = named ? constants.arrays.get(named) : undefined
  return array === undefined ? [] : namesIn(array, constants)
}
