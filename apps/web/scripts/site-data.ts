// `bun scripts/site-data.ts [<dir>] [--partial]`: writes app/(site)/_data/scans.json, the real scans the public pages
// show (the globe, the leaderboard, the hero's squares, the area check lists), from a folder of real scans:
// `<dir>/sites.yml` and `<dir>/results/<host>.json` (the v1 result contract) or `<host>.error.json` (a failed scan).
// <dir> defaults to the repo's data/scans/2026-12-13. Every site in sites.yml must have a result or an error record;
// --partial allows sites still pending (while a scan runs) and counts only what has landed. Nothing is made up: a site
// that failed or is pending is left out, and the counts say how many were scanned.
//
// No organisation is named: until the owner decides otherwise, a scanned site is shown only by its kind and country.
// Names, URLs and hosts are read to match results to sites and never written, so they never reach a page or a bundle.
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { Kind, KIND_TITLE, type SiteData, SiteData as SiteDataSchema } from '../app/(site)/_data/index.ts'
import { ScanResult } from '../src/scans/index.ts'

const Site = z.object({
  url: z.url(),
  name: z.string(),
  country: z.string().length(2),
  country_name: z.string(),
  kind: Kind,
})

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
const SEVERITY_RANK = { must: 0, should: 1, nice: 2 } as const
/** The hero's squares: more than the widest screen's field holds. */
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
  // a stable order that the output doesn't reveal (the name is only a tie-break, never written)
  const order = <T extends { site: z.infer<typeof Site> }>(a: T, b: T) =>
    a.site.country.localeCompare(b.site.country) || a.site.kind.localeCompare(b.site.kind) || a.site.name.localeCompare(b.site.name)
  // what a page may say about a site: its kind and the country it is seated in
  const org = (site: z.infer<typeof Site>) => ({ kind: site.kind, country: site.country_name, cc: site.country })

  // the globe: one square per scanned site, in its country; sites of one country sit on a small spiral round its centre
  const perCountry = new Map<string, number>()
  const globe = [...scanned].sort(order).map(({ site, result }) => {
    const k = perCountry.get(site.country) ?? 0
    perCountry.set(site.country, k + 1)
    const [lat, lon] = CENTRE[site.country]!
    const angle = k * 2.4
    const radius = k ? 1.2 + 0.5 * Math.sqrt(k) : 0
    return {
      ...org(site),
      lat: Math.round((lat + radius * Math.sin(angle)) * 100) / 100,
      lon: Math.round((lon + (radius * Math.cos(angle)) / Math.max(0.3, Math.cos((lat * Math.PI) / 180))) * 100) / 100,
      met: result.summary.met,
      of: result.summary.of,
      must: mustNotMet(result),
    }
  })

  // the leaderboard: per kind of site, the three that meet the largest share of what was measured
  const share = (result: ScanResult) => (result.summary.of ? result.summary.met / result.summary.of : 0)
  const boards = Kind.options.map(kind => {
    const ofKind = scanned.filter(s => s.site.kind === kind)
    const top = [...ofKind].sort((a, b) => share(b.result) - share(a.result) || mustNotMet(a.result) - mustNotMet(b.result) || order(a, b)).slice(0, 3)
    return {
      kind,
      title: KIND_TITLE[kind],
      scanned: ofKind.length,
      rows: top.map(({ site, result }) => ({
        country: site.country_name,
        cc: site.country,
        met: result.summary.met,
        of: result.summary.of,
        must: mustNotMet(result),
      })),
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

  // the hero's squares: findings of the scanned sites in the six areas, as [item, state, site] indexes, interleaved site
  // by site so neighbouring squares come from different sites; the first CLOUD_MAX
  const cloudItems = [...items].filter(([, item]) => (AREAS as readonly string[]).includes(item.area))
  const itemIndex = new Map(cloudItems.map(([key], i) => [key, i]))
  const ordered = [...scanned].sort(order)
  const queues = ordered.map(({ result }) => result.findings.filter(f => itemIndex.has(f.item)))
  const cloud: number[] = []
  for (let round = 0; cloud.length < CLOUD_MAX * 3 && queues.some(queue => round < queue.length); round++)
    queues.forEach((queue, site) => {
      const f = queue[round]
      if (f && cloud.length < CLOUD_MAX * 3) cloud.push(itemIndex.get(f.item)!, STATES.indexOf(f.state), site)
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
    boards,
    areas,
    cloud: {
      items: cloudItems.map(([, { title, area, severity }]) => ({ title, area, severity })),
      sites: ordered.map(({ site }) => ({ kind: site.kind, country: site.country_name })),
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
