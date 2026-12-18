// The scan result as the website reads it: the frozen v1 contract (engine/contract/sample-result.md). The engine's states
// stay pass, fail, manual, error and na (R15); this maps them to the words a report shows, and gives every finding
// not met the fix prompt `standards prompt` would.
import {
  BUNDLED_PACKS,
  type Area,
  type Basis,
  type Business,
  CouldntMeasureReason,
  type LoadedItem,
  type LoadedPack,
  type Result,
  type Severity,
  type SiteTiming,
} from '../workspace/index.ts'
import { EU_MEMBERS, type JurisdictionFound, type ScanSummary } from '../checks/index.ts'
import { fixPrompt } from './prompt.ts'

export const CONTRACT = 'just-standards scan result, v1 (frozen 2026-12-12 for the design variants; `standards scan --json` outputs this shape)'

/** The standard a result is checked against: fixed at v1 until releases (row 4). */
const STANDARD = 'v1'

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
   * `unavailable`, `prerequisite` or `error`. Additive to v1: absent on every other finding and when the cause is unknown.
   */
  reason?: CouldntMeasureReason
  basis: Basis
  checked_at: string
  /** when not met: the brief to paste into a coding agent */
  fix_prompt?: string
}

interface Counts {
  met: number
  of: number
  must_not_met: number
  manual: number
  couldnt_measure: number
}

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
  not_applicable: { item: string; title: string; area: Area; reason: string }[]
  states: Record<FindingState, string>
  /** How the site answered the scan (additive to v1, optional): what tells a slow site from the scan's own time limit. */
  site_timing?: SiteTiming
}

const findingState = (state: Result['state']): FindingState | undefined =>
  state === 'pass' ? 'met' : state === 'fail' ? 'not_met' : state === 'manual' ? 'manual' : state === 'error' ? 'couldnt_measure' : undefined

/** A couldn't-measure result's reason for the contract: `jurisdiction` belongs to `na` and is never a finding's. */
const measureReason = (result: Result) => {
  const parsed = CouldntMeasureReason.safeParse(result.reason)
  return parsed.success ? { reason: parsed.data } : {}
}

const region = new Intl.DisplayNames('en', { type: 'region' })
const languageName = new Intl.DisplayNames('en', { type: 'language' })
const countryName = (code: string) => region.of(code.toUpperCase()) ?? code

/** Hosting platforms whose subdomains say nothing about where the business is. */
const PLATFORMS =
  /\.(github\.io|gitlab\.io|vercel\.app|netlify\.app|pages\.dev|workers\.dev|web\.app|firebaseapp\.com|herokuapp\.com|onrender\.com|fly\.dev|wixsite\.com|webflow\.io|framer\.website|framer\.app|squarespace\.com|myshopify\.com|wordpress\.com|blogspot\.com)$/i

function domainReading(found: JurisdictionFound) {
  const { host } = found.seen
  const platform = host.match(PLATFORMS)
  if (platform) return `a platform domain (${platform[1]}), says nothing about the country`
  const tld = found.signals.find(signal => signal.signal === 'tld')
  if (tld?.value === '.eu') return 'an EU domain (.eu)'
  if (tld?.country) return `a ${countryName(tld.country)} domain (${tld.value})${tld.eu ? ', inside the EU' : ', outside the EU'}`
  return `a generic domain (.${host.split('.').pop()}), says nothing about the country`
}

function languageReading(found: JurisdictionFound) {
  const tag = found.seen.language
  if (!tag) return 'no language declared on the page'
  const signal = found.signals.find(s => s.signal === 'language' && s.value === tag)
  const name = languageName.of(tag.split(/[-_]/)[0]!) ?? tag
  if (signal?.country) return `${name}, as used in ${countryName(signal.country)}`
  if (/^en\b/i.test(tag)) return 'English is used across the EU and beyond'
  return `${name} is used in more than one country`
}

function currencyReading(found: JurisdictionFound): { value: string | null; reading: string } {
  const currencies = found.signals.filter(signal => signal.signal === 'currency')
  if (!currencies.length) return { value: null, reading: 'no prices on the page' }
  const value = currencies.map(signal => signal.value).join(', ')
  const readings = currencies.map(signal =>
    signal.value === 'EUR' ? 'euro, the euro area inside the EU' : `${signal.value}, the currency of ${countryName(signal.country!)}`,
  )
  return { value, reading: `prices in ${readings.join('; ')}` }
}

function imprintReading(found: JurisdictionFound): { value: string | null; reading: string } {
  const addresses = found.signals.filter(signal => signal.signal === 'address')
  if (!addresses.length) return { value: null, reading: 'no imprint or company address found' }
  const value = addresses.map(signal => signal.value).join(', ')
  if (addresses.length > 1) return { value, reading: `addresses in ${addresses.map(a => countryName(a.value)).join(', ')}: no single seat` }
  const [address] = addresses
  return {
    value,
    reading: `the company address is in ${countryName(address!.value)}${EU_MEMBERS.has(address!.country!) ? ', inside the EU' : ', outside the EU'}`,
  }
}

