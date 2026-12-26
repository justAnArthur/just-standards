// The anonymous scan (W1): every `runs_on: anonymous` item of the bundled packs on one URL, with no workspace, fastest
// first, each result handed on as it lands. Items that load pages in a browser run beside the others, each lane fastest
// first and held to its own limit at the site. With a time limit, what hasn't finished by then couldn't be measured. AI-judged items (`cost: model`) run on Haiku 5.5 within the daily AI budget;
// once it is spent they return `error` with the reason `budget`, and the rest still runs.
//
// A partial scan runs only the items it is asked for, by name or by interval, with what decides their results: the items
// one implies or is implied by run with it, and the check of whether the site can be reached runs when the site refused
// any. What a check reads (the crawl, the home page's features and jurisdiction, a visit) is read when the first check
// asks for it and shared from then on (`runMemory`), so an item alone reads what it would read beside all the others.
import {
  type Asset,
  BUNDLED_PACKS,
  type Business,
  type Interval,
  type LoadedItem,
  type LoadedPack,
  loadPacks,
  type Result,
  type SiteTiming,
  type Crawl,
  type Journey,
} from '../workspace/index.ts'
import { type AiBudget, budgetFromEnv } from './budget.ts'
import { type CellState, checkCell, resultFor, SelectionError, type Tally, tally } from './cells.ts'
import { checkedSite } from './expect.ts'
import { jurisdictionOf, type JurisdictionFound } from './features.ts'
import { scannable } from '../guard/index.ts'
import { journey } from './journey/index.ts'
import { blankedAll, withBypass } from './bypass.ts'
import { Bill, inScan, ScanRun } from './scan-run.ts'
import { crawlMap, hostOf, placedOn } from './web/index.ts'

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

/** Whether the site's owner has to agree first: an intrusive probe, or an item for saved sites only. */
export const needsOwner = (item: LoadedItem) => item.runs_on === 'site' || item.intrusive

/** Every item that can be checked with a site's URL alone, fastest first, each once; some only when its owner agreed (`needsOwner`). */
export function urlItems(packs: Map<string, LoadedPack>): LoadedItem[] {
  const seen = new Set<string>()
  return [...packs.values()]
    .flatMap(pack => pack.entries)
    .filter(item => {
      if (seen.has(item.key) || (item.runs_on !== 'anonymous' && item.runs_on !== 'site') || !item.applies_to.includes('website')) return false
      seen.add(item.key)
      return true
    })
    .sort((a, b) => rankOf(a) - rankOf(b) || a.key.localeCompare(b.key))
}

/** The items an anonymous scan runs, fastest first: anonymous, for websites, never an intrusive probe; each once. */
export const scanItems = (packs: Map<string, LoadedPack>) => urlItems(packs).filter(item => !needsOwner(item))

/** Which items a partial scan runs: the named ones and those of the intervals, together. With neither, the scan is a full one. */
export interface ScanSelection {
  /** item keys, an item's old ones included */
  items?: string[]
  /** every item the full scan runs that is re-checked this often */
  intervals?: Interval[]
  /** The site's owner agreed to the named items that need it: an intrusive probe, or an item for saved sites only. */
  ownerAgreed?: boolean
}

/** Whether the selection asks for a partial scan. */
const isPartial = ({ items, intervals }: ScanSelection) => items !== undefined || intervals !== undefined

/** Why a scan can't run the item named `key`, which isn't one of `urlItems`. */
function unfit(packs: Map<string, LoadedPack>, key: string) {
  const item = [...packs.values()].flatMap(pack => pack.entries).find(entry => entry.key === key || entry.aliases.includes(key))
  if (!item) return `there is no item ${key}`
  if (!item.applies_to.includes('website')) return `${key} isn't for websites`
  return item.runs_on === 'source' ? `${key} reads the site's repo, and a scan has only its URL` : `${key} doesn't say it runs on a scan (runs_on)`
}

/**
 * The items with every one an `implies` ties to them, both ways: met, a stricter item makes the looser one not applicable,
 * so neither has its full-scan result without the other.
 */
function withImplied(chosen: LoadedItem[], all: LoadedItem[]) {
  const kept = new Set(chosen)
  // a Set is walked to its end, what is added on the way included
  for (const item of kept) for (const other of all) if (item.implies.includes(other.key) || other.implies.includes(item.key)) kept.add(other)
  return all.filter(item => kept.has(item))
}

