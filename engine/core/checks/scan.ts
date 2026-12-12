// The anonymous scan (W1): every `runs_on: anonymous` item of the bundled packs on one URL, with no workspace, fastest
// first, each result handed on as it lands. AI-judged items (`cost: model`) run on Haiku 5.5 within the daily AI budget;
// once it is spent they return `error` with the reason `budget`, and the rest still runs.
import { type Asset, BUNDLED_PACKS, type Business, type LoadedItem, type LoadedPack, loadPacks, type Result } from '../workspace/index.ts'
import { type AiBudget, budgetFromEnv } from './budget.ts'
import { type CellState, checkCell, type Tally, tally } from './cells.ts'
import { jurisdictionOf, type JurisdictionFound } from './features.ts'
import { assertPublic, hostOf } from './web/index.ts'

/** The model AI-judged items run on in an anonymous scan (R6). */
export const SCAN_MODEL = 'claude-haiku-5-5'
const CONCURRENCY = 6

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
  jurisdiction?: JurisdictionFound
  results: Result[]
}

/** Throws when `url` can't be scanned: not an absolute http(s) URL, or a private address (the guard, R7). */
export async function scannable(url: string) {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${url} is not a URL: give one like https://example.com`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error(`${url} can't be checked: only http and https URLs are`)
  await assertPublic(parsed.href)
  return parsed.href
}

/** Scans `url` with every anonymous item: results handed to `onResult` as they land, the summary at the end. */
export async function scan(url: string, options: ScanOptions = {}): Promise<ScanSummary> {
  const started_at = new Date().toISOString()
  const target = await scannable(url)
  const packs = options.packs ?? (await loadPacks([BUNDLED_PACKS]))
  const items = scanItems(packs)
  const asset: Asset = { id: 'site', kind: 'website', url: target }
  const business: Business = { id: 'scan', name: hostOf(target), assets: [asset], packs: [...packs.keys()], waivers: [] }
  const ai = { model: SCAN_MODEL, budget: options.budget ?? budgetFromEnv() }

  const queue = [...items]
  const results: Result[] = []
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const result = await checkCell(business, { asset, item }, undefined, { ai })
      results.push(result)
      options.onResult?.(result)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))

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
  const jurisdiction = await jurisdictionOf(asset)
  return {
    url: target,
    started_at,
    implied_by,
    tally: tally(states),
    manual,
    paused: results.filter(result => result.reason === 'budget').map(result => result.item),
    ...(jurisdiction ? { jurisdiction } : {}),
    results,
  }
}
