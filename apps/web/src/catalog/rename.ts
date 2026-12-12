// Keys that moved between packs (the engine's aliases): stored data is rewritten to the new keys once, at deploy, so
// the rest of the app only ever meets current keys. Idempotent: a second pass finds nothing to rewrite.
import { and, eq, inArray, sql } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import aliases from './aliases.json' with { type: 'json' }
import type { Aliases } from './generate.ts'

const { adoption, assetStandard, businessPack, cell, checkRun, result, waiver } = schema

/** What a pass rewrote, by table. */
export type Renamed = Record<'adoption' | 'businessPack' | 'assetStandard' | 'waiver' | 'waiverDropped' | 'cell' | 'result' | 'checkRun', number>

const packOf = (key: string) => key.split('/')[0]!

/** An item's key now: an old key that moved resolves to its new one. */
export const resolveItem = (key: string): string => (aliases as Aliases).items[key] ?? key

/**
 * Rewrites old keys to new ones. `known`: the packs that exist now (built-in); an adopted pack that is gone becomes
 * the packs its items moved to, and an asset's switch of a gone pack becomes the same switch of those items. An item
 * merged into another (`merged`) checked less than it: its waivers and an asset's switch-off are dropped, not carried
 * to the new key (they would waive all of it), and its cells are dropped, so its last result isn't shown as the new
 * item's; its results stay under its old key.
 */
export async function applyAliases(db: Db, known: string[], { items, packs, merged = [] }: Aliases = aliases as Aliases): Promise<Renamed> {
  const renamed: Renamed = { adoption: 0, businessPack: 0, assetStandard: 0, waiver: 0, waiverDropped: 0, cell: 0, result: 0, checkRun: 0 }
  const mergedIn = new Set(merged)
  const now = new Set(known)
  const gone = Object.keys(packs).filter(pack => !now.has(pack))
  const old = Object.keys(items)
  await db.transaction(async tx => {
    // An account that adopted a gone pack adopts the packs its items moved to.
    for (const row of gone.length ? await tx.select().from(adoption).where(inArray(adoption.pack, gone)) : []) {
      const into = [...new Set(packs[row.pack]!.map(packOf))].filter(pack => now.has(pack))
      for (const pack of into) await tx.insert(adoption).values({ accountId: row.accountId, pack }).onConflictDoNothing()
      await tx.delete(adoption).where(and(eq(adoption.accountId, row.accountId), eq(adoption.pack, row.pack)))
      renamed.adoption++
    }
    // A business's switch of a gone pack is the same switch of the packs its items went to.
    for (const row of gone.length ? await tx.select().from(businessPack).where(inArray(businessPack.pack, gone)) : []) {
      const into = [...new Set(packs[row.pack]!.map(packOf))].filter(pack => now.has(pack))
      for (const pack of into) await tx.insert(businessPack).values({ businessId: row.businessId, pack, on: row.on }).onConflictDoNothing()
      await tx.delete(businessPack).where(and(eq(businessPack.businessId, row.businessId), eq(businessPack.pack, row.pack)))
      renamed.businessPack++
    }
    // An asset's switches: a moved item's key follows it; a gone pack switched off switches its items off, switched on
    // switches on the packs they went to.
    const switches = await tx
      .select()
      .from(assetStandard)
      .where(inArray(assetStandard.key, [...old, ...gone]))
    for (const row of switches) {
      if (mergedIn.has(row.key) && !row.on) {
        await tx.delete(assetStandard).where(and(eq(assetStandard.assetId, row.assetId), eq(assetStandard.key, row.key)))
        renamed.waiverDropped++
        continue
      }
      const next: { key: string; on: boolean }[] = items[row.key]
        ? [{ key: items[row.key]!, on: row.on }]
        : row.on
          ? [...new Set(packs[row.key]!.map(packOf))].filter(pack => now.has(pack)).map(key => ({ key, on: true }))
          : packs[row.key]!.map(key => ({ key, on: false }))
      for (const { key, on } of next) await tx.insert(assetStandard).values({ assetId: row.assetId, key, on }).onConflictDoNothing()
      await tx.delete(assetStandard).where(and(eq(assetStandard.assetId, row.assetId), eq(assetStandard.key, row.key)))
      renamed.assetStandard++
    }
    for (const [from, to] of Object.entries(items)) {
      if (mergedIn.has(from)) {
        renamed.waiverDropped += (await tx.delete(waiver).where(eq(waiver.item, from)).returning({ id: waiver.id })).length
        await tx.delete(cell).where(eq(cell.item, from))
        renamed.checkRun += (
          await tx
            .update(checkRun)
            .set({ items: sql`array_replace(${checkRun.items}, ${from}, ${to})` })
            .where(sql`${from} = any(${checkRun.items})`)
            .returning({ id: checkRun.id })
        ).length
        continue
      }
      renamed.waiver += (await tx.update(waiver).set({ item: to }).where(eq(waiver.item, from)).returning({ id: waiver.id })).length
      renamed.result += (await tx.update(result).set({ item: to }).where(eq(result.item, from)).returning({ id: result.id })).length
      // Both keys hold a cell: the one checked last stays.
      await tx
        .delete(cell)
        .where(
          and(
            eq(cell.item, to),
            sql`exists (select 1 from ${cell} c2 where c2.asset_id = ${cell.assetId} and c2.item = ${from} and c2.checked_at > ${cell.checkedAt})`,
          ),
        )
      await tx.delete(cell).where(and(eq(cell.item, from), sql`exists (select 1 from ${cell} c2 where c2.asset_id = ${cell.assetId} and c2.item = ${to})`))
      renamed.cell += (await tx.update(cell).set({ item: to }).where(eq(cell.item, from)).returning({ a: cell.assetId })).length
      renamed.checkRun += (
        await tx
          .update(checkRun)
          .set({ items: sql`array_replace(${checkRun.items}, ${from}, ${to})` })
          .where(sql`${from} = any(${checkRun.items})`)
          .returning({ id: checkRun.id })
      ).length
    }
  })
  return renamed
}