/**
 * The items a scan with this selection runs. A name that can't be run is an error, never left out: a host would take the
 * item for checked.
 */
export function selectItems(packs: Map<string, LoadedPack>, selection: ScanSelection = {}): LoadedItem[] {
  if (!isPartial(selection)) return scanItems(packs)
  const { items: names = [], intervals = [], ownerAgreed } = selection
  const all = urlItems(packs)
  const problems: string[] = []
  const named = names.flatMap(name => {
    const item = all.find(entry => entry.key === name) ?? all.find(entry => entry.aliases.includes(name))
    if (!item) problems.push(unfit(packs, name))
    else if (needsOwner(item) && !ownerAgreed) problems.push(`${name} needs the agreement of the site's owner (--owner-agreed, ownerAgreed)`)
    return item ?? []
  })
  if (problems.length) throw new SelectionError(`the scan can't run every item asked for: ${problems.join('; ')}`)
  const due = all.filter(item => !needsOwner(item) && item.interval && intervals.includes(item.interval))
  const chosen = [...new Set([...named, ...due])]
  if (!chosen.length) throw new SelectionError('the scan is asked for no item: name one, or an interval that has some')
  return withImplied(
    chosen,
    all.filter(item => !needsOwner(item) || chosen.includes(item)),
  )
}

/**
 * Those of the scan's `items` that `names` leaves out, an item's old key included. A name the scan has no item for is an
 * error: a host would take that check for left out while it runs under another name, or never was in the scan.
 */
export function leftOutOf(items: LoadedItem[], names: string[] = []): Set<LoadedItem> {
  const found = names.map(name => items.find(item => item.key === name) ?? items.find(item => item.aliases.includes(name)))
  const unknown = names.filter((_, i) => !found[i])
  if (unknown.length) throw new SelectionError(`the scan can't leave out what isn't in it: ${unknown.join(', ')}`)
  return new Set(found.flatMap(item => item ?? []))
}

/** The item that says whether the site lets the checker in: what a refused result is read with. */
const REACHABLE = 'ai-visibility/reachable'

export interface ScanOptions extends ScanSelection {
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
  /** Say in the v1 result what it covers (`coverage`) for a full scan too: for a host that joins its result with others. */
  coverage?: boolean
  /**
   * Item keys of this scan that aren't run and ask nothing, of the site or of a model: each is a result that couldn't be
   * measured for our own limit (`budget`), whose evidence says it was left out on purpose. A key that isn't in the scan is refused; so is, in a partial scan that doesn't
   * name it, the check a refused result is read with (`ai-visibility/reachable`), which is added only if the site refuses.
   */
  without?: string[]
  /**
   * The secret the site's firewall lets the checker through for, sent as `x-standards-check` and
   * `x-vercel-protection-bypass` to the site's own origin over HTTPS and nowhere else, and blanked in all the scan returns.
   */
  bypass?: string
  /**
   * Also have an agent walk the site toward one task (a booking, a price, a way to make contact), once the checks have
   * read it: a model's cost, up to $0.40 of the AI budget, and up to four minutes. Its evidence is written into `dir`. It
   * changes no result, count or other key, whatever becomes of it. It needs a crawl, which a check of the scan makes.
   */
  journey?: { dir: string }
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
  /** items left out on purpose (`without`) */
  left_out: string[]
  /** items that hadn't finished when the scan's time ran out */
  unfinished: string[]
  /** how the site answered this scan: what tells a slow site from the scan's own time limit */
  site_timing: SiteTiming
  /** the pages the shared crawl read, if a check asked for it and it ended in time */
  crawl?: Crawl
  jurisdiction?: JurisdictionFound
  /** what the walk asked for with `journey` found */
  journey?: Journey
  /** the v1 result says what it covers: a partial scan, or one asked to */
  coverage?: true
  results: Result[]
}

/** Whether an item loads pages in the browser: the slow lane. */
const loadsPages = (item: LoadedItem) => item.check.kind === 'browser'

/** What a check left out with `without` says. */
const LEFT_OUT = 'this check was left out of the scan on purpose: nothing was asked'

