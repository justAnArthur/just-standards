import { builtinPacks } from '../catalog/index.ts'
import { describe, expect, test } from 'bun:test'
import { memoryDb, schema } from '../db/index.ts'
import { gridOf, historyOf, ingestLine, nextCell, parseResult } from './index.ts'

const t = (minute: number) => new Date(Date.UTC(2026, 11, 6, 12, minute))

describe('a cell over its results', () => {
  test('a fail starts failing, more fails keep the start, a pass clears it', () => {
    const first = nextCell(undefined, 'fail', t(1))
    expect(first).toEqual({ state: 'fail', failingSince: t(1) })
    const again = nextCell(first, 'fail', t(2))
    expect(again.failingSince).toEqual(t(1))
    expect(nextCell(again, 'pass', t(3))).toEqual({ state: 'pass', failingSince: null })
  })

  test('an error says nothing about the standard: failing stays failing since when it was', () => {
    expect(nextCell({ state: 'fail', failingSince: t(1) }, 'error', t(2))).toEqual({ state: 'error', failingSince: t(1) })
    expect(nextCell({ state: 'pass', failingSince: null }, 'error', t(2))).toEqual({ state: 'error', failingSince: null })
  })

  test('not applying clears a failing cell, like a pass', () => {
    expect(nextCell({ state: 'fail', failingSince: t(1) }, 'na', t(2))).toEqual({ state: 'na', failingSince: null })
    expect(parseResult('{"type":"result","asset":"s","item":"brand/icons","state":"na","evidence":"implied by brand/manifest"}')?.state).toBe('na')
  })
})

test('parseResult reads result lines and skips the rest', () => {
  const line =
    '{"type":"result","business":"b","asset":"site","item":"brand/icons","item_version":2,"state":"fail","evidence":"no icon","checked_at":"2026-12-06T12:00:00Z","ms":12.6}'
  expect(parseResult(line)).toMatchObject({ asset: 'site', item: 'brand/icons', item_version: 2, state: 'fail', ms: 13 })
  expect(parseResult('{"type":"cell","asset":"site","item":"x","state":"fail"}')).toBeUndefined()
  expect(parseResult('{"type":"result","asset":"site","item":"x","state":"waived"}')).toBeUndefined()
  expect(parseResult('Checking…')).toBeUndefined()
})

test('results are kept; the cell holds the latest and when it started failing; the grid shows it', async () => {
  const db = await memoryDb()
  await db.insert(schema.user).values({ id: 'u', name: 'u', email: 'u@example.com' })
  await db.insert(schema.business).values({ id: 'b', slug: 'acme', name: 'Acme' })
  await db.insert(schema.asset).values({ id: 'a', businessId: 'b', slug: 'acme-site', kind: 'website', name: 'acme.com', url: 'https://acme.com' })
  await db.insert(schema.checkRun).values({ id: 'r', businessId: 'b', executor: 'fake', state: 'running', createdAt: t(0), startedAt: t(0) })
  const line = (state: string, minute: number) =>
    JSON.stringify({
      type: 'result',
      business: 'acme',
      asset: 'acme-site',
      item: 'brand/icons',
      item_version: 1,
      state,
      evidence: state,
      checked_at: t(minute).toISOString(),
      ms: 1,
    })
  const assets = new Map([['acme-site', 'a']])
  expect(await ingestLine(db, 'r', assets, line('fail', 1))).toBe(true)
  expect(await ingestLine(db, 'r', assets, line('fail', 3))).toBe(true)
  // Late and older: kept in the history, but the cell doesn't go back.
  expect(await ingestLine(db, 'r', assets, line('pass', 2))).toBe(true)
  expect(await ingestLine(db, 'r', new Map(), line('pass', 4))).toBe(false)

  const [cell] = await db.select().from(schema.cell)
  expect(cell).toMatchObject({ state: 'fail', failingSince: t(1), checkedAt: t(3) })
  expect((await historyOf(db, 'a', 'brand/icons')).map(r => r.state)).toEqual(['fail', 'pass', 'fail'])

  const grid = await gridOf(
    db,
    { id: 'b', slug: 'acme', name: 'Acme' },
    { packs: builtinPacks().filter(pack => pack.id === 'brand' || pack.id === 'sharing'), waivers: [] },
  )
  const icons = grid.cells.find(c => c.item === 'brand/icons')
  expect(icons).toMatchObject({ asset: 'acme-site', state: 'fail', result: { evidence: 'fail' } })
  expect(icons?.checking).toBeUndefined()
  // Cells the running run hasn't reported yet spin; no cell for an item that doesn't apply to a website.
  expect(grid.cells.find(c => c.item === 'sharing/og-image')).toMatchObject({ state: 'unchecked', checking: true })
  expect(grid.cells.every(c => c.asset === 'acme-site')).toBe(true)
  expect(grid.run?.state).toBe('running')

  // An item that doesn't apply here shows set aside, with the engine's reason.
  expect(await ingestLine(db, 'r', assets, line('na', 5))).toBe(true)
  const after = await gridOf(db, { id: 'b', slug: 'acme', name: 'Acme' }, { packs: builtinPacks().filter(pack => pack.id === 'brand'), waivers: [] })
  expect(after.cells.find(c => c.item === 'brand/icons')).toMatchObject({ state: 'waived', waiver: { reason: 'Not applicable here: na' } })
})

test('a result named by an old key lands under the item’s new key', async () => {
  const db = await memoryDb()
  await db.insert(schema.user).values({ id: 'u', name: 'u', email: 'u@example.com' })
  await db.insert(schema.business).values({ id: 'b', slug: 'acme', name: 'Acme' })
  await db.insert(schema.asset).values({ id: 'a', businessId: 'b', slug: 'acme-site', kind: 'website', name: 'acme.com' })
  await db.insert(schema.checkRun).values({ id: 'r', businessId: 'b', executor: 'fake', state: 'running' })
  const old = JSON.stringify({
    type: 'result',
    asset: 'acme-site',
    item: 'website/icons',
    item_version: 1,
    state: 'pass',
    evidence: '',
    checked_at: t(1).toISOString(),
    ms: 1,
  })
  expect(await ingestLine(db, 'r', new Map([['acme-site', 'a']]), old)).toBe(true)
  expect((await db.select().from(schema.cell))[0]?.item).toBe('brand/icons')
})
