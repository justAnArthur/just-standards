import { expect, test } from 'bun:test'
import { and, eq } from 'drizzle-orm'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { builtinPacks } from './index.ts'
import { applyAliases } from './rename.ts'

const packs = (...ids: string[]) => builtinPacks().filter(pack => ids.includes(pack.id))

const aliases = {
  items: { 'website/icons': 'brand/icons', 'website/og-image': 'sharing/og-image' },
  packs: { website: ['brand/icons', 'sharing/og-image'] },
}

test('stored keys follow items that moved; a gone pack becomes the packs its items went to; a second pass does nothing', async () => {
  const db = await memoryDb()
  await db.insert(schema.user).values({ id: 'u', name: 'u', email: 'u@example.com' })
  await db.insert(schema.githubAccount).values({ id: 'acct', slug: 'acme', name: 'Acme' })
  await db.insert(schema.business).values({ id: 'b', accountId: 'acct', slug: 'acme', name: 'Acme' })
  await db.insert(schema.asset).values([
    { id: 'a', businessId: 'b', slug: 'acme-site', kind: 'website', name: 'acme.com' },
    { id: 'c', businessId: 'b', slug: 'shop-site', kind: 'website', name: 'shop.acme.com' },
  ])
  await db.insert(schema.adoption).values([
    { accountId: 'acct', pack: 'website' },
    { accountId: 'acct', pack: 'brand' },
  ])
  await db.insert(schema.assetStandard).values([
    { assetId: 'a', key: 'website/icons', on: false },
    { assetId: 'c', key: 'website', on: false },
  ])
  await db.insert(schema.waiver).values({ id: 'w', businessId: 'b', assetId: 'a', item: 'website/og-image', reason: 'later' })
  await db.insert(schema.checkRun).values({ id: 'r', businessId: 'b', executor: 'fake', state: 'done', items: ['website/icons', 'seo/robots'] })
  const [row] = await db
    .insert(schema.result)
    .values({ checkRunId: 'r', assetId: 'a', item: 'website/icons', itemVersion: 1, state: 'fail', evidence: '', checkedAt: new Date(), ms: 1 })
    .returning()
  await db.insert(schema.cell).values({ assetId: 'a', item: 'website/icons', state: 'fail', resultId: row!.id, checkedAt: new Date() })

  const renamed = await applyAliases(db, packs('brand', 'sharing', 'seo'), aliases)
  expect(renamed).toEqual({ adoption: 1, businessPack: 0, assetStandard: 2, waiver: 1, waiverDropped: 0, cell: 1, result: 1, checkRun: 1, moved: 0 })
  expect((await db.select().from(schema.adoption)).map(r => r.pack).sort()).toEqual(['brand', 'sharing'])
  expect((await db.select().from(schema.assetStandard)).map(r => [r.assetId, r.key, r.on]).sort()).toEqual([
    ['a', 'brand/icons', false],
    ['c', 'brand/icons', false],
    ['c', 'sharing/og-image', false],
  ])
  expect((await db.select().from(schema.waiver))[0]?.item).toBe('sharing/og-image')
  expect((await db.select().from(schema.result))[0]?.item).toBe('brand/icons')
  expect((await db.select().from(schema.cell))[0]?.item).toBe('brand/icons')
  expect((await db.select().from(schema.checkRun).where(eq(schema.checkRun.id, 'r')))[0]?.items).toEqual(['brand/icons', 'seo/robots'])

  expect(await applyAliases(db, packs('brand', 'sharing', 'seo'), aliases)).toEqual({
    adoption: 0,
    businessPack: 0,
    assetStandard: 0,
    waiver: 0,
    waiverDropped: 0,
    cell: 0,
    result: 0,
    checkRun: 0,
    moved: 0,
  })
})

