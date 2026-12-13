// `bun scripts/site-data.ts [<dir>] [--partial]`: writes app/(site)/_data/scans.json, the real scans the public pages
// show (the globe, the leaderboard, the hero's squares, the area check lists), from a folder of real scans:
// `<dir>/sites.yml` and `<dir>/results/<host>.json` (the v1 result contract) or `<host>.error.json` (a failed scan).
// <dir> defaults to the repo's data/scans/2026-12-13. Every site in sites.yml must have a result or an error record;
// --partial allows sites still pending (while a scan runs) and counts only what has landed. Nothing is made up: a site
// that failed or is pending is left out, and the counts say how many were scanned.
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { type SiteData, SiteData as SiteDataSchema } from '../app/(site)/_data/schema.ts'
import { ScanResult } from '../src/scans/index.ts'

const args = process.argv.slice(2)
const partial = args.includes('--partial')
const dir = resolve(args.find(arg => !arg.startsWith('--')) ?? join(import.meta.dir, '..', '..', '..', 'data', 'scans', '2026-12-13'))
const out = join(import.meta.dir, '..', 'app', '(site)', '_data', 'scans.json')

const Site = z.object({
  url: z.url(),
  name: z.string(),
  country: z.string().length(2),
  country_name: z.string(),
  kind: z.enum(['shop', 'studio', 'product', 'public', 'ngo', 'media']),
})
const { sites } = z.object({ sites: z.array(Site) }).parse(parse(readFileSync(join(dir, 'sites.yml'), 'utf8')))
const date = basename(dir)
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${dir}: the folder is named by the scans' date (yyyy-mm-dd)`)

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
const STATES = ['met', 'not_met', 'manual', 'couldnt_measure'] as const
const KIND_TITLE: Record<z.infer<typeof Site>['kind'], string> = {
  studio: 'Studios',
  shop: 'Online shops',
  product: 'Products and SaaS',
  public: 'Public bodies',
  ngo: 'Non-profits',
  media: 'Publishers',
}
const SEVERITY_RANK = { must: 0, should: 1, nice: 2 } as const

const files = new Set(readdirSync(join(dir, 'results')))
const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')
const scanned: { site: z.infer<typeof Site>; host: string; result: ScanResult }[] = []
let failed = 0
let pending = 0
for (const site of sites) {
  const host = hostOf(site.url)
  if (files.has(`${host}.json`)) scanned.push({ site, host, result: ScanResult.parse(JSON.parse(readFileSync(join(dir, 'results', `${host}.json`), 'utf8'))) })
  else if (files.has(`${host}.error.json`)) failed++
  else if (partial) pending++
  else throw new Error(`${site.url} has no result and no error record in ${dir}/results (pass --partial while the scan runs)`)
}
if (!scanned.length) throw new Error(`${dir}: no scan results`)
for (const { site } of scanned) if (!CENTRE[site.country]) throw new Error(`${site.country}: no centre for this country in CENTRE`)

const mustNotMet = (result: ScanResult) => result.findings.filter(f => f.severity === 'must' && f.state === 'not_met').length
const byName = <T extends { site: { name: string } }>(a: T, b: T) => a.site.name.localeCompare(b.site.name)

// the globe: one square per scanned site, in its country; sites of one country sit on a small spiral round its centre
const perCountry = new Map<string, number>()
const globe = [...scanned].sort(byName).map(({ site, host, result }) => {
  const k = perCountry.get(site.country) ?? 0
  perCountry.set(site.country, k + 1)
  const [lat, lon] = CENTRE[site.country]!
  const angle = k * 2.4
  const radius = k ? 1.2 + 0.5 * Math.sqrt(k) : 0
  return {
    name: site.name,
    host,
    country: site.country_name,
    lat: Math.round((lat + radius * Math.sin(angle)) * 100) / 100,
    lon: Math.round((lon + (radius * Math.cos(angle)) / Math.max(0.3, Math.cos((lat * Math.PI) / 180))) * 100) / 100,
    met: result.summary.met,
    of: result.summary.of,
    must: mustNotMet(result),
  }
})

// the leaderboard: per kind of site, the three that meet the largest share of what was measured
const share = (result: ScanResult) => (result.summary.of ? result.summary.met / result.summary.of : 0)
const boards = (Object.keys(KIND_TITLE) as (keyof typeof KIND_TITLE)[]).map(kind => {
  const ofKind = scanned.filter(s => s.site.kind === kind)
  const top = [...ofKind].sort((a, b) => share(b.result) - share(a.result) || mustNotMet(a.result) - mustNotMet(b.result) || byName(a, b)).slice(0, 3)
  return {
    kind,
    title: KIND_TITLE[kind],
    scanned: ofKind.length,
    rows: top.map(({ site, host, result }) => ({ name: site.name, host, met: result.summary.met, of: result.summary.of, must: mustNotMet(result) })),
  }
})

// the items every finding names: title, area and severity, as the results give them
const items = new Map<string, { title: string; area: string; severity: 'must' | 'should' | 'nice'; met: number; notMet: number }>()
for (const { result } of scanned)
  for (const f of result.findings) {
    const item = items.get(f.item) ?? { title: f.title, area: f.area, severity: f.severity, met: 0, notMet: 0 }
    if (f.state === 'met') item.met++
    if (f.state === 'not_met') item.notMet++
    items.set(f.item, item)
  }

// each area's check list: four items most sites could be measured on, must-haves first
const areas = Object.fromEntries(
  AREAS.map(area => [
    area,
    [...items]
      .filter(([, item]) => item.area === area && item.met + item.notMet > 0)
      .sort(([ka, a], [kb, b]) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.met + b.notMet - (a.met + a.notMet) || ka.localeCompare(kb))
      .slice(0, 4)
      .map(([item, { title, severity, met, notMet }]) => ({ item, title, severity, met, measured: met + notMet })),
  ]),
)

// the hero's squares: findings of the scanned sites in the six areas, as [item, state, site] indexes, interleaved site by
// site so neighbouring squares come from different sites; the first CLOUD_MAX, more than the widest screen's field holds
const CLOUD_MAX = 1600
const cloudItems = [...items].filter(([, item]) => (AREAS as readonly string[]).includes(item.area))
const itemIndex = new Map(cloudItems.map(([key], i) => [key, i]))
const ordered = [...scanned].sort(byName)
const queues = ordered.map(({ result }) => result.findings.filter(f => itemIndex.has(f.item)))
const cloud: number[] = []
for (let round = 0; cloud.length < CLOUD_MAX * 3 && queues.some(queue => round < queue.length); round++)
  queues.forEach((queue, site) => {
    const f = queue[round]
    if (f && cloud.length < CLOUD_MAX * 3) cloud.push(itemIndex.get(f.item)!, STATES.indexOf(f.state), site)
  })

const data: SiteData = {
  date,
  standard: scanned[0]!.result.standard.version,
  listed: sites.length,
  scanned: scanned.length,
  failed,
  pending,
  countries: new Set(scanned.map(s => s.site.country)).size,
  globe,
  boards,
  areas,
  cloud: {
    items: cloudItems.map(([, { title, area, severity }]) => ({ title, area, severity })),
    sites: ordered.map(s => s.host),
    squares: cloud,
  },
}
await Bun.write(out, `${JSON.stringify(SiteDataSchema.parse(data))}\n`)
console.log(`${out}: ${scanned.length} scanned, ${failed} failed, ${pending} pending, of ${sites.length} listed`)
