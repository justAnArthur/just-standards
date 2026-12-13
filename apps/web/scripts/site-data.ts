// `bun scripts/site-data.ts [<dir>] [--partial]`: writes app/(site)/_data/scans.json, the real scans the public pages
// show (the globe, the leaderboard, the hero's squares, the area check lists), from a folder of real scans:
// `<dir>/sites.yml` and `<dir>/results/<host>.json` (the v1 result contract) or `<host>.error.json` (a failed scan).
// <dir> defaults to the repo's data/scans/2026-12-13. Every site in sites.yml must have a result or an error record;
// --partial allows sites still pending (while a scan runs) and counts only what has landed. Nothing is made up: a site
// that failed or is pending is left out, and the counts say how many were scanned.
//
// No site can be picked out: the output has no per-site row. Every figure is an aggregate over at least K_MIN scanned
// sites (a kind, a country, or a continent for the countries with fewer), and a smaller group is merged into a wider
// one or left out. Names, URLs and hosts are read to match results to sites and never written.
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { K_MIN, Kind, KIND_TITLE, type SiteData, SiteData as SiteDataSchema } from '../app/(site)/_data/index.ts'
import { ScanResult } from '../src/scans/index.ts'

const Site = z.object({
  url: z.url(),
  name: z.string(),
  country: z.string().length(2),
  country_name: z.string(),
  continent: z.enum(['Africa', 'Asia', 'Europe', 'North America', 'Oceania', 'South America']),
  kind: Kind,
})

/** Where a continent's dot goes: the countries of it with too few sites to be shown alone are shown there, together. */
const CONTINENT_CENTRE: Record<z.infer<typeof Site>['continent'], [number, number]> = {
  Africa: [2, 20],
  Asia: [34, 100],
  Europe: [58, 22],
  'North America': [45, -100],
  Oceania: [-25, 140],
  'South America': [-15, -60],
}

/**
 * Where a country's square goes on the globe: its approximate geographic centre (latitude, longitude). A site is
 * placed in the country where its organisation is seated (sites.yml), never by its domain.
 */
const CENTRE: Record<string, [number, number]> = {
  AR: [-34, -64],
  AT: [47.5, 14.5],
  AU: [-25, 134],
  BD: [24, 90],
  BE: [50.6, 4.6],
  BR: [-10, -52],
  CA: [56, -106],
  CH: [46.8, 8.2],
  CL: [-33, -71],
  CO: [4, -73],
  CZ: [49.8, 15.5],
  DE: [51.2, 10.4],
  DK: [56, 10],
  EE: [58.7, 25.5],
  ES: [40.4, -3.7],
  ET: [9, 39.5],
  FI: [64, 26],
  FR: [46.6, 2.4],
  GB: [53, -1.5],
  GH: [7.9, -1],
  GR: [39.1, 22],
  HR: [45.1, 15.6],
  HU: [47.2, 19.4],
  ID: [-2, 118],
  IL: [31.4, 35],
  IN: [22, 79],
  IT: [42.8, 12.6],
  JP: [36.5, 138],
  KE: [0.2, 37.9],
  KR: [36.4, 127.9],
  LT: [55.2, 23.9],
  MX: [23.6, -102.5],
  NG: [9.1, 8.7],
  NL: [52.2, 5.5],
  NZ: [-41.5, 172.5],
  PE: [-9.2, -75],
  PH: [12.9, 122],
  PK: [30, 70],
  PL: [52, 19.4],
  PT: [39.6, -8],
  RW: [-2, 29.9],
  SE: [62, 15],
  SG: [1.35, 103.8],
  SK: [48.7, 19.7],
  US: [39.8, -98.6],
  UY: [-32.8, -56],
  VN: [16, 107.8],
  ZA: [-29, 24.7],
}

const AREAS = ['lawful', 'found', 'fast', 'safe', 'usable', 'trustworthy'] as const
const SEVERITY_RANK = { must: 0, should: 1, nice: 2 } as const
/** The hero's squares: more than the widest screen's field holds. States: 0 met, 1 not met, 2 manual, 3 couldn't measure. */
const CLOUD_MAX = 1600