test('an item merged into another: its waivers and switches-off are dropped, not carried to the item that checks more', async () => {
  const merging = {
    items: { 'code-quality/no-env': 'security-source/tracked-secrets', 'code-quality/vulns': 'security-source/vulns' },
    packs: { 'code-quality': ['security-source/tracked-secrets', 'security-source/vulns'] },
    merged: ['code-quality/no-env'],
  }
  const db = await memoryDb()
  await db.insert(schema.githubAccount).values({ id: 'acct', slug: 'acme', name: 'Acme' })
  await db.insert(schema.business).values({ id: 'b', accountId: 'acct', slug: 'acme', name: 'Acme' })
  await db.insert(schema.asset).values({ id: 'a', businessId: 'b', slug: 'acme-repo', kind: 'repo', name: 'acme' })
  await db.insert(schema.assetStandard).values([
    { assetId: 'a', key: 'code-quality/no-env', on: false },
    { assetId: 'a', key: 'code-quality/vulns', on: false },
  ])
  await db.insert(schema.waiver).values([
    { id: 'w1', businessId: 'b', assetId: 'a', item: 'code-quality/no-env', reason: 'we track our .env on purpose' },
    { id: 'w2', businessId: 'b', assetId: 'a', item: 'code-quality/vulns', reason: 'later' },
  ])
  await db.insert(schema.checkRun).values({ id: 'r', businessId: 'b', executor: 'fake', state: 'done', items: ['code-quality/no-env'] })
  const [row] = await db
    .insert(schema.result)
    .values({ checkRunId: 'r', assetId: 'a', item: 'code-quality/no-env', itemVersion: 2, state: 'pass', evidence: '', checkedAt: new Date(), ms: 1 })
    .returning()
  await db.insert(schema.cell).values({ assetId: 'a', item: 'code-quality/no-env', state: 'pass', resultId: row!.id, checkedAt: new Date() })

  expect(await applyAliases(db, packs('code-quality', 'security-source'), merging)).toEqual({
    adoption: 0,
    businessPack: 0,
    assetStandard: 1,
    waiver: 1,
    waiverDropped: 2,
    cell: 0,
    result: 0,
    checkRun: 1,
    moved: 2,
  })
  expect((await db.select().from(schema.waiver)).map(w => w.item)).toEqual(['security-source/vulns'])
  expect((await db.select().from(schema.assetStandard)).map(s => [s.key, s.on])).toEqual([['security-source/vulns', false]])
  expect(await db.select().from(schema.cell)).toEqual([])
  expect((await db.select().from(schema.result))[0]?.item).toBe('code-quality/no-env')
})

const nothing = { adoption: 0, businessPack: 0, assetStandard: 0, waiver: 0, waiverDropped: 0, cell: 0, result: 0, checkRun: 0, moved: 0 }

test('the aliases that ship with the catalog apply to a fresh database: they record the moves, once', async () => {
  const db = await memoryDb()
  const { moved, ...rest } = await applyAliases(db, builtinPacks())
  expect(moved).toBeGreaterThan(0)
  expect({ ...rest, moved: 0 }).toEqual(nothing)
  expect(await applyAliases(db, builtinPacks())).toEqual(nothing)
})

async function account(db: Db, id: string, adopted: string[]) {
  await db.insert(schema.githubAccount).values({ id, slug: id, name: id })
  if (adopted.length) await db.insert(schema.adoption).values(adopted.map(pack => ({ accountId: id, pack })))
}

async function repoOf(db: Db, accountId: string, businessId: string, assetIds: string[]) {
  await db.insert(schema.business).values({ id: businessId, accountId, slug: businessId, name: businessId })
  await db.insert(schema.asset).values(assetIds.map(id => ({ id, businessId, slug: id, kind: 'repo' as const, name: id })))
}

const adoptedBy = async (db: Db, accountId: string) =>
  (await db.select().from(schema.adoption).where(eq(schema.adoption.accountId, accountId))).map(row => row.pack).sort()

test('an item moved out of a pack that still exists: who adopted the pack gets the item once, then the owner decides', async () => {
  const { adoptionOf } = await import('../businesses/index.ts')
  const { itemKeys } = await import('./index.ts')
  const db = await memoryDb()
  await account(db, 'acct', ['code-quality'])
  await repoOf(db, 'acct', 'b', ['r'])
  // Never adopted code-quality: gets nothing.
  await account(db, 'other', ['brand', 'security'])
  await repoOf(db, 'other', 'o', ['o-repo'])
  // Never picked: follows every pack already.
  await account(db, 'free', [])
  await repoOf(db, 'free', 'f', ['f-repo'])
  await db.insert(schema.waiver).values([
    { id: 'merged', businessId: 'b', assetId: 'r', item: 'code-quality/no-env', reason: 'we track our .env on purpose' },
    { id: 'moved', businessId: 'b', assetId: 'r', item: 'code-quality/vulns', reason: 'later' },
  ])

  const before = await adoptionOf(db, 'b')
  expect(itemKeys(before.engine.packs)).not.toContain('security-source/vulns')

  const first = await applyAliases(db, builtinPacks())
  expect(first.moved).toBeGreaterThan(0)
  expect(await adoptedBy(db, 'acct')).toEqual(['code-quality', 'security-source'])
  expect(await adoptedBy(db, 'other')).toEqual(['brand', 'security'])
  expect(await adoptedBy(db, 'free')).toEqual([])
  expect(await db.select().from(schema.businessPack)).toEqual([])
  expect(await db.select().from(schema.assetStandard)).toEqual([])
  const after = await adoptionOf(db, 'b')
  expect(itemKeys(after.engine.packs)).toEqual(expect.arrayContaining(['security-source/vulns', 'security-source/tracked-secrets']))
  // A merged key's waiver is dropped, a moved one's carried.
  expect((await db.select().from(schema.waiver)).map(row => [row.id, row.item])).toEqual([['moved', 'security-source/vulns']])
  expect((await adoptionOf(db, 'o')).engine.packs).not.toContain('security-source')

  expect(await applyAliases(db, builtinPacks())).toEqual(nothing)

  // The owner switches security-source off: another deploy keeps it off.
  await db.delete(schema.adoption).where(and(eq(schema.adoption.accountId, 'acct'), eq(schema.adoption.pack, 'security-source')))
  expect(await applyAliases(db, builtinPacks())).toEqual(nothing)
  expect(await adoptedBy(db, 'acct')).toEqual(['code-quality'])
  expect((await adoptionOf(db, 'b')).engine.packs).not.toContain('security-source')
})