function jurisdictionOf(found: JurisdictionFound | undefined): ScanReport['jurisdiction'] {
  const none = "the home page couldn't be read"
  const detected_from: ScanReport['jurisdiction']['detected_from'] = found
    ? [
        { signal: 'domain', value: found.seen.host, reading: domainReading(found) },
        { signal: 'language', value: found.seen.language ?? null, reading: languageReading(found) },
        { signal: 'currency', ...currencyReading(found) },
        { signal: 'imprint', ...imprintReading(found) },
      ]
    : (['domain', 'language', 'currency', 'imprint'] as const).map(signal => ({ signal, value: null, reading: none }))
  // confident only beyond one weak signal: an EU imprint, or two kinds of signal in the EU and none outside it
  const confident = !!found?.confident
  return {
    // national checks aren't switched on yet: EU-wide only, whatever was detected (R12)
    applied: ['eu'],
    confidence: confident ? 'confident' : 'unclear',
    detected_from,
    note: confident
      ? `in the EU${found!.country ? ` (${countryName(found!.country)})` : ''}: EU-wide checks applied; national checks are not switched on`
      : 'jurisdiction unclear: only EU-wide checks applied; national checks are not switched on',
  }
}

const emptyCounts = (): Counts => ({ met: 0, of: 0, must_not_met: 0, manual: 0, couldnt_measure: 0 })

function count(counts: Counts, finding: Finding) {
  if (finding.state === 'met') counts.met++
  if (finding.state === 'met' || finding.state === 'not_met') counts.of++
  if (finding.state === 'not_met' && finding.severity === 'must') counts.must_not_met++
  if (finding.state === 'manual') counts.manual++
  if (finding.state === 'couldnt_measure') counts.couldnt_measure++
}

/** The scan's result as the v1 contract: what the website and `standards scan --json` show. */
export async function scanReport(summary: ScanSummary, packs: Map<string, LoadedPack>): Promise<ScanReport> {
  const items = new Map([...packs.values()].flatMap(pack => pack.entries.map(item => [item.key, item] as const)))
  const areaOf = (item: LoadedItem) => {
    const area = packs.get(item.pack)?.area
    if (!area) throw new Error(`pack ${item.pack} has no area: standards validate asks for one`)
    return area
  }
  const basisOf = (item: LoadedItem) => {
    if (!item.basis) throw new Error(`${item.key} has no basis: standards validate asks for one`)
    return item.basis
  }

  // the brief for an item not met, as `standards prompt` writes it, from this scan's results
  const asset = { id: 'site', kind: 'website' as const, url: summary.url }
  const business: Business = { id: 'scan', name: new URL(summary.url).hostname, assets: [asset], packs: [...packs.keys()], waivers: [] }
  const ws = { dir: BUNDLED_PACKS, businesses: [business], workers: [], packs, aliases: new Map(), packAliases: new Map() }
  const results = Object.fromEntries(summary.results.map(result => [`site:${result.item}`, result]))
  // packs named where anyone can read them, never by this machine's folders: the result is shown in public
  const prompt = (key: string) => fixPrompt(ws, business, 'site', [key], `standards/site-${key.split('/')[1]}`, { results, packFiles: 'portable' })

  const findings: Finding[] = []
  const not_applicable: ScanReport['not_applicable'] = []
  for (const result of summary.results) {
    const item = items.get(result.item)!
    const by = summary.implied_by[result.item]
    const state = by ? undefined : findingState(result.state)
    if (!state) {
      not_applicable.push({ item: item.key, title: item.title, area: areaOf(item), reason: by ? `${by} is met, which covers it` : result.evidence })
      continue
    }
    findings.push({
      item: item.key,
      title: item.title,
      area: areaOf(item),
      severity: item.severity,
      state,
      evidence: result.evidence,
      ...(state === 'couldnt_measure' ? measureReason(result) : {}),
      basis: basisOf(item),
      checked_at: result.checked_at,
      ...(state === 'not_met' ? { fix_prompt: await prompt(item.key) } : {}),
    })
  }
  const areaRank = (area: Area) => AREAS.findIndex(a => a.id === area)
  findings.sort(
    (a, b) =>
      areaRank(a.area) - areaRank(b.area) ||
      FINDING_ORDER.indexOf(a.state) - FINDING_ORDER.indexOf(b.state) ||
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
      a.item.localeCompare(b.item),
  )
  not_applicable.sort((a, b) => areaRank(a.area) - areaRank(b.area) || a.item.localeCompare(b.item))

  const summaryCounts = emptyCounts()
  for (const finding of findings) count(summaryCounts, finding)
  // the areas this scan has items in, in their order
  const scanned = new Set([...findings.map(f => f.area), ...not_applicable.map(n => n.area)])
  const areas = AREAS.filter(area => scanned.has(area.id)).map(area => {
    const counts = emptyCounts()
    for (const finding of findings.filter(f => f.area === area.id)) count(counts, finding)
    return { ...area, ...counts }
  })

  return {
    contract: CONTRACT,
    url: summary.url,
    checked_at: summary.started_at,
    standard: { version: STANDARD, label: `checked against just-standards ${STANDARD} on ${summary.started_at.slice(0, 10)}` },
    jurisdiction: jurisdictionOf(summary.jurisdiction),
    summary: summaryCounts,
    areas,
    findings,
    not_applicable,
    states: STATES,
    site_timing: summary.site_timing,
  }
}
