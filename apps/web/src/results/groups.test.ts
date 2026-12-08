import { describe, expect, test } from 'bun:test'
import type { Grid } from './grid.ts'
import { dashboardOf, joinedAsset, shownOf, splitAsset } from './dashboard.ts'
import { type GroupAsset, groupOf, groupsOf } from './groups.ts'

const repo = (name: string): GroupAsset => ({ slug: name, kind: 'repo', name })
const site = (host: string): GroupAsset => ({ slug: `${host.replaceAll('.', '-')}-site`, kind: 'website', name: host })

describe('a business is a group of rows', () => {
  test('its repo first, then its websites by name', () => {
    expect(groupOf({ slug: 'camasys', name: 'camasys' }, [site('www.camasys.com'), site('app.camasys.com'), repo('camasys')])).toEqual({
      business: 'camasys',
      name: 'camasys',
      assets: ['camasys', 'app-camasys-com-site', 'www-camasys-com-site'],
    })
  })

  test('a website alone is a group of one row', () => {
    expect(groupOf({ slug: 'old-uteg-sk', name: 'old.uteg.sk', account: 'utegsk' }, [site('old.uteg.sk')])).toEqual({
      business: 'old-uteg-sk',
      name: 'old.uteg.sk',
      account: 'utegsk',
      assets: ['old-uteg-sk-site'],
    })
  })

  test('businesses by name, then slug; rows named as the grid names them', () => {
    const groups = groupsOf([
      { business: { slug: 'uteg-www', name: 'uteg.sk' }, assets: [repo('uteg-www')], idOf: a => joinedAsset('uteg-www', a.slug) },
      { business: { slug: 'camasys', name: 'camasys' }, assets: [repo('camasys')], idOf: a => joinedAsset('camasys', a.slug) },
      { business: { slug: 'acme-camasys', name: 'camasys' }, assets: [repo('camasys')] },
    ])
    expect(groups.map(g => [g.business, g.assets])).toEqual([
      ['acme-camasys', ['camasys']],
      ['camasys', ['camasys/camasys']],
      ['uteg-www', ['uteg-www/uteg-www']],
    ])
  })
})

/** A business's grid with one repo row, a website row, and these cell states on the website. */
const gridOf = (slug: string, states: ('pass' | 'fail' | 'unchecked')[], run?: Grid['run']): Grid => ({
  business: {
    id: slug,
    name: slug,
    assets: [
      { id: slug, kind: 'repo', repo: `acme/${slug}` },
      { id: `${slug}-site`, kind: 'website', url: `https://${slug}.com` },
    ],
    packs: ['seo'],
    waivers: [],
  },
  packs: [{ id: 'seo', title: 'SEO', version: 1, entries: [] } as unknown as Grid['packs'][number]],
  cells: states.map((state, i) => ({ asset: `${slug}-site`, item: `seo/i${i}`, title: `i${i}`, state })),
  groups: [{ business: slug, name: slug, assets: [slug, `${slug}-site`] }],
  ...(run ? { run } : {}),
})

describe('the table of every business', () => {
  const dashboard = dashboardOf([
    { business: { slug: 'uteg-www', name: 'uteg.sk', account: 'utegsk' }, grid: gridOf('uteg-www', ['pass', 'pass']) },
    {
      business: { slug: 'camasys', name: 'camasys', account: 'utegsk' },
      grid: gridOf('camasys', ['pass', 'fail'], {
        id: 'r',
        state: 'running',
        error: null,
        createdAt: '2026-12-08T10:00:00.000Z',
        progress: { done: 1, total: 2 },
      }),
    },
    { business: { slug: 'just-agents', name: 'just-agents', account: 'justanarthur' }, grid: gridOf('just-agents', ['unchecked']) },
  ])

  test('joins the grids: a group per business by name, rows named <business>/<asset>, each pack once', () => {
    expect(dashboard.groups.map(g => [g.business, g.account, g.assets])).toEqual([
      ['camasys', 'utegsk', ['camasys/camasys', 'camasys/camasys-site']],
      ['just-agents', 'justanarthur', ['just-agents/just-agents', 'just-agents/just-agents-site']],
      ['uteg-www', 'utegsk', ['uteg-www/uteg-www', 'uteg-www/uteg-www-site']],
    ])
    expect(dashboard.business.assets.map(a => a.id)).toHaveLength(6)
    expect(dashboard.packs.map(p => p.id)).toEqual(['seo'])
    expect(dashboard.cells.find(c => c.state === 'fail')?.asset).toBe('camasys/camasys-site')
    expect(splitAsset('camasys/camasys-site')).toEqual({ business: 'camasys', asset: 'camasys-site' })
    expect(splitAsset('camasys')).toBeUndefined()
  })

  test('a header row per business: its score, failing cells and last run', () => {
    expect(dashboard.businesses.map(b => [b.slug, b.coverage, b.failing, b.run?.state])).toEqual([
      ['camasys', 0.5, 1, 'running'],
      ['just-agents', 0, 0, undefined],
      ['uteg-www', 1, 0, undefined],
    ])
  })

  test('filters: one account, failing only', () => {
    expect(shownOf(dashboard, { account: 'utegsk' }).groups.map(g => g.business)).toEqual(['camasys', 'uteg-www'])
    const failing = shownOf(dashboard, { failing: true })
    expect(failing.businesses.map(b => b.slug)).toEqual(['camasys'])
    expect(failing.business.assets.map(a => a.id)).toEqual(['camasys/camasys', 'camasys/camasys-site'])
    expect(failing.cells.every(c => c.asset.startsWith('camasys/'))).toBe(true)
    expect(shownOf(dashboard, { account: 'justanarthur', failing: true }).groups).toEqual([])
  })
})
