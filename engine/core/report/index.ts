// The v1 scan result as data: its shape, its order and its counts (engine/contract/sample-result.md), and results of
// several scans joined into one. Nothing here runs a check or reads a file, so a host imports it wherever it runs
// (`just-standards/report`), with or without Bun.
import { z } from 'zod'
import {
  Area,
  Basis,
  type CouldntMeasureReason,
  type Crawl,
  FOUND_PAGES_BYTES,
  HomeAnswer,
  Interval,
  type Journey,
  type LinkProblem,
  Severity,
  type SiteTiming,
} from 'just-standards/schema'

/** The standard a result is checked against: fixed at v1 until releases. */
const STANDARD = 'v1'

export const CONTRACT = 'just-standards scan result, v1 (frozen 2026-12-12 for the design variants; `standards scan --json` outputs this shape)'

const AREAS: { id: Area; name: string }[] = [
  { id: 'lawful', name: 'Lawful' },
  { id: 'found', name: 'Found' },
  { id: 'fast', name: 'Fast' },
  { id: 'safe', name: 'Safe' },
  { id: 'usable', name: 'Usable' },
  { id: 'trustworthy', name: 'Trustworthy' },
  { id: 'converts', name: 'Converts' },
  { id: 'built-well', name: 'Built well' },
]

export type FindingState = 'met' | 'not_met' | 'manual' | 'couldnt_measure'

/** The words to show for each state: never "compliant", "certified" or "guaranteed". */
export const STATES: Record<FindingState, string> = {
  met: 'met',
  not_met: 'not met',
  manual: 'needs a manual review',
  couldnt_measure: "couldn't measure",
}

const FINDING_ORDER: FindingState[] = ['not_met', 'couldnt_measure', 'manual', 'met']
const SEVERITY_ORDER: Severity[] = ['must', 'should', 'nice']

export interface Finding {
  item: string
  title: string
  area: Area
  severity: Severity
  state: FindingState
  evidence: string
  /**
   * Couldn't measure only, and only where the engine knows why (CouldntMeasureReason): `budget`, `refused`,
   * `unavailable`, `prerequisite`, `error` or `time`. Additive to v1: absent on every other finding and when the cause is unknown.
   */
  reason?: CouldntMeasureReason
  /**
   * Only on a finding whose check judged the home page's answer itself (ai-visibility/reachable): the status the host
   * answered, and whether it is a refusal hosts are known to give. Additive to v1: absent on every other finding.
   */
  answer?: HomeAnswer
  /**
   * Only on a not met finding, and only where its check says: the pages it holds something against, the ones its evidence names first, and how
   * many there are where that is more. Additive to v1: absent when the finding is about the whole site, or the check doesn't say yet.
   */
  pages?: string[]
  pages_total?: number
  /**
   * Only on a not met finding about links (seo/internal-links): those that lead to no page, with the pages they stand on, and how many there
   * are in all. Additive to v1: absent on every other finding.
   */
  links?: LinkProblem[]
  links_total?: number
  basis: Basis
  checked_at: string
  /** when not met: the brief to paste into a coding agent */
  fix_prompt?: string
}

export interface NotApplicable {
  item: string
  title: string
  area: Area
  reason: string
}

interface Counts {
  met: number
  of: number
  must_not_met: number
  manual: number
  couldnt_measure: number
}

/**
 * What a result covers, on a result that isn't one full scan: a partial scan's, and one joined from several. A strict
 * reader of the v1 result adds `coverage: Coverage.optional()` before it asks for either; a full scan's result never has it.
 */
export const Coverage = z.object({
  /** Every item with a result here, met or not, the not applicable ones included: when it was checked, and which version of it. */
  items: z.record(
    z.string(),
    z.object({
      checked_at: z.string(),
      /** absent for an item from a result that didn't say, a full scan's without `--coverage`: whether its check has changed since isn't known */
      version: z.number().int().positive().optional(),
      /** checked because the site's owner agreed to it */
      needs_owner: z.literal(true).optional(),
    }),
  ),
  /** The rest of the standard: no result of these is in `findings`, `not_applicable` or any count. */
  not_checked: z.array(
    z.object({
      item: z.string(),
      title: z.string(),
      area: Area,
      severity: Severity,
      version: z.number().int().positive(),
      /** how often it is re-checked */
      interval: Interval.optional(),
      /** it runs only when asked for by name, with the agreement of the site's owner */
      needs_owner: z.literal(true).optional(),
      /** it was checked, but its check has changed since: that result no longer counts */
      changed: z.literal(true).optional(),
    }),
  ),
})
export type Coverage = z.infer<typeof Coverage>
type NotChecked = Coverage['not_checked'][number]

