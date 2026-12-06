// A business's standards and website assets: what it adopted, and the sites its checks visit.
import { and, eq } from 'drizzle-orm'
import { builtinPacks, defaultPacks } from '../catalog/index.ts'
import { type Db, schema } from '../db/index.ts'
import { businessFor } from './businesses.ts'

const { adoption, asset } = schema

/** The packs a business adopted; every built-in one until it picks. */
export async function packsOf(db: Db, businessId: string): Promise<string[]> {
  const rows = await db.select({ pack: adoption.pack }).from(adoption).where(eq(adoption.businessId, businessId))
  return rows.length ? rows.map(row => row.pack).sort() : defaultPacks()
}

/** Whether the business has picked its packs yet, rather than following the defaults. */
export async function packsPicked(db: Db, businessId: string): Promise<boolean> {
  const [row] = await db.select({ pack: adoption.pack }).from(adoption).where(eq(adoption.businessId, businessId)).limit(1)
  return Boolean(row)
}

/** The longest business context kept: a page of markdown, not a document store. */
export const CONTEXT_MAX = 20_000

/** Sets the business context: markdown that checks and Fix runs read about the business. */
export async function setContext(db: Db, userId: string, slug: string, text: string): Promise<void> {
  const trimmed = text.trim()
  if (trimmed.length > CONTEXT_MAX) throw new Error(`the business context is at most ${CONTEXT_MAX} characters`)
  const owned = await businessFor(db, userId, slug)
  await db.update(schema.business).set({ contextMd: trimmed }).where(eq(schema.business.id, owned.id))
}

/** Adopts exactly these packs (unknown ids are ignored); at least one stays. */
export async function setPacks(db: Db, userId: string, slug: string, packs: string[]): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const known = new Set(builtinPacks().map(pack => pack.id))
  const picked = [...new Set(packs.filter(pack => known.has(pack)))]
  if (!picked.length) throw new Error('adopt at least one pack')
  await db.transaction(async tx => {
    await tx.delete(adoption).where(eq(adoption.businessId, owned.id))
    await tx.insert(adoption).values(picked.map(pack => ({ businessId: owned.id, pack })))
  })
}

const PRIVATE_HOST =
  /^(localhost|.*\.localhost|.*\.internal|.*\.local|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[.*\])$/i

/** An http(s) URL to a public host, normalized; anything else throws. */
export function siteUrl(input: string): string {
  const trimmed = input.trim()
  const url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('a website URL is http or https')
  if (url.username || url.password) throw new Error('a website URL carries no credentials')
  // Checks visit the public web; the sandbox's network policy blocks private ranges too.
  if (PRIVATE_HOST.test(url.hostname)) throw new Error('a website URL is a public host')
  return url.origin + (url.pathname === '/' ? '' : url.pathname)
}

const slugOf = (host: string) =>
  host
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '')

/** Adds a website asset for `url`, named after its host; the same URL twice is one asset. */
export async function addWebsite(db: Db, userId: string, slug: string, input: string): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const url = siteUrl(input)
  const host = new URL(url).host
  const rows = await db.select().from(asset).where(eq(asset.businessId, owned.id))
  if (rows.some(row => row.kind === 'website' && row.url === url)) return
  const taken = new Set(rows.map(row => row.slug))
  const base = `${slugOf(host)}-site`
  let assetSlug = base
  for (let n = 2; taken.has(assetSlug); n++) assetSlug = `${base}-${n}`
  await db.insert(asset).values({ id: crypto.randomUUID(), businessId: owned.id, slug: assetSlug, kind: 'website', name: host, url })
}

/** Changes a website asset's URL. */
export async function setWebsiteUrl(db: Db, userId: string, slug: string, assetId: string, input: string): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const url = siteUrl(input)
  const [row] = await db
    .select()
    .from(asset)
    .where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id), eq(asset.kind, 'website')))
  if (!row || row.url === url) return
  await db.transaction(async tx => {
    await tx
      .update(asset)
      .set({ url, name: new URL(url).host })
      .where(eq(asset.id, row.id))
    // Another site: the old site's cells (and how long they failed) don't describe it. Its results stay as history.
    await tx.delete(schema.cell).where(eq(schema.cell.assetId, row.id))
  })
}

/** Removes a website asset and its results. */
export async function removeWebsite(db: Db, userId: string, slug: string, assetId: string): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  await db.delete(asset).where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id), eq(asset.kind, 'website')))
}
