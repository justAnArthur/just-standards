import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { runCheck } from './kinds/index.ts'
import { jurisdictionOf, nationalNotApplicable, notApplicable } from './features.ts'
import { dependencyVersion } from './deps.ts'
import { ratchet } from './baseline.ts'
import type { AiBudget } from './budget.ts'
import type { AiSettings } from './context.ts'
import { Bill, billed, heard, inRun } from './scan-run.ts'
import { type Asset, type Business, expandHome, type LoadedItem, type Outcome, type Result, type Workspace } from '../workspace/index.ts'

const STALE_DAYS = 7
const CONCURRENCY = 6

export interface Cell {
  asset: Asset
  item: LoadedItem
}

/** `na`: the item doesn't apply (its feature is absent, or a stricter item that passes implies it). */
export type CellState =
  | 'pass'
  | 'pass-older'
  | 'fail'
  | 'error'
  | 'manual'
  | 'na'
  | 'stale'
  | 'unchecked'
  | 'waived'
  // with fix runs read in (engine/core/fix/status.ts): a pass whose change no reviewer accepted, a rejected change, a proposal
  | 'pass-unreviewed'
  | 'rejected'
  | 'proposal'

export interface CellStatus {
  asset: string
  item: string
  title: string
  state: CellState
  result?: Result
  waiver?: Business['waivers'][number]
  /** Required items that don't pass yet, on this asset or one sharing its repo: no worker is sent until they do. */
  blocked_by?: string[]
  /** The passing item that makes this one not applicable. */
  implied_by?: string
  /** Required items a person must still review (`manual`): they don't block it, and it rests on that review. */
  rests_on_manual?: string[]
}

const cellKey = (asset: string, item: string) => `${asset}:${item}`
const today = () => new Date().toISOString().slice(0, 10)

/**
 * The items one entry of a business's `packs` adopts: the pack's at its version, and the items that moved out of it
 * (all of them for a pack that is gone), so a move never drops a standard a business adopted.
 */
function adopted(ref: string, ws: Workspace): LoadedItem[] {
  const [id, pinned] = ref.split('@') as [string, string | undefined]
  const pack = ws.packs.get(id)
  const version = pinned ? Number(pinned) : pack?.version
  const own = pack ? pack.entries.filter(item => item.since <= (version as number)) : []
  const moved = (ws.packAliases?.get(id) ?? []).flatMap(key => ws.packs.get(key.split('/')[0] as string)?.entries.find(item => item.key === key) ?? [])
  return [...own, ...moved]
}

/**
 * The cells a business has: each adopted pack's items at its version, on the assets of a matching kind; each item once. With
 * `anyStack`, also the items of a stack that no asset's folder shows: for one whose files aren't there to be read yet.
 */
export function cellsOf(business: Business, ws: Workspace, { anyStack = false } = {}): Cell[] {
  const seen = new Set<string>()
  // read once per call, never kept past it: a caller that looks again after an upgrade in the folder gets the new version
  const versions = new Map<string, string | undefined>()
  return business.packs.flatMap(ref =>
    adopted(ref, ws).flatMap(item => {
      if (seen.has(item.key)) return []
      seen.add(item.key)
      return business.assets
        .filter(asset => item.applies_to.includes(asset.kind) && (anyStack || usesDependency(item, asset, versions)))
        .map(asset => ({ asset, item }))
    }),
  )
}

/** A selection `check` can't honour: an asset the business doesn't have, or an item none of its chosen assets has. */
export class SelectionError extends Error {}

export interface Selection {
  /** item keys, already resolved from aliases; empty means every adopted item */
  items?: string[]
  asset?: string
}

/**
 * The cells a check runs: the business's cells narrowed to the named items and asset. A name that selects nothing is an
 * error, never an empty run: a mistyped or unadopted item must not read as "nothing failed".
 */