export interface ScanReport {
  contract: string
  url: string
  checked_at: string
  standard: { version: string; label: string }
  jurisdiction: {
    applied: string[]
    confidence: 'confident' | 'unclear'
    detected_from: { signal: 'domain' | 'language' | 'currency' | 'imprint'; value: string | null; reading: string }[]
    note: string
  }
  summary: Counts
  areas: ({ id: Area; name: string } & Counts)[]
  findings: Finding[]
  not_applicable: NotApplicable[]
  states: Record<FindingState, string>
  /** How the site answered this one scan (additive to v1, optional): what tells a slow site from the scan's own time limit. None in a joined result. */
  site_timing?: SiteTiming
  /** The pages this one scan's shared crawl read (additive to v1, optional): absent when no check asked for it or it didn't end in time. None in a joined result. */
  crawl?: Crawl
  /** An agent's walk of the site toward one task (additive to v1, optional): only where this one scan was asked for it. None in a joined result. */
  journey?: Journey
  coverage?: Coverage
}

/** Why a looser item doesn't apply: a stricter one, met, covers it. */
export const coveredBy = (item: string) => `${item} is met, which covers it`

const emptyCounts = (): Counts => ({ met: 0, of: 0, must_not_met: 0, manual: 0, couldnt_measure: 0 })

function countsOf(findings: Finding[]) {
  const counts = emptyCounts()
  for (const finding of findings) {
    if (finding.state === 'met') counts.met++
    if (finding.state === 'met' || finding.state === 'not_met') counts.of++
    if (finding.state === 'not_met' && finding.severity === 'must') counts.must_not_met++
    if (finding.state === 'manual') counts.manual++
    if (finding.state === 'couldnt_measure') counts.couldnt_measure++
  }
  return counts
}

const areaRank = (area: Area) => AREAS.findIndex(a => a.id === area)
const day = (date: string) => date.slice(0, 10)

/** "checked against just-standards v1 on 2026-12-16", or what is true of a result with several days or with items left out. */
function labelOf(from: string, to: string, partly: boolean) {
  const when = day(from) === day(to) ? `on ${day(from)}` : `between ${day(from)} and ${day(to)}`
  return `${partly ? 'partly checked' : 'checked'} against just-standards ${STANDARD} ${when}`
}

export interface Parts {
  url: string
  /** when the oldest result in it was checked; a scan's start */
  checked_at: string
  /** the newest one's, when that is another day */
  until?: string
  jurisdiction: ScanReport['jurisdiction']
  findings: Finding[]
  not_applicable: NotApplicable[]
  /** a scan's own timing of the site; a joined result has none */
  site_timing?: SiteTiming
  /** the pages a scan's crawl read; a joined result has none */
  crawl?: Crawl
  /** a scan's walk of the site; a joined result has none */
  journey?: Journey
  coverage?: Coverage
}

/** The findings with the pages of the first of them only, once all together would take too much: the later ones say how many they have. */
function withinPages(findings: Finding[]): Finding[] {
  let bytes = 0
  return findings.map(finding => {
    if (!finding.pages) return finding
    bytes += new TextEncoder().encode(JSON.stringify(finding.pages)).length
    if (bytes <= FOUND_PAGES_BYTES) return finding
    const { pages, ...rest } = finding
    return { ...rest, pages_total: finding.pages_total ?? pages.length }
  })
}