test('a move reaches only the businesses and assets that had the item, not the ones that switched it off', async () => {
  const db = await memoryDb()
  await account(db, 'acct', ['code-quality'])
  await repoOf(db, 'acct', 'b', ['kept', 'pack-off', 'item-off'])
  await repoOf(db, 'acct', 'without', ['w'])
  await db.insert(schema.businessPack).values({ businessId: 'without', pack: 'code-quality', on: false })
  await db.insert(schema.assetStandard).values([
    { assetId: 'pack-off', key: 'code-quality', on: false },
    ...['code-quality/vulns', 'code-quality/tracked-secrets', 'code-quality/no-env', 'code-quality/secrets-history'].map(key => ({
      assetId: 'item-off',
      key,
      on: false,
    })),
  ])

  await applyAliases(db, builtinPacks())
  expect(await adoptedBy(db, 'acct')).toEqual(['code-quality', 'security-source'])
  // The business that switched code-quality off doesn't follow security-source now either.
  expect((await db.select().from(schema.businessPack)).map(row => [row.businessId, row.pack, row.on]).sort()).toEqual([
    ['without', 'code-quality', false],
    ['without', 'security-source', false],
  ])
  // Neither do the assets that had code-quality, or every item that moved, switched off.
  const switches = await db.select().from(schema.assetStandard).where(eq(schema.assetStandard.key, 'security-source'))
  expect(switches.map(row => [row.assetId, row.on]).sort()).toEqual([
    ['item-off', false],
    ['pack-off', false],
  ])
  expect(await applyAliases(db, builtinPacks())).toEqual(nothing)
})

async function website(db: Db, accountId: string, businessId: string, assetId: string) {
  await db.insert(schema.business).values({ id: businessId, accountId, slug: businessId, name: businessId })
  await db.insert(schema.asset).values({ id: assetId, businessId, slug: assetId, kind: 'website', name: assetId })
}

test("an owner's switch-off of the pack an item moved to stays off, for a business and for an asset", async () => {
  const db = await memoryDb()
  await account(db, 'acct', ['seo', 'accessibility'])
  await website(db, 'acct', 'b', 'b-site')
  await website(db, 'acct', 'c', 'c-site')
  await db.insert(schema.businessPack).values({ businessId: 'b', pack: 'accessibility', on: false })
  await db.insert(schema.assetStandard).values({ assetId: 'c-site', key: 'accessibility', on: false })

  await applyAliases(db, builtinPacks())
  const accessibility = await db.select().from(schema.businessPack).where(eq(schema.businessPack.pack, 'accessibility'))
  expect(accessibility.map(row => [row.businessId, row.on])).toEqual([['b', false]])
  expect((await db.select().from(schema.assetStandard).where(eq(schema.assetStandard.key, 'accessibility'))).map(row => [row.assetId, row.on])).toEqual([
    ['c-site', false],
  ])
  expect(await adoptedBy(db, 'acct')).toEqual(['accessibility', 'i18n', 'lawful-eu', 'seo'])
})

test('a pack an item moved to that the account already adopted: no second adoption, no switch', async () => {
  const db = await memoryDb()
  await account(db, 'acct', ['code-quality', 'security-source'])
  await repoOf(db, 'acct', 'b', ['r'])

  const renamed = await applyAliases(db, builtinPacks())
  expect(renamed.adoption).toBe(0)
  expect(renamed.businessPack).toBe(0)
  expect(renamed.assetStandard).toBe(0)
  expect(await adoptedBy(db, 'acct')).toEqual(['code-quality', 'security-source'])
  expect(await db.select().from(schema.businessPack)).toEqual([])
  expect(await db.select().from(schema.assetStandard)).toEqual([])
})