export function selectCells(business: Business, ws: Workspace, { items = [], asset }: Selection): Cell[] {
  if (asset && !business.assets.some(a => a.id === asset)) throw new SelectionError(`${business.id} has no asset ${asset}`)
  const named = new Set(items)
  const cells = cellsOf(business, ws).filter(
    cell =>
      (!named.size || named.has(cell.item.key)) &&
      (!asset || cell.asset.id === asset) &&
      // A probe a firewall reads as an attack runs only when named, or where the business allows it.
      (!cell.item.intrusive || business.intrusive || named.has(cell.item.key)),
  )
  const where = asset ? `${business.id}/${asset}` : business.id
  for (const key of named) {
    if (cells.some(cell => cell.item.key === key)) continue
    const adopted = cellsOf(business, ws).some(cell => cell.item.key === key)
    throw new SelectionError(
      adopted
        ? `${key} doesn't apply to ${where}: none of its assets is of a kind the item checks`
        : `${business.id} doesn't adopt ${key}: add its pack to businesses/${business.id}.yml, or the pack at a version that has it`,
    )
  }
  return cells
}

/**
 * An item with `stacks` applies only where the asset's checkout has one of them as a dependency, in its range; the older
 * `applies_when.dependency` the same way.
 */
function usesDependency(item: LoadedItem, asset: Asset, versions: Map<string, string | undefined>) {
  const when = item.applies_when
  const stacks = item.stacks ?? (when?.dependency ? [{ name: when.dependency, version: when.version }] : [])
  if (stacks.length === 0) return true
  if (!asset.path) return false
  const dir = expandHome(asset.path)
  return stacks.some(stack => {
    const version = dependencyVersion(dir, stack.name, versions)
    return !!version && (!stack.version || Bun.semver.satisfies(version, stack.version))
  })
}

export function waiverOf(business: Business, cell: Cell) {
  return business.waivers.find(
    // a waiver written for an item's old key keeps waiving it; one for an item merged into it waived less, and doesn't
    waiver =>
      (waiver.item === cell.item.key || (cell.item.aliases.includes(waiver.item) && !cell.item.merged.includes(waiver.item))) &&
      (!waiver.asset || waiver.asset === cell.asset.id) &&
      (!waiver.until || waiver.until >= today()),
  )
}

const resultsFile = (ws: Workspace, business: string) => join(ws.dir, '.state', 'results', `${business}.json`)

export async function readResults(ws: Workspace, business: string): Promise<Record<string, Result>> {
  const file = Bun.file(resultsFile(ws, business))
  return (await file.exists()) ? file.json() : {}
}

async function writeResults(ws: Workspace, business: string, results: Record<string, Result>) {
  await mkdir(join(ws.dir, '.state', 'results'), { recursive: true })
  await Bun.write(resultsFile(ws, business), `${JSON.stringify(results, null, 2)}\n`)
}

/** How a cell is checked on the anonymous scan: the AI judge's model and budget; national items not switched on yet. */
export interface Anonymous {
  ai: AiSettings
}

/** Checks one cell; `anonymous` when it is the anonymous scan's. `budget` is a command's: its AI judges keep to it, each on its check's own model. */
export function checkCell(business: Business, cell: Cell, wsDir?: string, anonymous?: Anonymous, budget?: AiBudget): Promise<Result> {
  return inRun(() => measureCell(business, cell, wsDir, anonymous, budget))
}

async function measureCell(business: Business, cell: Cell, wsDir?: string, anonymous?: Anonymous, budget?: AiBudget): Promise<Result> {
  const ai = anonymous?.ai ?? (budget && { budget })
  const started = performance.now()
  // An item for sites with a feature (more than one language, locations) is not applicable without it, not a pass.
  const checked = await heard(
    async () =>
      (anonymous ? await nationalNotApplicable(cell.item, cell.asset) : undefined) ??
      (await notApplicable(cell.item, cell.asset)) ??
      (await runCheck({ business, asset: cell.asset, item: cell.item, wsDir, ...(ai ? { ai } : {}) })),
  )
  // the findings are for the ratchet; the saved result keeps its evidence, which names them
  const { state, evidence, reason } = await ratchet(cell.item, cell.asset, checked)
  const { answer, pages, pages_total, links, links_total, cost_usd } = checked
  // a Lawful result says what the jurisdiction was detected from
  const jurisdiction = cell.item.jurisdictions ? (await jurisdictionOf(cell.asset))?.evidence : undefined
  return {
    // the reason it couldn't be measured (or isn't applicable) is the outcome's as held to the baseline
    ...resultFor(business, cell, { state, evidence, reason, answer, pages, pages_total, links, links_total, cost_usd }, performance.now() - started),
    ...(jurisdiction ? { jurisdiction } : {}),
  }
}

