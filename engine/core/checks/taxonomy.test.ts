// Items that moved keep their old keys working; an item for a feature the site lacks is not applicable, not a pass.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadWorkspace, resolveKey } from '../workspace/index.ts'
import { adoptionWarnings, taxonomyProblems } from '../catalog/index.ts'
import { cellsOf, checkCell, statusOf } from './index.ts'

const html = (head: string, body = '') =>
  new Response(`<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`, { headers: { 'content-type': 'text/html' } })
const server = Bun.serve({
  port: 0,
  fetch: request => (new URL(request.url).pathname === '/' ? html('<title>One language</title>') : new Response('no', { status: 404 })),
})
let dir = ''
const item = (id: string, extra = '') =>
  `id: ${id}\nversion: 1\ntitle: ${id}\nwhy: x\napplies_to: [website]\ntags: [seo]\n${extra}check: { kind: http, requests: [{ path: /, expect: [{ status: 200 }] }] }\n`
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-taxonomy-'))
  const w = (path: string, body: string) => Bun.write(join(dir, path), body)
  await w('packs/seo/pack.yml', 'id: seo\nversion: 2\ntitle: SEO\nkind: outcome\nitems: [titles, { id: robots, since: 2 }]\n')
  await w('packs/seo/items/titles/item.yml', item('titles', 'group: page\nrequires: [web/robots-sitemap]\n'))
  await w('packs/seo/items/robots/item.yml', item('robots', 'group: crawl\naliases: [web/robots-sitemap]\n'))
  await w('packs/i18n/pack.yml', 'id: i18n\nversion: 1\ntitle: Languages\nkind: vertical\nitems: [hreflang]\n')
  await w('packs/i18n/items/hreflang/item.yml', item('hreflang', 'applies_when: { feature: multilingual }\naliases: [seo/hreflang]\nimplies: [seo/titles]\n'))
  const url = `http://localhost:${server.port}`
  await w(
    'businesses/acme.yml',
    `id: acme\nname: Acme\nassets: [{ id: site, kind: website, url: "${url}" }]\npacks: [web, seo]\nwaivers: [{ item: web/robots-sitemap, reason: a static host }]\n`,
  )
  await w(
    '.state/results/acme.json',
    JSON.stringify({
      'site:seo/hreflang': {
        business: 'acme',
        asset: 'site',
        item: 'seo/hreflang',
        item_version: 1,
        state: 'pass',
        evidence: 'old',
        checked_at: new Date().toISOString(),
        ms: 1,
      },
    }),
  )
})
afterAll(async () => {
  server.stop(true)
  await rm(dir, { recursive: true, force: true })
})

test('old keys: a gone pack is still adopted through its moved items, waivers, requires and saved results follow the alias', async () => {
  const ws = await loadWorkspace(dir, join(dir, 'none'))
  expect(resolveKey(ws, 'web/robots-sitemap')).toBe('seo/robots')
  expect(cellsOf(ws.businesses[0]!, ws).map(cell => cell.item.key)).toEqual(['seo/robots', 'seo/titles', 'i18n/hreflang'])
  expect(ws.packs.get('seo')!.entries.find(entry => entry.id === 'titles')!.requires).toEqual(['seo/robots'])
  const status = Object.fromEntries((await statusOf(ws, ws.businesses[0]!)).map(cell => [cell.item, cell.state]))
  // a pass saved under the old key at the same check version is a pass of the item (O3), and implies what it implies
  expect(status).toEqual({ 'seo/robots': 'waived', 'seo/titles': 'na', 'i18n/hreflang': 'pass' })
  expect(adoptionWarnings(ws)).toEqual(['acme adopts packs whose items moved: adopt i18n; drop web (old keys keep working meanwhile)'])
})

test('a feature the site lacks makes the cell not applicable; a passing item that implies another makes that one not applicable', async () => {
  const ws = await loadWorkspace(dir, join(dir, 'none'))
  const business = { ...ws.businesses[0]!, packs: ['i18n', 'seo'] }
  const hreflang = cellsOf(business, ws).find(cell => cell.item.key === 'i18n/hreflang')!
  expect(await checkCell(business, hreflang)).toMatchObject({ state: 'na', evidence: expect.stringContaining('not multilingual: one language (en)') })
  // the result saved under seo/hreflang is read as i18n/hreflang's; a fresh pass of it implies seo/titles
  const file = join(dir, '.state/results/acme.json')
  const saved = await Bun.file(file).json()
  await Bun.write(file, JSON.stringify({ ...saved, 'site:i18n/hreflang': { ...saved['site:seo/hreflang'], item: 'i18n/hreflang', evidence: 'new' } }))
  const status = Object.fromEntries((await statusOf(ws, business)).map(cell => [cell.item, cell]))
  expect(status['i18n/hreflang']!.result?.evidence).toBe('new')
  expect(status['seo/titles']).toMatchObject({ state: 'na', implied_by: 'i18n/hreflang' })
})

test('validate: a presence item is not must, a scope matches the check, requires has no cycle and stays on one side', async () => {
  const ws = await loadWorkspace(dir, join(dir, 'none'))
  const [titles, robots] = ws.packs.get('seo')!.entries as [never, never]
  Object.assign(titles, { strength: 'presence', severity: 'must', scope: 'crawl' })
  Object.assign(robots, { requires: ['seo/titles'] })
  ws.packs.set('code', {
    ...ws.packs.get('i18n')!,
    id: 'code',
    kind: 'implementation',
    entries: [{ ...ws.packs.get('i18n')!.entries[0]!, key: 'code/x', requires: ['seo/titles'] }],
  })
  expect(taxonomyProblems(ws)).toEqual([
    "seo/titles: a presence item can't be must",
    'seo/titles: scope is crawl, but its check reads home',
    'code/x: requires seo/titles, across an implementation and an outcome pack (use implies)',
    'requires has a cycle: seo/titles → seo/robots → seo/titles',
  ])
})

test('features: a root that redirects to /sk with a switcher to /en is multilingual; a cookie set on the redirect counts', async () => {
  const { featureOf } = await import('./features.ts')
  const local = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/') return new Response(null, { status: 307, headers: { location: '/sk', 'set-cookie': 'NEXT_LOCALE=sk; Path=/' } })
      return new Response(
        '<html lang="sk"><body><a href="/sk">SK</a> <a href="/en">EN</a><script>(function(){var s=document.createElement("script");s.src="https://cdn.segment.com/analytics.js/v1/x/analytics.min.js"})()</script></body></html>',
        {
          headers: { 'content-type': 'text/html' },
        },
      )
    },
  })
  const asset = { id: 'site', kind: 'website' as const, url: `http://localhost:${local.port}` }
  expect(await featureOf('multilingual', asset)).toMatchObject({ present: true })
  expect(await featureOf('cookies', asset)).toMatchObject({ present: true, evidence: 'sets NEXT_LOCALE' })
  expect(await featureOf('trackers', asset)).toMatchObject({ present: true, evidence: 'loads Segment' })
  local.stop(true)
})

test('features: a challenge answered with 200 is no home page to detect anything on', async () => {
  const { featureOf } = await import('./features.ts')
  const local = Bun.serve({
    port: 0,
    fetch: () => new Response('<html><body><input type="password"></body></html>', { headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } }),
  })
  expect(await featureOf('login', { id: 'site', kind: 'website', url: `http://localhost:${local.port}` })).toBeUndefined()
  local.stop(true)
})
