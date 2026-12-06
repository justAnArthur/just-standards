// A cell's current state from its results: the pure transition, kept apart from the database.

/** `na`: the item doesn't apply here (a feature the asset lacks, or implied by an item that passes). */
export type ResultState = 'pass' | 'fail' | 'error' | 'na'

export interface CellNow {
  state: ResultState
  /** When it started failing; null while it passes. */
  failingSince: Date | null
}

/**
 * The cell after one more result. A fail starts (or continues) failing; a pass, or not applying, clears it; an error
 * says nothing about the standard, so a failing cell stays failing since when it was and a passing one stays clear.
 */
export function nextCell(previous: CellNow | undefined, state: ResultState, checkedAt: Date): CellNow {
  if (state === 'pass' || state === 'na') return { state, failingSince: null }
  if (state === 'fail') return { state, failingSince: previous?.failingSince ?? checkedAt }
  return { state, failingSince: previous?.failingSince ?? null }
}

/** One `{"type":"result"}` line of `standards check --json`, or undefined for any other line. */
export interface ResultLine {
  business: string
  asset: string
  item: string
  item_version: number
  state: ResultState
  evidence: string
  checked_at: string
  ms: number
}

const STATES = new Set(['pass', 'fail', 'error', 'na'])

export function parseResult(line: string): ResultLine | undefined {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return undefined
  }
  if (!value || typeof value !== 'object') return undefined
  const r = value as Record<string, unknown>
  if (r.type !== 'result' || typeof r.asset !== 'string' || typeof r.item !== 'string' || !STATES.has(r.state as string)) return undefined
  return {
    business: String(r.business ?? ''),
    asset: r.asset,
    item: r.item,
    item_version: Number(r.item_version ?? 1),
    state: r.state as ResultState,
    evidence: String(r.evidence ?? ''),
    checked_at: typeof r.checked_at === 'string' ? r.checked_at : new Date().toISOString(),
    ms: Math.round(Number(r.ms ?? 0)),
  }
}
