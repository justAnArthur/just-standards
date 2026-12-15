// The anonymous scan (W1): every `runs_on: anonymous` item of the bundled packs on one URL, with no workspace, fastest
// first, each result handed on as it lands. Items that load pages in a browser run beside the others, each lane fastest
// first and held to its own limit at the site. With a time limit, what hasn't finished by then couldn't be measured. AI-judged items (`cost: model`) run on Haiku 5.5 within the daily AI budget;
// once it is spent they return `error` with the reason `budget`, and the rest still runs.
import { type Asset, BUNDLED_PACKS, type Business, type LoadedItem, type LoadedPack, loadPacks, type Result } from '../workspace/index.ts'
import { type AiBudget, budgetFromEnv } from './budget.ts'
import { type CellState, checkCell, resultFor, type Tally, tally } from './cells.ts'
import { jurisdictionOf, type JurisdictionFound } from './features.ts'
import { scannable } from '../guard/index.ts'
import { inScan, ScanRun } from './scan-run.ts'
import { hostOf } from './web/index.ts'

/** The model AI-judged items run on in an anonymous scan (R6). */
export const SCAN_MODEL = 'claude-haiku-5-5'
/** Items at once in each lane. The site sees fewer: two requests and two page loads at a time (STANDARDS_PER_SITE). */
const CONCURRENCY = 6
/** After the time limit, how long the checks it stopped get to close their pages and settle what a judge cost. */
const WIND_DOWN_MS = 2000

/**
 * How fast a check kind usually is, fastest first: one DNS answer or request, a script (a few requests), a crawl, a
 * browser, an external API. An AI-judged item comes after every free one: it waits on a model. Until items declare a
 * `duration`, this orders the scan.
 */
const KIND_RANK: Record<LoadedItem['check']['kind'], number> = { dns: 0, http: 1, script: 2, crawl: 3, repo: 3, github: 3, browser: 4, psi: 5, ai: 6 }
const rankOf = (item: LoadedItem) => KIND_RANK[item.check.kind] + (item.cost === 'model' ? 10 : 0)

/** The items an anonymous scan runs, fastest first: anonymous, for websites, never an intrusive probe; each once. */
export function scanItems(packs: Map<string, LoadedPack>): LoadedItem[] {
  const seen = new Set<string>()
  return [...packs.values()]
    .flatMap(pack => pack.entries)
    .filter(item => {
      if (seen.has(item.key) || item.runs_on !== 'anonymous' || !item.applies_to.includes('website') || item.intrusive) return false
      seen.add(item.key)
      return true
    })
    .sort((a, b) => rankOf(a) - rankOf(b) || a.key.localeCompare(b.key))
}

export interface ScanOptions {
  /** each result, as it lands */
  onResult?: (result: Result) => void
  /** the daily AI budget: STANDARDS_AI_DAILY_USD and STANDARDS_AI_LEDGER when not given */
  budget?: AiBudget
  /** the bundled packs when not given */
  packs?: Map<string, LoadedPack>
  /**
   * The most seconds the scan takes; no limit when not given. At the limit no item starts, the running ones are stopped,
   * and each one that hasn't finished is a result that couldn't be measured. The summary follows within a few seconds.
   */
  maxSeconds?: number
}

export interface ScanSummary {
  url: string
  /** when the scan started */
  started_at: string
  /** an item made not applicable because a stricter item it is implied by is met → that item */
  implied_by: Record<string, string>
  /** "X of Y met", with what counts in neither said apart (R11) */
  tally: Tally
  /** What needs a manual review: the items whose result is `manual`, and the `manual:` lists of the met ones. */
  manual: { item: string; title: string; look_at: string[] }[]
  /** AI-judged items paused because the daily AI budget is spent */
  paused: string[]
  /** items that hadn't finished when the scan's time ran out */
  unfinished: string[]
  jurisdiction?: JurisdictionFound
  results: Result[]
}

/** Whether an item loads pages in the browser: the slow lane. */
const loadsPages = (item: LoadedItem) => item.check.kind === 'browser'

const OUT_OF_TIME = "the scan's time ran out before this check finished"

