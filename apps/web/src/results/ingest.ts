// Results into the database: every result is kept (append-only), and its cell moves to the new state.
import { and, eq } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { resolveItem } from '../catalog/index.ts'
import { nextCell, parseResult } from './cells.ts'

const { cell, result } = schema

/** Stores one line of a check run if it is a result for one of `assets` (engine asset id → asset row id). */
export async function ingestLine(db: Db, checkRunId: string, assets: Map<string, string>, line: string): Promise<boolean> {
  const read = parseResult(line)
  // An engine older than this app (a sandbox snapshot not rebuilt yet) still names items by their old keys.
  const parsed = read && { ...read, item: resolveItem(read.item) }
  const assetId = parsed && assets.get(parsed.asset)
  if (!parsed || !assetId) return false
  const checkedAt = new Date(parsed.checked_at)
  // The asset was removed while the run went on: its results have nowhere to go.
  if (!(await db.select({ id: schema.asset.id }).from(schema.asset).where(eq(schema.asset.id, assetId))).length) return false
  await db.transaction(async tx => {
    const [stored] = await tx
      .insert(result)
      .values({
        checkRunId,
        assetId,
        item: parsed.item,
        itemVersion: parsed.item_version,
        state: parsed.state,
        evidence: parsed.evidence,
        checkedAt,
        ms: parsed.ms,
      })
      .returning({ id: result.id })
    const [previous] = await tx
      .select()
      .from(cell)
      .where(and(eq(cell.assetId, assetId), eq(cell.item, parsed.item)))
      .for('update')
    // An older result arriving late doesn't move the cell back.
    if (previous && previous.checkedAt > checkedAt) return
    const next = nextCell(previous, parsed.state, checkedAt)
    const values = { assetId, item: parsed.item, ...next, resultId: stored!.id, checkedAt }
    await tx
      .insert(cell)
      .values(values)
      .onConflictDoUpdate({ target: [cell.assetId, cell.item], set: values })
  })
  return true
}
