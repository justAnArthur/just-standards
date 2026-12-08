// Waivers: a cell set aside on purpose, with a reason and an end date. The engine skips a waived cell (its `waivers`);
// the grid shows it as waived, with the reason.
import { and, asc, eq, isNull } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { businessFor } from './businesses.ts'
import { catalogOf } from './standards.ts'

const { asset, waiver } = schema

export interface WaiverRow {
  id: string
  /** The asset's id and slug; none for every asset. */
  assetId: string | null
  assetSlug: string | null
  item: string
  reason: string
  until: string | null
  createdBy: string | null
  createdAt: Date
}

/** Today as an ISO date, in UTC: a waiver `until` today still holds today. */
export const today = (now = new Date()) => now.toISOString().slice(0, 10)

/** The business's waivers, expired ones included, by item. */
export async function waiversOf(db: Db, businessId: string): Promise<WaiverRow[]> {
  const rows = await db
    .select({ waiver, slug: asset.slug, by: schema.user.name })
    .from(waiver)
    .leftJoin(asset, eq(asset.id, waiver.assetId))
    .leftJoin(schema.user, eq(schema.user.id, waiver.createdBy))
    .where(eq(waiver.businessId, businessId))
    .orderBy(asc(waiver.item), asc(waiver.createdAt))
  return rows.map(({ waiver: row, slug, by }) => ({
    id: row.id,
    assetId: row.assetId,
    assetSlug: slug,
    item: row.item,
    reason: row.reason,
    until: row.until,
    createdBy: by,
    createdAt: row.createdAt,
  }))
}

/** The waivers that hold today, as the engine reads them. */
export const activeWaivers = (rows: WaiverRow[], now = new Date()) =>
  rows
    .filter(row => !row.until || row.until >= today(now))
    .map(row => ({ item: row.item, ...(row.assetSlug ? { asset: row.assetSlug } : {}), reason: row.reason, ...(row.until ? { until: row.until } : {}) }))

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Waives an item on one asset of the business (or on every asset, `assetId` null), replacing any waiver of that
 * cell. The reason is required; the end date, if any, is today or later.
 */
export async function setWaiver(
  db: Db,
  userId: string,
  slug: string,
  input: { assetId: string | null; item: string; reason: string; until?: string },
): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const reason = input.reason.trim()
  if (!reason || reason.length > 500) throw new Error('a waiver says why, in up to 500 characters')
  const until = input.until?.trim() || undefined
  if (until && (!ISO_DATE.test(until) || Number.isNaN(Date.parse(until)))) throw new Error('the end date is a date like 2027-03-31')
  // A day of slack: someone west of UTC picking their today is still on yesterday in UTC.
  if (until && until < today(new Date(Date.now() - 86_400_000))) throw new Error('the end date is today or later')
  const known = (await catalogOf(db, owned.accountId)).some(({ pack }) => pack.entries.some(item => item.key === input.item))
  if (!known) throw new Error('no such item in this business’s packs')
  if (input.assetId) {
    const [row] = await db
      .select({ id: asset.id })
      .from(asset)
      .where(and(eq(asset.id, input.assetId), eq(asset.businessId, owned.id)))
    if (!row) throw new Error('no such asset in this business')
  }
  await db.transaction(async tx => {
    await tx.delete(waiver).where(cellOf(owned.id, input.assetId, input.item))
    await tx.insert(waiver).values({
      id: crypto.randomUUID(),
      businessId: owned.id,
      assetId: input.assetId,
      item: input.item,
      reason,
      until: until ?? null,
      createdBy: userId,
    })
  })
}

/** Lifts the waiver of a cell (or of the item on every asset). */
export async function liftWaiver(db: Db, userId: string, slug: string, input: { assetId: string | null; item: string }): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  await db.delete(waiver).where(cellOf(owned.id, input.assetId, input.item))
}

const cellOf = (businessId: string, assetId: string | null, item: string) =>
  and(eq(waiver.businessId, businessId), eq(waiver.item, item), assetId ? eq(waiver.assetId, assetId) : isNull(waiver.assetId))