/** A cell's outcome as the result to save or hand on. */
export function resultFor(
  business: Business,
  { asset, item }: Cell,
  { state, evidence, reason, answer, pages, pages_total, links, links_total, cost_usd, uncounted_usd }: Outcome,
  ms: number,
): Result {
  return {
    business: business.id,
    asset: asset.id,
    item: item.key,
    item_version: item.version,
    state,
    evidence,
    checked_at: new Date().toISOString(),
    ms: Math.round(ms),
    ...(cost_usd ? { cost_usd } : {}),
    ...(uncounted_usd ? { uncounted_usd } : {}),
    ...(reason ? { reason } : {}),
    ...(answer ? { answer } : {}),
    // of a fail alone: the ratchet may have made a pass of what the check failed
    ...(state === 'fail' && pages?.length ? { pages, ...(pages_total ? { pages_total } : {}) } : {}),
    ...(state === 'fail' && links?.length ? { links, links_total: links_total ?? links.length } : {}),
  }
}

/**
 * Checks the cells (waived ones skipped), reports each result as it lands, and saves them. With `budget`, AI-judged
 * items keep to it, and a result says what its judges cost even when the check then threw.
 */
export async function checkBusiness(ws: Workspace, business: Business, cells: Cell[], onResult: (result: Result) => void, budget?: AiBudget) {
  const queue = cells.filter(cell => !waiverOf(business, cell))
  const results = await readResults(ws, business.id)
  const worker = async () => {
    for (let cell = queue.shift(); cell; cell = queue.shift()) {
      const bill = new Bill()
      const checking = () => checkCell(business, cell, ws.dir, undefined, budget)
      let result = await billed(bill, checking)
      if (budget) {
        await bill.closed()
        result = { ...result, ...bill.costs }
      }
      results[cellKey(result.asset, result.item)] = result
      onResult(result)
    }
  }
  await inRun(() => Promise.all(Array.from({ length: CONCURRENCY }, worker)))
  await writeResults(ws, business.id, results)
}

function stateOf(item: LoadedItem, result: Result | undefined): CellState {
  if (!result) return 'unchecked'
  const age = (Date.now() - Date.parse(result.checked_at)) / 86_400_000
  if (age > STALE_DAYS) return 'stale'
  // a pass of an older version is a pass of something else; one saved under the item's old key at the same version
  // (it moved, or its wording changed: an editorial change) is a pass of this item (O3); one of an item merged into it
  // passed a narrower check, and isn't
  const other = result.item !== item.key
  if (result.state === 'pass' && (result.item_version < item.version || (other && (result.item_version !== item.version || item.merged.includes(result.item)))))
    return 'pass-older'
  return result.state
}

/** How a cell's state counts in "X of Y met" (R11): met (X and Y), not met (Y only), or in neither. */
export type Count = 'met' | 'not-met' | 'neither'

/**
 * Met: a pass, and a pass whose change no reviewer accepted (`pass-unreviewed`). Not met: a fail, with or without a
 * fix run's overlay (`rejected`, `proposal`). Neither: what wasn't measured or doesn't apply (`error`, `na`, `waived`),
 * what a person must review (`manual`), and what isn't checked against the item as it is now (`pass-older`, `stale`,
 * `unchecked`), until it is checked again.
 */
export function countOf(state: CellState): Count {
  if (state === 'pass' || state === 'pass-unreviewed') return 'met'
  if (state === 'fail' || state === 'rejected' || state === 'proposal') return 'not-met'
  return 'neither'
}

export interface Tally {
  /** X: met */
  met: number
  /** Y: met or not met */
  of: number
  /** needs a manual review */
  manual: number
  /** couldn't measure */
  error: number
  /** not checked against the item as it is now: pass-older, stale, unchecked */
  unchecked: number
}