/** The v1 result of these findings: sorted, counted and labelled as the contract says. */
export function assemble({ url, checked_at, until = checked_at, jurisdiction, site_timing, crawl, journey, coverage, ...parts }: Parts): ScanReport {
  const findings = withinPages(
    parts.findings.toSorted(
      (a, b) =>
        areaRank(a.area) - areaRank(b.area) ||
        FINDING_ORDER.indexOf(a.state) - FINDING_ORDER.indexOf(b.state) ||
        SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
        a.item.localeCompare(b.item),
    ),
  )
  const not_applicable = parts.not_applicable.toSorted((a, b) => areaRank(a.area) - areaRank(b.area) || a.item.localeCompare(b.item))
  // the areas the result has items in, in their order
  const present = new Set([...findings, ...not_applicable].map(entry => entry.area))
  // what only runs when the owner agreed is no gap in a check without it
  const partly = !!coverage?.not_checked.some(entry => !entry.needs_owner)
  return {
    contract: CONTRACT,
    url,
    checked_at,
    standard: { version: STANDARD, label: labelOf(checked_at, until, partly) },
    jurisdiction,
    summary: countsOf(findings),
    areas: AREAS.filter(area => present.has(area.id)).map(area => ({ ...area, ...countsOf(findings.filter(f => f.area === area.id)) })),
    findings,
    not_applicable,
    states: STATES,
    ...(site_timing ? { site_timing } : {}),
    ...(crawl ? { crawl } : {}),
    ...(journey ? { journey } : {}),
    ...(coverage ? { coverage } : {}),
  }
}

/** Results that can't be joined into one. */
export class JoinError extends Error {}

/** One item's result in one of the joined results, with when it was checked and against which version. */
interface Entry {
  finding?: Finding
  notApplicable?: NotApplicable
  /** the items of the result it is from */
  among: Map<string, Entry>
  covered: Coverage['items'][string]
}

/** A result's entries by item. One without a coverage (a full scan's) says no version, and its start is when it found an item not applicable. */
function entriesOf({ findings, not_applicable, checked_at, coverage }: ScanReport) {
  const covered = (item: string, at: string) => coverage?.items[item] ?? { checked_at: at }
  const among = new Map<string, Entry>()
  for (const finding of findings) among.set(finding.item, { finding, among, covered: covered(finding.item, finding.checked_at) })
  for (const entry of not_applicable) among.set(entry.item, { notApplicable: entry, among, covered: covered(entry.item, checked_at) })
  return among
}

const time = ({ covered }: Entry) => Date.parse(covered.checked_at)

/** Whether `a` is of an older version of its item's check than `b`; false when either doesn't say. */
const older = (a: { version?: number }, b: { version?: number }) => a.version !== undefined && b.version !== undefined && a.version < b.version

/** Clocks of the machines that scan and join may differ by this much. */
const CLOCK_SKEW_MS = 5 * 60_000

/** What `joinResults` reads of a result. Keys it doesn't know are left alone. */
const Readable = z.looseObject({
  contract: z.literal(CONTRACT, { error: "it isn't of this contract" }),
  standard: z.looseObject({ version: z.literal(STANDARD, { error: `only results of the standard ${STANDARD} are joined here` }) }),
  url: z.string().min(1),
  checked_at: z.string(),
  jurisdiction: z.looseObject({ detected_from: z.array(z.looseObject({ value: z.string().nullable() })) }),
  findings: z.array(
    z.looseObject({
      item: z.string().min(1),
      title: z.string(),
      area: Area,
      severity: Severity,
      state: z.enum(['met', 'not_met', 'manual', 'couldnt_measure']),
      evidence: z.string(),
      basis: Basis,
      checked_at: z.string(),
      answer: HomeAnswer.optional(),
    }),
  ),
  not_applicable: z.array(z.looseObject({ item: z.string().min(1), title: z.string(), area: Area, reason: z.string() })),
  coverage: Coverage.optional(),
})
const When = z.iso.datetime({ offset: true })