const OUT_OF_TIME = "the scan's time ran out before this check finished"

/** The longest time limit: a timer holds no more milliseconds, and fires at once beyond. */
export const MAX_SECONDS = Math.floor((2 ** 31 - 1) / 1000)

/** Fires `signal` after `ms`, at once when it isn't more than 0; `gone` resolves when what it stopped has had its time to wind down. */
function timeLimit(ms: number) {
  const controller = new AbortController()
  const { promise: up, resolve } = Promise.withResolvers<undefined>()
  const end = () => {
    controller.abort(new Error(OUT_OF_TIME))
    resolve(undefined)
  }
  const endsAt = performance.now() + ms
  const timer = ms > 0 ? setTimeout(end, ms) : undefined
  if (ms <= 0) end()
  const gone = up.then(() => Bun.sleep(WIND_DOWN_MS)).then(() => undefined)
  return { signal: controller.signal, endsAt, up, gone, clear: () => clearTimeout(timer) }
}

/**
 * The address to scan (`scannable`), or `url` itself when `up` comes first: a resolver that hangs doesn't hold the scan
 * past its time, and with the time up nothing is asked of the address.
 */
export async function within(up: Promise<unknown>, url: string) {
  const found = await Promise.race([scannable(url), up.then(() => undefined)])
  return found ?? new URL(url).href
}

/** Scans `url` with every anonymous item, or those asked for: results handed to `onResult` as they land, the summary at the end. */
export async function scan(url: string, options: ScanOptions = {}): Promise<ScanSummary> {
  const { maxSeconds } = options
  if (maxSeconds !== undefined && !(maxSeconds >= 0 && maxSeconds <= MAX_SECONDS))
    throw new RangeError(`maxSeconds is ${maxSeconds}, not a number of seconds up to ${MAX_SECONDS}`)
  const limit = maxSeconds === undefined ? undefined : timeLimit(maxSeconds * 1000)
  try {
    return await scanWithin(limit, url, options)
  } finally {
    limit?.clear()
  }
}

async function scanWithin(limit: ReturnType<typeof timeLimit> | undefined, url: string, options: ScanOptions): Promise<ScanSummary> {
  const started_at = new Date().toISOString()
  const packs = options.packs ?? (await loadPacks([BUNDLED_PACKS]))
  const items = selectItems(packs, options)
  const leftOut = leftOutOf(items, options.without)
  const target = await (limit ? within(limit.up, url) : scannable(url))
  return withBypass(target, options.bypass, () =>
    scanItemsOf(target, { partial: isPartial(options) || undefined, limit, packs, items, leftOut, started_at }, options),
  )
}

interface Scanning {
  partial?: true
  limit?: ReturnType<typeof timeLimit>
  packs: Map<string, LoadedPack>
  items: LoadedItem[]
  leftOut: Set<LoadedItem>
  started_at: string
}