/** Fires `signal` and resolves `up` after `ms`, at once when it isn't more than 0; undefined without a limit. */
function timeLimit(ms: number | undefined) {
  if (ms === undefined) return undefined
  const controller = new AbortController()
  const { promise: up, resolve } = Promise.withResolvers<undefined>()
  const end = () => {
    controller.abort(new Error(OUT_OF_TIME))
    resolve(undefined)
  }
  const timer = ms > 0 ? setTimeout(end, ms) : undefined
  if (ms <= 0) end()
  return { signal: controller.signal, endsAt: performance.now() + ms, up, clear: () => clearTimeout(timer) }
}

/** Scans `url` with every anonymous item: results handed to `onResult` as they land, the summary at the end. */
export async function scan(url: string, options: ScanOptions = {}): Promise<ScanSummary> {
  const started_at = new Date().toISOString()
  const started = performance.now()
  const { maxSeconds } = options
  if (maxSeconds !== undefined && !(Number.isFinite(maxSeconds) && maxSeconds >= 0))
    throw new RangeError(`maxSeconds is ${maxSeconds}, not a number of seconds`)
  const target = await scannable(url)
  const packs = options.packs ?? (await loadPacks([BUNDLED_PACKS]))
  const items = scanItems(packs)
  const asset: Asset = { id: 'site', kind: 'website', url: target }
  const business: Business = { id: 'scan', name: hostOf(target), assets: [asset], packs: [...packs.keys()], waivers: [] }
  const ai = { model: SCAN_MODEL, budget: options.budget ?? budgetFromEnv() }

  const limit = timeLimit(maxSeconds === undefined ? undefined : maxSeconds * 1000 - (performance.now() - started))
  const run = new ScanRun(limit?.signal, limit?.endsAt)
  const results: Result[] = []
  const unfinished: string[] = []
  const outOfTime = (item: LoadedItem, ms: number) => {
    unfinished.push(item.key)
    return resultFor(business, { asset, item }, { state: 'error', reason: 'error', evidence: OUT_OF_TIME }, ms)
  }
  /** The checks the limit stopped, until they have wound down. */
  const stopping = new Set<Promise<unknown>>()
  const measure = async (item: LoadedItem) => {
    if (limit?.signal.aborted) return outOfTime(item, 0)
    const began = performance.now()
    const checking = inScan(run, () => checkCell(business, { asset, item }, undefined, { ai }))
    if (!limit) return checking
    const result = await Promise.race([checking, limit.up]).catch(error => {
      if (!limit.signal.aborted) throw error
    })
    // a check that ends once the time is up may have been cut short on the way: what it says isn't a measure
    if (result && !limit.signal.aborted) return result
    stopping.add(checking.catch(() => {}))
    return outOfTime(item, performance.now() - began)
  }
  const lane = async (queue: LoadedItem[]) => {
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const result = await measure(item)
        results.push(result)
        options.onResult?.(result)
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))
  }
  await Promise.all([lane(items.filter(item => !loadsPages(item))), lane(items.filter(loadsPages))])
  if (stopping.size) await Promise.race([Promise.all(stopping), Bun.sleep(WIND_DOWN_MS)])

  // a stricter item that is met makes the looser ones it implies not applicable
  const met = new Set(results.filter(result => result.state === 'pass').map(result => result.item))
  const implied_by = Object.fromEntries(items.filter(item => met.has(item.key)).flatMap(item => item.implies.map(key => [key, item.key])))
  const states = results.map((result): CellState => (implied_by[result.item] ? 'na' : result.state))
  const byKey = new Map(items.map(item => [item.key, item]))
  const manual = results.flatMap(result => {
    const item = byKey.get(result.item)!
    if (result.state === 'manual') return [{ item: item.key, title: item.title, look_at: [result.evidence, ...(item.manual ?? [])] }]
    if (result.state === 'pass' && item.manual) return [{ item: item.key, title: item.title, look_at: item.manual }]
    return []
  })
  // read from the home page the checks read; with the time up and no home page read, unknown
  const detecting = inScan(run, () => jurisdictionOf(asset))
  const jurisdiction = await (limit ? Promise.race([detecting, limit.up.then(() => Bun.sleep(WIND_DOWN_MS)).then(() => undefined)]) : detecting)
  limit?.clear()
  return {
    url: target,
    started_at,
    implied_by,
    tally: tally(states),
    manual,
    paused: results.filter(result => result.reason === 'budget').map(result => result.item),
    unfinished,
    ...(jurisdiction ? { jurisdiction } : {}),
    results,
  }
}
