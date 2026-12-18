import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Item, loadWorkspace, type LoadedItem, type Workspace } from '../workspace/index.ts'
import { runCheck } from './kinds/index.ts'

// A workspace pack whose items take settings: `market` declares them, `plain` doesn't. The check says what it was given.
const PACK = `id: house
version: 1
title: House
items: [market, plain]
`
const item = (id: string, settings = '') => `id: ${id}
version: 1
title: ${id}
why: a test item
applies_to: [website]
tags: [content]
${settings}check:
  kind: script
`
const MARKET = `settings:
  type: object
  properties:
    country: { type: string, pattern: "^[a-z]{2}$", description: the country the page sells to }
    languages: { type: array, items: { type: string }, default: [] }
`
const CHECK = `export default async (ctx) => ({ state: 'pass', evidence: JSON.stringify(ctx.settings ?? null) })\n`

let dir = ''
const business = (assets: string) => `id: acme
name: Acme
assets:
${assets}
packs: [house]
`
const site = (settings = '') => `  - id: site
    kind: website
    url: https://acme.test
${settings}`

async function workspace(assets: string) {
  await Bun.write(join(dir, 'businesses/acme.yml'), business(assets))
  return loadWorkspace(dir)
}
const itemOf = (ws: Workspace, key: string) => [...ws.packs.values()].flatMap(pack => pack.entries).find(entry => entry.key === key) as LoadedItem
const run = (ws: Workspace, key: string) => {
  const acme = ws.businesses[0]!
  return runCheck({ business: acme, asset: acme.assets[0]!, item: itemOf(ws, key) })
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-settings-'))
  await Bun.write(join(dir, 'packs/house/pack.yml'), PACK)
  await Bun.write(join(dir, 'packs/house/items/market/item.yml'), item('market', MARKET))
  await Bun.write(join(dir, 'packs/house/items/market/check.ts'), CHECK)
  await Bun.write(join(dir, 'packs/house/items/plain/item.yml'), item('plain'))
  await Bun.write(join(dir, 'packs/house/items/plain/check.ts'), CHECK)
})
afterAll(() => rm(dir, { recursive: true }))

describe('an asset sets an item’s settings', () => {
  test('the check gets them as its schema reads them, defaults filled in', async () => {
    const ws = await workspace(site(`    settings:\n      house/market: { country: cz }\n`))
    expect(await run(ws, 'house/market')).toEqual({ state: 'pass', evidence: '{"country":"cz","languages":[]}' })
  })

  test('an asset that sets none gives the check its defaults; an item without settings gets none', async () => {
    const ws = await workspace(site())
    expect(await run(ws, 'house/market')).toEqual({ state: 'pass', evidence: '{"languages":[]}' })
    expect(await run(ws, 'house/plain')).toEqual({ state: 'pass', evidence: 'null' })
  })

  test("junk: settings that don't hold to the schema stop the workspace from loading", async () => {
    await expect(workspace(site(`    settings:\n      house/market: { country: Czechia }\n`))).rejects.toThrow(/settings for house\/market:\n {2}country: /)
    await expect(workspace(site(`    settings:\n      house/market: { contry: cz }\n`))).rejects.toThrow(/Unrecognized key: "contry"/)
  })

  test('junk: settings for an item that takes none, no item at all, or another kind of asset are refused', async () => {
    await expect(workspace(site(`    settings:\n      house/plain: { country: cz }\n`))).rejects.toThrow('asset site: house/plain takes no settings')
    await expect(workspace(site(`    settings:\n      house/gone: { country: cz }\n`))).rejects.toThrow('settings for house/gone, which no pack has')
    const repo = `  - id: code\n    kind: repo\n    repo: acme/site\n    settings:\n      house/market: { country: cz }\n`
    await expect(workspace(`${site()}${repo}`)).rejects.toThrow("settings for house/market, which doesn't apply to a repo")
  })

  test('settings that reach the check without the workspace (a host that builds the asset) are held to the schema too', async () => {
    const ws = await workspace(site())
    const acme = ws.businesses[0]!
    const asset = { ...acme.assets[0]!, settings: { 'house/market': { country: 'Czechia' } } }
    const outcome = await runCheck({ business: acme, asset, item: itemOf(ws, 'house/market') })
    expect(outcome).toMatchObject({ state: 'error', reason: 'prerequisite' })
    expect(outcome.evidence).toContain('settings for house/market')
  })
})

describe('an item declares its settings', () => {
  const declared = (settings: unknown, check: unknown = { kind: 'script' }) =>
    Item.safeParse({ id: 'x', version: 1, title: 'x', why: 'x', applies_to: ['website'], tags: ['content'], settings, check })

  test('as a JSON Schema of an object with properties', () => {
    expect(declared({ type: 'object', properties: { selectors: { type: 'array', items: { type: 'string' } } } }).success).toBe(true)
    expect(declared({ type: 'object', properties: { x: { type: 'string' } } }, { kind: 'browser', script: 'check.ts' }).success).toBe(true)
  })

  test('junk: no properties, a schema zod cannot read, or a declarative check that cannot read them are refused', () => {
    expect(declared({ type: 'object', properties: {} }).success).toBe(false)
    expect(declared({ type: 'string' }).success).toBe(false)
    expect(declared({ type: 'object', properties: { x: { type: 'bogus' } } }).success).toBe(false)
    const dns = declared({ type: 'object', properties: { x: { type: 'string' } } }, { kind: 'dns', records: [{ name: '@', type: 'TXT' }] })
    expect(dns.error?.issues.map(issue => issue.message)).toEqual(['only a script check, or a browser check with a script, reads settings'])
    const browser = declared({ type: 'object', properties: { x: { type: 'string' } } }, { kind: 'browser', expect: [{ console: {} }] })
    expect(browser.success).toBe(false)
  })
})
