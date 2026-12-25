// The scan result as the website reads it: the frozen v1 contract (engine/contract/sample-result.md). The engine's states
// stay pass, fail, manual, error and na (R15); this maps them to the words a report shows, and gives every finding
// not met the fix prompt `standards prompt` would.
import { BUNDLED_PACKS, type Business, CouldntMeasureReason, type LoadedItem, type LoadedPack, type Result } from '../workspace/index.ts'
import { EU_MEMBERS, type JurisdictionFound, needsOwner, type ScanSummary, urlItems } from '../checks/index.ts'
import { assemble, type Coverage, coveredBy, type Finding, type FindingState, type NotApplicable, type ScanReport } from '../report/index.ts'
import { fixPrompt } from './prompt.ts'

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
  const not_applicable: NotApplicable[] = []
  for (const result of summary.results) {
    const item = items.get(result.item)!
    const by = summary.implied_by[result.item]
    const state = by ? undefined : findingState(result.state)
    if (!state) {
      not_applicable.push({ item: item.key, title: item.title, area: areaOf(item), reason: by ? coveredBy(by) : result.evidence })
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
      ...(result.answer ? { answer: result.answer } : {}),
      ...(state === 'not_met' && result.pages ? { pages: result.pages, ...(result.pages_total ? { pages_total: result.pages_total } : {}) } : {}),
      ...(state === 'not_met' && result.links ? { links: result.links, links_total: result.links_total } : {}),
      basis: basisOf(item),
      checked_at: result.checked_at,
      ...(state === 'not_met' ? { fix_prompt: await prompt(item.key) } : {}),
    })
  }

  return assemble({
    url: summary.url,
    checked_at: summary.started_at,
    jurisdiction: jurisdictionOf(summary.jurisdiction),
    findings,
    not_applicable,
    site_timing: summary.site_timing,
    crawl: summary.crawl,
    journey: summary.journey,
    ...(summary.coverage ? { coverage: coverageOf() } : {}),
  })

  /** What the scan checked, at which version, and the rest of the standard it didn't. */
  function coverageOf(): Coverage {
    const owners = (item: LoadedItem) => (needsOwner(item) ? { needs_owner: true as const } : {})
    const checked = new Map(summary.results.map(result => [result.item, result]))
    return {
      items: Object.fromEntries(
        [...checked].map(([key, { checked_at, item_version }]) => [key, { checked_at, version: item_version, ...owners(items.get(key)!) }]),
      ),
      not_checked: urlItems(packs)
        .filter(item => !checked.has(item.key))
        .map(item => ({
          item: item.key,
          title: item.title,
          area: areaOf(item),
          severity: item.severity,
          version: item.version,
          ...(item.interval ? { interval: item.interval } : {}),
          ...owners(item),
        })),
    }
  }
}