/** Refuses a result `joinResults` can't read rightly: another contract or standard, a date that is none or still to come, an item twice. */
function readable(result: ScanReport, now: Date) {
  const parsed = Readable.safeParse(result)
  if (!parsed.success) throw new JoinError(`a result can't be read: ${z.prettifyError(parsed.error)}`)
  const { findings, not_applicable, coverage, checked_at } = result
  const dates = [checked_at, ...findings.map(finding => finding.checked_at), ...Object.values(coverage?.items ?? {}).map(item => item.checked_at)]
  for (const date of dates) {
    if (!When.safeParse(date).success) throw new JoinError(`a result has a date that can't be read: "${date}"`)
    if (Date.parse(date) > now.getTime() + CLOCK_SKEW_MS)
      throw new JoinError(`a result is dated ${date}, which is still to come: it would stay the newest until then`)
  }
  const items = [...findings, ...not_applicable, ...(coverage?.not_checked ?? [])].map(entry => entry.item)
  const twice = items.find((item, i) => items.indexOf(item) !== i)
  if (twice) throw new JoinError(`a result has ${twice} twice`)
  if (!coverage) return
  const has = new Set([...findings, ...not_applicable].map(entry => entry.item))
  const covered = Object.keys(coverage.items)
  const odd =
    covered.length !== has.size || covered.some(item => !has.has(item))
      ? 'other items than it has results of'
      : findings.find(finding => coverage.items[finding.item]?.checked_at !== finding.checked_at)?.item
  if (odd) throw new JoinError(`a result's coverage doesn't fit its findings: ${odd}`)
}

/** Whether a result says which version of each check ran: a full scan's without `--coverage` doesn't, nor one joined of only those. */
const saysVersions = ({ coverage }: ScanReport) =>
  !!coverage && (coverage.not_checked.length > 0 || Object.values(coverage.items).some(({ version }) => version !== undefined))

/**
 * The results of several scans of one site, partial or full, as one valid v1 result: each item's newest, with its own
 * date, and never an older version of its check over a newer one. The standard is that of the newest result no other one has a
 * newer version of a check than: an item it no longer has is dropped; one no result has, or whose check has
 * changed since it was last checked, is in `coverage.not_checked` and in no count. A full scan's result says which version
 * of each check ran only with `coverage` (`--coverage`): without it, it can only be the oldest, its results are kept until
 * checked again, and they have no version in
 * `coverage.items`. A joined result can be joined again, so a host may keep one result per site and join each new scan into it.
 *
 * What the whole-result fields then mean: `checked_at` is the oldest date in it, so nothing here is older than it says;
 * the label names both days when they differ, and says "partly checked" while something isn't checked yet; `summary` and
 * `areas` count the findings in it, whatever their dates. It has no `site_timing`: each scan timed only what it ran, so none
 * of their timings is the joined result's, nor would a sum or a median of them be.
 *
 * Throws JoinError for results that can't be joined: none, of different sites, not of this contract or standard,
 * a full scan's without `coverage` newer than one with it, or with a date that can't be read or is later than `now` by more than five minutes, which would win over every result until then.
 */
