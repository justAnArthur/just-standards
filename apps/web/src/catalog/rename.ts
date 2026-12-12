// Keys that moved between packs (the engine's aliases): stored data is rewritten to the new keys once, at deploy, so
// the rest of the app only ever meets current keys. Idempotent: a second pass finds nothing to rewrite.
import type { LoadedPack } from '@justanarthur/modo-ui-standards'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { businessPacks } from './adoption.ts'
import aliases from './aliases.json' with { type: 'json' }
import type { Aliases } from './generate.ts'

const { adoption, appliedMove, asset, assetStandard, business, businessPack, cell, checkRun, result, waiver } = schema

/** What a pass rewrote, by table; `moved`: the moves out of packs that still exist it applied (applyMoves). */
export type Renamed = Record<'adoption' | 'businessPack' | 'assetStandard' | 'waiver' | 'waiverDropped' | 'cell' | 'result' | 'checkRun' | 'moved', number>

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

const packOf = (key: string) => key.split('/')[0]!

/** An item's key now: an old key that moved resolves to its new one. */
export const resolveItem = (key: string): string => (aliases as Aliases).items[key] ?? key

/**
 * Rewrites old keys to new ones. `catalog`: the packs that exist now (built-in); an adopted pack that is gone becomes
 * the packs its items moved to, and an asset's switch of a gone pack becomes the same switch of those items. An item
 * merged into another (`merged`) checked less than it: its waivers and an asset's switch-off are dropped, not carried
 * to the new key (they would waive all of it), and its cells are dropped, so its last result isn't shown as the new
 * item's; its results stay under its old key.
 */
export async function applyAliases(db: Db, catalog: LoadedPack[], { items, packs, merged = [] }: Aliases = aliases as Aliases): Promise<Renamed> {
  const renamed: Renamed = { adoption: 0, businessPack: 0, assetStandard: 0, waiver: 0, waiverDropped: 0, cell: 0, result: 0, checkRun: 0, moved: 0 }
  const mergedIn = new Set(merged)
  const now = new Set(catalog.map(pack => pack.id))
  const gone = Object.keys(packs).filter(pack => !now.has(pack))
  const old = Object.keys(items)
  await db.transaction(async tx => {
    // Before the keys are rewritten: it reads the asset switches of the old keys.
    await applyMoves(tx, catalog, items, renamed)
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

/**
 * Moves out of packs that still exist, each applied once (`applied_move`): a business that had a moved item (followed
 * its old pack, on an asset of its kind that didn't switch it off) follows the pack it moved to, the way the engine's
 * own adoption keeps it (packAliases). An account that adopted the old pack adopts the new one; a business or asset
 * that differs gets a switch, so the ones that didn't have the item follow the new pack no more than before. Once
 * applied, a move is not looked at again: the owners' switches after it win.
 */
async function applyMoves(tx: Tx, catalog: LoadedPack[], items: Record<string, string>, renamed: Renamed): Promise<void> {
  const byId = new Map(catalog.map(pack => [pack.id, pack]))
  const kindsOf = (key: string) => (byId.get(packOf(key))?.entries.find(item => item.key === key)?.applies_to as string[] | undefined) ?? []
  const done = new Set((await tx.select({ item: appliedMove.item }).from(appliedMove)).map(row => row.item))
  const moves = Object.entries(items)
    .filter(([from, to]) => packOf(from) !== packOf(to) && byId.has(packOf(from)) && byId.has(packOf(to)) && !done.has(from))
    .map(([from, to]) => ({ from, source: packOf(from), into: packOf(to), kinds: kindsOf(to) }))
  if (!moves.length) return
  const intos = [...new Set(moves.map(move => move.into))]
  const everything = catalog.map(pack => pack.id)

  const group = <T, K>(rows: T[], key: (row: T) => K) => {
    const groups = new Map<K, T[]>()
    for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row])
    return groups
  }
  const adopted = group(await tx.select({ accountId: adoption.accountId, pack: adoption.pack }).from(adoption), row => row.accountId)
  const switched = group(
    await tx.select({ businessId: businessPack.businessId, pack: businessPack.pack, on: businessPack.on }).from(businessPack),
    row => row.businessId,
  )
  const assets = group(await tx.select({ id: asset.id, businessId: asset.businessId, kind: asset.kind }).from(asset), row => row.businessId)
  const overrides = group(
    await tx.select({ assetId: assetStandard.assetId, key: assetStandard.key, on: assetStandard.on }).from(assetStandard),
    row => row.assetId,
  )
  const switchOf = (assetId: string, key: string) => overrides.get(assetId)?.find(row => row.key === key)?.on
  const follows = (assetId: string, pack: string, defaults: Set<string>) => switchOf(assetId, pack) ?? defaults.has(pack)

  // An account that picked its packs and adopted an old pack adopts the new one. One that never picked follows every pack.
  const accountAfter = new Map<string, string[]>()
  for (const [accountId, rows] of adopted) {
    const packs = rows.map(row => row.pack)
    const added = intos.filter(into => !packs.includes(into) && moves.some(move => move.into === into && packs.includes(move.source)))
    for (const pack of added) await tx.insert(adoption).values({ accountId, pack })
    renamed.adoption += added.length
    accountAfter.set(accountId, [...packs, ...added])
  }

  for (const { id, accountId } of await tx.select({ id: business.id, accountId: business.accountId }).from(business)) {
    const switches = switched.get(id) ?? []
    const before = new Set(businessPacks(adopted.get(accountId)?.map(row => row.pack) ?? everything, switches))
    const after = new Set(businessPacks(accountAfter.get(accountId) ?? everything, switches))
    const theirs = assets.get(id) ?? []
    for (const into of intos) {
      const mine = moves.filter(move => move.into === into)
      const had = (one: (typeof theirs)[number]) =>
        mine.some(move => move.kinds.includes(one.kind) && follows(one.id, move.source, before) && switchOf(one.id, move.from) !== false)
      // Without assets the business's own packs are what it follows.
      const wanted = theirs.length ? theirs.some(had) : mine.some(move => before.has(move.source))
      // An owner's switch-off of the new pack stays: the moved item doesn't run there, as they chose. So no switch is
      // ever overwritten: one is written only where none was.
      const switchedOff = switches.some(row => row.pack === into && !row.on)
      const on = wanted ? (switchedOff ? undefined : true) : before.has(into) ? undefined : false
      if (on !== undefined && on !== after.has(into)) {
        await tx.insert(businessPack).values({ businessId: id, pack: into, on })
        if (on) after.add(into)
        else after.delete(into)
        renamed.businessPack++
      }
      const kinds = new Set(byId.get(into)!.entries.flatMap(item => item.applies_to as string[]))
      for (const one of theirs) {
        const is = follows(one.id, into, after)
        // An asset that had the item follows the new pack; one that didn't, and didn't follow it, still doesn't.
        const off = switchedOff || switchOf(one.id, into) === false
        const next = had(one) ? (is || off ? undefined : true) : is && !follows(one.id, into, before) && kinds.has(one.kind) ? false : undefined
        if (next === undefined) continue
        await tx.insert(assetStandard).values({ assetId: one.id, key: into, on: next })
        renamed.assetStandard++
      }
    }
  }
  await tx.insert(appliedMove).values(moves.map(move => ({ item: move.from })))
  renamed.moved += moves.length
}
