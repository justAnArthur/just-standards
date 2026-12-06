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

/** An http(s) URL, normalized; anything else throws. */
export function siteUrl(input: string): string {
  const trimmed = input.trim()
  const url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('a website URL is http or https')
  if (url.username || url.password) throw new Error('a website URL carries no credentials')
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
  await db
    .update(asset)
    .set({ url, name: new URL(url).host })
    .where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id), eq(asset.kind, 'website')))
}

/** Removes a website asset and its results. */
export async function removeWebsite(db: Db, userId: string, slug: string, assetId: string): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  await db.delete(asset).where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id), eq(asset.kind, 'website')))
}