export function joinResults(results: ScanReport[], now = new Date()): ScanReport {
  if (!Array.isArray(results) || !results.length) throw new JoinError('no result to join')
  if (Number.isNaN(now.getTime())) throw new JoinError('now is no date')
  for (const result of results) readable(result, now)
  const urls = [...new Set(results.map(result => result.url))]
  if (urls.length > 1) throw new JoinError(`these are results of different sites: ${urls.join(', ')}`)

  // without versions a result can be the start of the others, never news to them: it may be of an older engine
  const versioned = results.filter(saysVersions)
  const start = Math.min(...versioned.map(result => Date.parse(result.checked_at)))
  const late = results.find(result => !saysVersions(result) && Date.parse(result.checked_at) > start)
  if (late)
    throw new JoinError(
      `the full scan of ${late.checked_at} doesn't say which version of each check ran, so it can't be joined with older results that do: scan with --coverage`,
    )

  const read = results
    .map(result => ({ result, entries: entriesOf(result) }))
    .map(one => ({ ...one, newest: Math.max(Date.parse(one.result.checked_at), ...[...one.entries.values()].map(time)) }))
    // the sort is stable: of two at the same time, the one given later counts as newer
    .sort((a, b) => a.newest - b.newest)
  // scans at once may be of two versions of the engine, and the older one end last: its list of checks is no news then
  const latest = new Map<string, number>()
  const versions = read.map(({ result: { coverage } }) => [
    ...Object.entries(coverage?.items ?? {}).map(([item, { version }]) => ({ item, version })),
    ...(coverage?.not_checked ?? []),
  ])
  for (const { item, version } of versions.flat()) if (version !== undefined) latest.set(item, Math.max(version, latest.get(item) ?? 0))
  const current = read.findLast(
    ({ result }, i) => (!versioned.length || saysVersions(result)) && !versions[i]!.some(one => older(one, { version: latest.get(one.item) })),
  )
  const newest = current ?? read.findLast(({ result }) => !versioned.length || saysVersions(result))!

  // the standard as the newest result knows it: what it checked and what it says it didn't
  const unchecked = new Map<string, NotChecked>((newest.result.coverage?.not_checked ?? []).map(entry => [entry.item, entry]))
  const standard = new Set([...newest.entries.keys(), ...unchecked.keys()])
  // each as the result with its newest version lists it
  for (const { result } of read)
    for (const entry of result.coverage?.not_checked ?? []) {
      const listed = unchecked.get(entry.item)
      if (listed ? older(listed, entry) : standard.has(entry.item) && entry.version === latest.get(entry.item)) unchecked.set(entry.item, entry)
    }

  const kept = new Map<string, Entry>()
  /** items a result has at an older version of their check, which doesn't count any more */
  const outdated = new Set(results.flatMap(({ coverage }) => coverage?.not_checked.filter(entry => entry.changed).map(entry => entry.item) ?? []))
  for (const { entries } of read)
    for (const [item, entry] of entries) {
      const other = kept.get(item)
      if (!standard.has(item)) continue
      if (older(entry.covered, { version: latest.get(item) })) {
        outdated.add(item)
        continue
      }
      // one that doesn't say its version started before the others
      const said = entry.covered.version !== undefined
      if (other && said !== (other.covered.version !== undefined) ? said : !other || time(entry) >= time(other)) kept.set(item, entry)
    }

  // what doesn't say its version started before the one that no longer counts: it counts no more than that
  for (const item of outdated) if (kept.get(item)?.covered.version === undefined) kept.delete(item)

  // a stricter item and the looser ones it covers when met are one answer: two scans at once may each have the newest of one
  const coveredOnce = new Map([...standard].map(item => [coveredBy(item), item]))
  for (const { entries } of read)
    for (const [item, { notApplicable }] of entries) {
      const strict = notApplicable && kept.get(coveredOnce.get(notApplicable.reason) ?? '')
      const mine = kept.get(item)
      // they agree: covered by one that is met, or not covered by one that isn't
      if (!strict || !mine || (strict.finding?.state === 'met') === (mine.notApplicable?.reason === notApplicable.reason)) continue
      const together = strict.among.get(item)
      if (together && !older(together.covered, { version: latest.get(item) })) kept.set(item, together)
    }

  const not_checked: NotChecked[] = []
  const leaveOut = (entry: NotChecked, changed: boolean) => {
    kept.delete(entry.item)
    not_checked.push({ ...entry, ...(changed ? { changed } : {}) })
  }
  for (const entry of unchecked.values()) {
    if (!kept.has(entry.item)) leaveOut(entry, outdated.has(entry.item))
  }
  // not applicable because a stricter item was met: only for as long as that result counts
  const met = new Set([...kept.values()].flatMap(({ finding }) => (finding?.state === 'met' ? [coveredBy(finding.item)] : [])))
  for (const [item, { notApplicable }] of kept) {
    const entry = unchecked.get(item)
    if (entry && notApplicable && coveredOnce.has(notApplicable.reason) && !met.has(notApplicable.reason)) leaveOut(entry, true)
  }

  const entries = [...kept.values()].sort((a, b) => time(a) - time(b))
  // where the site's business is, as the newest scan that could read its home page saw it
  const detected = read.findLast(({ result }) => result.jurisdiction.detected_from.some(signal => signal.value !== null)) ?? newest
  return assemble({
    url: newest.result.url,
    checked_at: entries[0]?.covered.checked_at ?? newest.result.checked_at,
    until: entries.at(-1)?.covered.checked_at,
    jurisdiction: detected.result.jurisdiction,
    findings: entries.flatMap(({ finding }) => finding ?? []),
    not_applicable: entries.flatMap(({ notApplicable }) => notApplicable ?? []),
    coverage: {
      items: Object.fromEntries([...kept].map(([item, { covered }]) => [item, covered] as const).sort(([a], [b]) => a.localeCompare(b))),
      not_checked: not_checked.sort((a, b) => areaRank(a.area) - areaRank(b.area) || a.item.localeCompare(b.item)),
    },
  })
}