async function scanItemsOf(target: string, { partial, limit, packs, items, leftOut, started_at }: Scanning, options: ScanOptions): Promise<ScanSummary> {
  // before the first read of it: its pacing, its retries and its secret are then the same whichever item reads first
  checkedSite(target)
  const asset: Asset = { id: 'site', kind: 'website', url: target }
  const business: Business = { id: 'scan', name: hostOf(target), assets: [asset], packs: [...packs.keys()], waivers: [] }
  const ai = { model: SCAN_MODEL, budget: options.budget ?? budgetFromEnv() }

  const run = new ScanRun({ url: target, signal: limit?.signal, endsAt: limit?.endsAt })
  const results: Result[] = []
  const unfinished: string[] = []
  /** The journey says of its own failure only that it failed: nothing of it is the scan's. */
  const walk = async (dir: string): Promise<Journey> => {
    const notWalked = (reason: 'error' | 'time'): Journey => ({ state: 'not_walked', reason, runs: [] })
    const walking = inScan(run, () => journey(target, { dir, budget: ai.budget, signal: limit?.signal, endsAt: limit?.endsAt })).catch(() => notWalked('error'))
    return limit ? Promise.race([walking, limit.gone.then(() => notWalked('time'))]) : walking
  }
  const measure = async (item: LoadedItem): Promise<Result> => {
    const bill = new Bill()
    const began = performance.now()
    const outOfTime = () => {
      unfinished.push(item.key)
      return { ...resultFor(business, { asset, item }, { state: 'error', reason: 'time', evidence: OUT_OF_TIME }, performance.now() - began), ...bill.costs }
    }
    if (limit?.signal.aborted) return outOfTime()
    const checking = inScan(run, () => checkCell(business, { asset, item }, undefined, { ai }), bill)
    if (!limit) return { ...(await checking), ...bill.costs }
    // at the limit a check gets a moment to wind down: its pages closed, its judge stopped and what that cost known
    const result = await Promise.race([checking, limit.gone]).catch(error => {
      if (!limit.signal.aborted) throw error
    })
    // a check that ends once the time is up may have been cut short on the way: what it says isn't a measure
    return result && !limit.signal.aborted ? { ...result, ...bill.costs } : outOfTime()
  }
  const land = (result: Result) => {
    results.push(result)
    options.onResult?.(result)
  }
  const lane = async (queue: LoadedItem[]) => {
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) land(blankedAll(await measure(item)))
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))
  }
  const lanes = (queue: LoadedItem[]) => Promise.all([lane(queue.filter(item => !loadsPages(item))), lane(queue.filter(loadsPages))])
  for (const item of leftOut) land(resultFor(business, { asset, item }, { state: 'error', reason: 'budget', evidence: LEFT_OUT }, 0))
  const running = items.filter(item => !leftOut.has(item))
  await lanes(running.filter(item => !item.intrusive))
  // read from the home page the checks read; with the time up and no home page read, unknown
  const detecting = inScan(run, () => jurisdictionOf(asset))
  const detected = await (limit ? Promise.race([detecting, limit.gone.then(() => Bun.sleep(WIND_DOWN_MS)).then(() => undefined)]) : detecting)
  const jurisdiction = detected && blankedAll(detected)
  // what the site refused is read with what it answers the checker at its door, which a full scan always has; so is a
  // measure that failed without saying why where the home page couldn't be read either
  const turnedAway = ({ state, reason }: Result) => state === 'error' && (reason === 'refused' || (!reason && !detected))
  if (partial && results.some(turnedAway)) await lanes(scanItems(packs).filter(item => item.key === REACHABLE && !items.includes(item)))
  // last of the checks: a firewall that takes the probe for an attack may refuse whatever comes after it
  await lanes(running.filter(item => item.intrusive))
  // after every check: the walk takes neither their time nor their welcome
  const walked = options.journey ? await walk(options.journey.dir) : undefined

  // of what the run remembers, so also when the time is up: a few milliseconds, or about a second for 20 pages of 20,000 links each
  const read = await inScan(run, () => crawlMap(target))
  const map = read && blankedAll(read)
  const urls = new Map(map?.urlOf)

  // a stricter item that is met makes the looser ones it implies not applicable
  const met = new Set(results.filter(result => result.state === 'pass').map(result => result.item))
  const implied_by = Object.fromEntries(items.filter(item => met.has(item.key)).flatMap(item => item.implies.map(key => [key, item.key])))
  const states = results.map((result): CellState => (implied_by[result.item] ? 'na' : result.state))
  const left_out = [...leftOut].map(item => item.key)
  const byKey = new Map(urlItems(packs).map(item => [item.key, item]))
  const manual = results.flatMap(result => {
    const item = byKey.get(result.item)!
    if (result.state === 'manual') return [{ item: item.key, title: item.title, look_at: [result.evidence, ...(item.manual ?? [])] }]
    if (result.state === 'pass' && item.manual) return [{ item: item.key, title: item.title, look_at: item.manual }]
    return []
  })
  return {
    url: target,
    started_at,
    implied_by,
    tally: tally(states),
    manual,
    paused: results.filter(result => result.reason === 'budget' && !left_out.includes(result.item)).map(result => result.item),
    left_out,
    unfinished,
    site_timing: run.site.timing,
    ...(map ? { crawl: map.crawl } : {}),
    ...(jurisdiction ? { jurisdiction } : {}),
    ...(walked ? { journey: walked } : {}),
    ...(partial || options.coverage ? { coverage: true as const } : {}),
    results: results.map(result => placedOn(result, urls)),
  }
}
