// What the public pages may say: no competitor named until the owner verifies the claims, no scanned organisation
// named until the owner decides, and a not-found page that leads home.
import { expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildSiteData } from '../../scripts/site-data.ts'
import { SiteData, siteData } from './_data/index.ts'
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

test('scans.json, as committed, holds no organisation: its schema has no place for a name, URL or host', () => {
  const data = siteData()
  const withName = { ...data, globe: data.globe.map(site => ({ ...site, name: 'Example Ltd', host: 'example.com' })) }
  expect(SiteData.safeParse(withName).success).toBe(false)
  const rowWithName = { ...data, boards: data.boards.map(board => ({ ...board, rows: board.rows.map(row => ({ ...row, name: 'Example Ltd' })) })) }
  expect(SiteData.safeParse(rowWithName).success).toBe(false)
})

test('site-data writes sites by kind and country only: names, URLs and hosts never reach the output', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'site-data-')), '2026-12-13')
  mkdirSync(join(dir, 'results'), { recursive: true })
  writeFileSync(
    join(dir, 'sites.yml'),
    [
      'sites:',
      '  - { url: "https://www.secret-org.example/", name: "Secret Org Ltd", country: CH, country_name: Switzerland, kind: public }',
      '  - { url: "https://failed.example/", name: "Failed Co", country: SK, country_name: Slovakia, kind: shop }',
    ].join('\n'),
  )
  const sample = readFileSync(join(import.meta.dir, '../../../site/sample-result.json'), 'utf8')
  writeFileSync(join(dir, 'results', 'secret-org.example.json'), sample.replaceAll('justanarthur.github.io', 'secret-org.example'))
  writeFileSync(join(dir, 'results', 'failed.example.error.json'), '{}')
  const data = buildSiteData(dir)
  const text = JSON.stringify(data)
  expect(text).not.toMatch(/Secret Org|secret-org|Failed Co|failed\.example/)
  expect(data).toMatchObject({ scanned: 1, failed: 1, pending: 0 })
  expect(data.globe[0]).toMatchObject({ kind: 'public', country: 'Switzerland', cc: 'CH' })
  expect(data.boards.find(board => board.kind === 'public')!.rows[0]).toMatchObject({ country: 'Switzerland', cc: 'CH' })
  expect(data.cloud.sites).toEqual([{ kind: 'public', country: 'Switzerland' }])
})

test('the not-found page leads home and to a scan, and links no legal page', () => {
  const html = renderToStaticMarkup(<NotFound />)
  expect(html).toContain('<h1')
  expect(html).toContain('href="/"')
  expect(html).toContain('href="/scan"')
  expect(html).not.toMatch(/imprint|privacy|terms|accessibility statement/i)
})
