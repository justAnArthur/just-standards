// A business's websites and context: the sites its checks visit, and what it is about.
import { and, eq, isNull } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { businessFor } from './businesses.ts'

const { asset } = schema

/** Whether the business's changed repos are checked every night. */
export async function setNightly(db: Db, userId: string, slug: string, on: boolean): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  // It spends sandbox time every night: an owner's call.
  if (owned.role !== 'owner') throw new Error('only an owner of the business turns the nightly check on or off')
  await db.update(schema.business).set({ nightly: on }).where(eq(schema.business.id, owned.id))
}

/**
 * The member's own worker that fixes for the business when they pick none (`<machine id>:<worker id>`, or null): one
 * of their own machines' presets. Each member has their own; a fix runs on the machine of whoever starts it.
 */
export async function setDefaultWorker(db: Db, userId: string, slug: string, value: string | null): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  if (value) {
    const [machineId, workerId] = value.split(':')
    const [row] = await db
      .select({ id: schema.worker.id })
      .from(schema.worker)
      .innerJoin(schema.machine, eq(schema.machine.id, schema.worker.machineId))
      .where(
        and(
          eq(schema.worker.machineId, machineId ?? ''),
          eq(schema.worker.id, workerId ?? ''),
          eq(schema.machine.userId, userId),
          isNull(schema.machine.revokedAt),
        ),
      )
    if (!row) throw new Error('that worker isn’t on one of your machines')
  }
  await db
    .update(schema.membership)
    .set({ defaultWorker: value })
    .where(and(eq(schema.membership.businessId, owned.id), eq(schema.membership.userId, userId)))
}

/** The member's default worker for the business, if it is still one of their live presets. */
export async function defaultWorkerOf(db: Db, userId: string, businessId: string): Promise<string | null> {
  const [row] = await db
    .select({ value: schema.membership.defaultWorker })
    .from(schema.membership)
    .where(and(eq(schema.membership.businessId, businessId), eq(schema.membership.userId, userId)))
  return row?.value ?? null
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

/**
 * Adds a website asset for `url`, named after its host, as the site of the repo asset `parentId` when given; the same
 * URL twice is one asset.
 */
export async function addWebsite(db: Db, userId: string, slug: string, input: string, parentId?: string): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const url = siteUrl(input)
  const host = new URL(url).host
  const rows = await db.select().from(asset).where(eq(asset.businessId, owned.id))
  if (parentId && !rows.some(row => row.id === parentId && row.kind === 'repo')) throw new Error('a website belongs to one of this business’s repos')
  if (rows.some(row => row.kind === 'website' && row.url === url)) throw new Error(`${host} is already one of this business’s websites`)
  const taken = new Set(rows.map(row => row.slug))
  const base = `${slugOf(host)}-site`
  let assetSlug = base
  for (let n = 2; taken.has(assetSlug); n++) assetSlug = `${base}-${n}`
  await db
    .insert(asset)
    .values({ id: crypto.randomUUID(), businessId: owned.id, slug: assetSlug, kind: 'website', name: host, url, parentId: parentId ?? null })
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

/**
 * A repo's app folder as stored: relative to the repo's root, `/`-separated, without `.`, `..` or a leading or trailing
 * slash; empty is the whole repo. Refuses anything else, so it can't point outside the checkout.
 */
export function appFolder(input: string): string | null {
  const trimmed = input
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\/+|\/+$/g, '')
  if (!trimmed) return null
  const parts = trimmed.split('/')
  if (parts.some(part => !/^[\w@.+-]+$/.test(part) || part === '.' || part === '..') || trimmed.length > 200)
    throw new Error('the app folder is a path inside the repo, like frontend/apps/www')
  return parts.join('/')
}

/**
 * Sets a repo asset's app folder (`frontend/apps/www`), where its checks look in a monorepo; empty for the whole repo.
 * Another folder is other code: the asset's cells are cleared, its results kept as history.
 */
export async function setAppFolder(db: Db, userId: string, slug: string, assetId: string, input: string): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  const appDir = appFolder(input)
  const [row] = await db
    .select()
    .from(asset)
    .where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id), eq(asset.kind, 'repo')))
  if (!row) throw new Error('no such repo in this business')
  if (row.appDir === appDir) return
  await db.transaction(async tx => {
    await tx.update(asset).set({ appDir }).where(eq(asset.id, row.id))
    await tx.delete(schema.cell).where(eq(schema.cell.assetId, row.id))
  })
}

/** Removes a website asset and its results. */
export async function removeWebsite(db: Db, userId: string, slug: string, assetId: string): Promise<void> {
  const owned = await businessFor(db, userId, slug)
  await db.delete(asset).where(and(eq(asset.id, assetId), eq(asset.businessId, owned.id), eq(asset.kind, 'website')))
}