/** "X of Y met" for a set of cells, with what counts in neither said apart. */
export function tally(states: CellState[]): Tally {
  const counts: Tally = { met: 0, of: 0, manual: 0, error: 0, unchecked: 0 }
  for (const state of states) {
    const count = countOf(state)
    if (count === 'met') counts.met++
    if (count !== 'neither') counts.of++
    if (state === 'manual') counts.manual++
    if (state === 'error') counts.error++
    if (state === 'pass-older' || state === 'stale' || state === 'unchecked') counts.unchecked++
  }
  return counts
}

/** A cell's saved result: under its key now, else the newest under one of its old keys (a result saved before it moved). */
export function resultOf(results: Record<string, Result>, asset: string, item: Pick<LoadedItem, 'key' | 'aliases'>) {
  const now = results[cellKey(asset, item.key)]
  if (now) return now
  const older = item.aliases.map(alias => results[cellKey(asset, alias)]).filter((result): result is Result => !!result)
  return older.sort((a, b) => b.checked_at.localeCompare(a.checked_at))[0]
}

const sameRepo = (a: Asset, b: Asset) => !!a.repo && !!b.repo && a.repo.toLowerCase() === b.repo.toLowerCase()

/** The cells of a required item `key` that count for `cell`: on its asset, or on one sharing its repo. */
const requiredCells = (all: Cell[], cell: Cell, key: string) =>
  all.filter(other => other.item.key === key && (other.asset.id === cell.asset.id || sameRepo(other.asset, cell.asset)))

/**
 * The items `cell` requires that don't pass yet: each is looked for on the cell's asset and on assets sharing its repo
 * (a website needs the brand assets of its repo). A required item the business doesn't adopt blocks nothing, nor one
 * that doesn't apply (`na`) or that a person must review (`manual`, O13: `rests_on_manual` says so).
 */
export function blockersOf(business: Business, ws: Workspace, cell: Cell, results: Record<string, Result>) {
  if (cell.item.requires.length === 0) return []
  const all = cellsOf(business, ws)
  return cell.item.requires.filter(key => {
    const related = requiredCells(all, cell, key)
    return (
      related.length > 0 &&
      !related.some(other => ['pass', 'na', 'manual'].includes(resultOf(results, other.asset.id, other.item)?.state ?? '') || waiverOf(business, other))
    )
  })
}

/** The items `cell` requires whose result is `manual`: they don't block it, and it rests on a person's review of them. */
export function manualRequiresOf(business: Business, ws: Workspace, cell: Cell, results: Record<string, Result>) {
  if (cell.item.requires.length === 0) return []
  const all = cellsOf(business, ws)
  return cell.item.requires.filter(key => requiredCells(all, cell, key).some(other => resultOf(results, other.asset.id, other.item)?.state === 'manual'))
}

export async function statusOf(ws: Workspace, business: Business): Promise<CellStatus[]> {
  const results = await readResults(ws, business.id)
  const cells = cellsOf(business, ws)
  // A stricter item that passes makes the looser ones it implies not applicable, on the same asset.
  const implied = new Map<string, string>()
  for (const cell of cells) {
    if (cell.item.implies.length === 0 || stateOf(cell.item, resultOf(results, cell.asset.id, cell.item)) !== 'pass') continue
    for (const key of cell.item.implies) implied.set(cellKey(cell.asset.id, key), cell.item.key)
  }
  return cells.map(cell => {
    const result = resultOf(results, cell.asset.id, cell.item)
    const waiver = waiverOf(business, cell)
    const base = { asset: cell.asset.id, item: cell.item.key, title: cell.item.title, result }
    if (waiver) return { ...base, state: 'waived', waiver }
    const by = implied.get(cellKey(cell.asset.id, cell.item.key))
    if (by) return { ...base, state: 'na', implied_by: by }
    const state = stateOf(cell.item, result)
    const blocked = state === 'pass' ? [] : blockersOf(business, ws, cell, results)
    const manual = manualRequiresOf(business, ws, cell, results)
    return { ...base, state, ...(blocked.length ? { blocked_by: blocked } : {}), ...(manual.length ? { rests_on_manual: manual } : {}) }
  })
}
