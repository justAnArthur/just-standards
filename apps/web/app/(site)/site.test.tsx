// What the public pages may say: no competitor named until the owner verifies the claims, no figure about fewer than
// K_MIN scanned sites (so no site can be picked out), and a not-found page that leads home.
import { expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildSiteData } from '../../scripts/site-data.ts'
import { K_MIN, SiteData, siteData } from './_data/index.ts'
import NotFound from './not-found.tsx'
import Checker from './page.tsx'

const COMPETITORS = /Oh Dear|Little Warden|Insites|iubenda|Termly|Cookiebot|accessiBe|UserWay|Checkly|Calibre|Lighthouse CI|Vercel Agent|Deployment Checks/i

test('the checker names no competitor and has no comparison table', () => {
  const html = renderToStaticMarkup(<Checker />)
  expect(html).not.toMatch(COMPETITORS)
  expect(html).not.toContain('id="evidence"')
  expect(html).not.toContain('<table')
})

test('the checker never says compliant, certified or guaranteed', () => {
  expect(renderToStaticMarkup(<Checker />)).not.toMatch(/\b(compliant|certified|guaranteed)\b/i)
})

test('scans.json, as committed, has no per-site row and every figure rests on at least K_MIN sites', () => {
  const data = siteData()
  expect(data.globe.every(dot => dot.sites >= K_MIN)).toBe(true)
  expect(data.kinds.every(kind => kind.sites >= K_MIN)).toBe(true)
  // the strict schema has no place for a site: a name or host on any entry is refused
  expect(SiteData.safeParse({ ...data, globe: data.globe.map(dot => ({ ...dot, name: 'Example Ltd', host: 'example.com' })) }).success).toBe(false)
  expect(SiteData.safeParse({ ...data, sites: [{ kind: 'public', country: 'Switzerland' }] }).success).toBe(false)
})

test('a group of fewer than K_MIN sites fails the parse, wherever it is', () => {
  const data = siteData()
  const small = K_MIN - 1
  expect(K_MIN).toBe(3)
  const cases = [
    { ...data, scanned: small },
    { ...data, globe: [{ label: 'Switzerland', region: false, lat: 46.8, lon: 8.2, sites: small, median: 0.5, withMust: 1 }] },
    { ...data, kinds: [{ kind: 'public', title: 'Public bodies', sites: small, median: 0.5, withMust: 1 }] },
    { ...data, areas: { lawful: [{ item: 'lawful-eu/company', title: 'x', severity: 'must', met: 1, measured: small }] } },
    { ...data, cloud: { items: [{ title: 'x', area: 'safe', severity: 'must', met: 1, not_met: 1, manual: 0, couldnt_measure: 0 }], squares: [0, 0] } },
  ]
  for (const bad of cases) expect(SiteData.safeParse(bad).success).toBe(false)
})

/** A folder of real-scan-shaped results: three Swiss public bodies, one Slovak public body, one Austrian shop. */
function fixture() {
  const dir = join(mkdtempSync(join(tmpdir(), 'site-data-')), '2026-12-13')
  mkdirSync(join(dir, 'results'), { recursive: true })
  const site = (host: string, name: string, cc: string, country: string, kind: string) =>
    `  - { url: "https://www.${host}/", name: "${name}", country: ${cc}, country_name: ${country}, continent: Europe, kind: ${kind} }`
  const sites: [string, string, string, string, string][] = [
    ['bern-office.example', 'Bern Office', 'CH', 'Switzerland', 'public'],
    ['zurich-office.example', 'Zurich Office', 'CH', 'Switzerland', 'public'],
    ['geneva-office.example', 'Geneva Office', 'CH', 'Switzerland', 'public'],
    ['lonely-ministry.example', 'Lonely Ministry', 'SK', 'Slovakia', 'public'],
    ['only-shop.example', 'Only Shop GmbH', 'AT', 'Austria', 'shop'],
  ]
  writeFileSync(join(dir, 'sites.yml'), ['sites:', ...sites.map(s => site(...s))].join('\n'))
  const sample = readFileSync(Bun.resolveSync('just-standards/contract/sample-result.json', import.meta.dir), 'utf8')
  for (const [host] of sites) writeFileSync(join(dir, 'results', `${host}.json`), sample.replaceAll('justanarthur.github.io', host))
  return dir
}

test('site-data writes only groups of at least K_MIN: smaller ones are merged into their continent or left out', () => {
  const data = buildSiteData(fixture())
  const text = JSON.stringify(data)
  expect(text).not.toMatch(/Office|Ministry|Only Shop|\.example/)
  expect(data.scanned).toBe(5)
  // Switzerland has three: its own square; Slovakia and Austria have one each, two together: under K_MIN, left out
  expect(data.globe).toEqual([{ label: 'Switzerland', region: false, lat: 46.8, lon: 8.2, sites: 3, median: 0.49, withMust: 3 }])
  // four public bodies are a kind; the one shop is not shown
  expect(data.kinds).toEqual([{ kind: 'public', title: 'Public bodies', sites: 4, median: 0.49, withMust: 4 }])
  expect(data.cloud.squares.length % 2).toBe(0)
  expect(data.cloud.items.every(item => item.met + item.not_met + item.manual + item.couldnt_measure >= K_MIN)).toBe(true)
})

test('the not-found page leads home and to a scan, and links no legal page', () => {
  const html = renderToStaticMarkup(<NotFound />)
  expect(html).toContain('<h1')
  expect(html).toContain('href="/"')
  expect(html).toContain('href="/scan"')
  expect(html).not.toMatch(/imprint|privacy|terms|accessibility statement/i)
})