/** The site data of a folder of real scans; throws when a listed site has no record (unless partial). */
export function buildSiteData(dir: string, { partial = false } = {}): SiteData {
  const { sites } = z.object({ sites: z.array(Site) }).parse(parse(readFileSync(join(dir, 'sites.yml'), 'utf8')))
  const date = basename(dir)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${dir}: the folder is named by the scans' date (yyyy-mm-dd)`)

  const files = new Set(readdirSync(join(dir, 'results')))
  const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')
  const scanned: { site: z.infer<typeof Site>; result: ScanResult }[] = []
  let failed = 0
  let pending = 0
  for (const site of sites) {
    const host = hostOf(site.url)
    if (files.has(`${host}.json`)) scanned.push({ site, result: ScanResult.parse(JSON.parse(readFileSync(join(dir, 'results', `${host}.json`), 'utf8'))) })
    else if (files.has(`${host}.error.json`)) failed++
    else if (partial) pending++
    else throw new Error(`${site.url} has no result and no error record in ${dir}/results (pass --partial while the scan runs)`)
  }
  if (!scanned.length) throw new Error(`${dir}: no scan results`)
  for (const { site } of scanned) if (!CENTRE[site.country]) throw new Error(`${site.country}: no centre for this country in CENTRE`)

  const mustNotMet = (result: ScanResult) => result.findings.filter(f => f.severity === 'must' && f.state === 'not_met').length
  const shareOf = (result: ScanResult) => (result.summary.of ? result.summary.met / result.summary.of : 0)
  const median = (values: number[]) => {
    const sorted = [...values].sort((x, y) => x - y)
    const mid = sorted.length >> 1
    return Math.round((sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2) * 100) / 100
  }
  // what a group of sites may show: how many, the median share met, how many miss a must-have
  const figures = (group: typeof scanned) => ({
    sites: group.length,
    median: median(group.map(s => shareOf(s.result))),
    withMust: group.filter(s => mustNotMet(s.result) > 0).length,
  })
  const groupBy = <K extends string>(list: typeof scanned, key: (s: (typeof scanned)[number]) => K) => {
    const groups = new Map<K, typeof scanned>()
    for (const s of list) groups.set(key(s), [...(groups.get(key(s)) ?? []), s])
    return [...groups].sort(([a], [b]) => a.localeCompare(b))
  }

  // the globe: a dot per country with at least K_MIN sites; the other sites together per continent, when that makes
  // K_MIN; a continent's remainder still under K_MIN is left out (counted only in `scanned`)
  const byCountry = groupBy(scanned, s => s.site.country)
  const countries = byCountry.filter(([, group]) => group.length >= K_MIN)
  const rest = byCountry.filter(([, group]) => group.length < K_MIN).flatMap(([, group]) => group)
  const regions = groupBy(rest, s => s.site.continent).filter(([, group]) => group.length >= K_MIN)
  const globe = [
    ...countries.map(([cc, group]) => {
      const [lat, lon] = CENTRE[cc]!
      return { label: group[0]!.site.country_name, region: false, lat, lon, ...figures(group) }
    }),
    ...regions.map(([continent, group]) => {
      const [lat, lon] = CONTINENT_CENTRE[continent]
      return { label: `Elsewhere in ${continent}`, region: true, lat, lon, ...figures(group) }
    }),
  ]

  // per kind of site with at least K_MIN scanned: its figures
  const kinds = Kind.options.flatMap(kind => {
    const group = scanned.filter(s => s.site.kind === kind)
    return group.length >= K_MIN ? [{ kind, title: KIND_TITLE[kind], ...figures(group) }] : []
  })

  // the items every finding names: title, area and severity, as the results give them
  const items = new Map<
    string,
    { title: string; area: string; severity: 'must' | 'should' | 'nice'; met: number; notMet: number; manual: number; cant: number }
  >()
  for (const { result } of scanned)
    for (const f of result.findings) {
      const item = items.get(f.item) ?? { title: f.title, area: f.area, severity: f.severity, met: 0, notMet: 0, manual: 0, cant: 0 }
      if (f.state === 'met') item.met++
      if (f.state === 'not_met') item.notMet++
      if (f.state === 'manual') item.manual++
      if (f.state === 'couldnt_measure') item.cant++
      items.set(f.item, item)
    }

  // each area's check list: four items most sites could be measured on, must-haves first
  const areas = Object.fromEntries(
    AREAS.map(area => [
      area,
      [...items]
        .filter(([, item]) => item.area === area && item.met + item.notMet >= K_MIN)
        .sort(([ka, a], [kb, b]) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.met + b.notMet - (a.met + a.notMet) || ka.localeCompare(kb))
        .slice(0, 4)
        .map(([item, { title, severity, met, notMet }]) => ({ item, title, severity, met, measured: met + notMet })),
    ]),
  )

  // the hero's squares: each check's findings across the scanned sites, by state, as [check, state] pairs, the checks
  // taking turns so neighbouring squares are different checks; no square carries its site. The first CLOUD_MAX.
  const tally = (item: { met: number; notMet: number; manual: number; cant: number }) => item.met + item.notMet + item.manual + item.cant
  const cloudItems = [...items].filter(([, item]) => (AREAS as readonly string[]).includes(item.area) && tally(item) >= K_MIN)
  const queues = cloudItems.map(([, item]) => [
    ...Array<number>(item.notMet).fill(1),
    ...Array<number>(item.met).fill(0),
    ...Array<number>(item.manual).fill(2),
    ...Array<number>(item.cant).fill(3),
  ])
  // states interleaved within a check, so a check's squares aren't all one colour in a row
  const spread = queues.map(queue =>
    queue
      .map((state, i) => ({ state, at: (i * 0.618034) % 1 }))
      .sort((x, y) => x.at - y.at)
      .map(x => x.state),
  )
  const cloud: number[] = []
  for (let round = 0; cloud.length < CLOUD_MAX * 2 && spread.some(queue => round < queue.length); round++)
    spread.forEach((queue, item) => {
      const state = queue[round]
      if (state !== undefined && cloud.length < CLOUD_MAX * 2) cloud.push(item, state)
    })

  return SiteDataSchema.parse({
    date,
    standard: scanned[0]!.result.standard.version,
    listed: sites.length,
    scanned: scanned.length,
    failed,
    pending,
    countries: new Set(scanned.map(s => s.site.country)).size,
    globe,
    kinds,
    areas,
    cloud: {
      items: cloudItems.map(([, item]) => ({
        title: item.title,
        area: item.area,
        severity: item.severity,
        met: item.met,
        not_met: item.notMet,
        manual: item.manual,
        couldnt_measure: item.cant,
      })),
      squares: cloud,
    },
  })
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const dir = resolve(args.find(arg => !arg.startsWith('--')) ?? join(import.meta.dir, '..', '..', '..', 'data', 'scans', '2026-12-13'))
  const out = join(import.meta.dir, '..', 'app', '(site)', '_data', 'scans.json')
  const data = buildSiteData(dir, { partial: args.includes('--partial') })
  await Bun.write(out, `${JSON.stringify(data)}\n`)
  console.log(`${out}: ${data.scanned} scanned, ${data.failed} failed, ${data.pending} pending, of ${data.listed} listed`)
}
