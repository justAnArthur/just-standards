import { expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { memoryDb, schema } from '../db/index.ts'
import { applyAliases } from './rename.ts'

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

  const renamed = await applyAliases(db, ['brand', 'sharing', 'seo'], aliases)
  expect(renamed).toEqual({ adoption: 1, businessPack: 0, assetStandard: 2, waiver: 1, cell: 1, result: 1, checkRun: 1 })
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

  expect(await applyAliases(db, ['brand', 'sharing', 'seo'], aliases)).toEqual({
    adoption: 0,
    businessPack: 0,
    assetStandard: 0,
    waiver: 0,
    cell: 0,
    result: 0,
    checkRun: 0,
  })
})

test('the aliases that ship with the catalog apply to a fresh database', async () => {
  const db = await memoryDb()
  expect(await applyAliases(db, ['brand'])).toEqual({ adoption: 0, businessPack: 0, assetStandard: 0, waiver: 0, cell: 0, result: 0, checkRun: 0 })
})
