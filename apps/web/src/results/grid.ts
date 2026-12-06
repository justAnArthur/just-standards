// The grid as the app draws it: the business with its assets and adopted packs, and a cell for every asset × item
// that applies to it.
import type { Business, CellStatus, LoadedPack } from '@justanarthur/modo-ui-standards'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { builtinPacks } from '../catalog/index.ts'
import { type Db, schema } from '../db/index.ts'

const { asset, cell, checkRun, result } = schema

export interface Grid {
  business: Business
  packs: LoadedPack[]
  cells: CellStatus[]
  /** The latest check run, if any. */
  run?: { id: string; state: 'queued' | 'running' | 'done' | 'failed'; error: string | null; createdAt: string }
}

export async function gridOf(db: Db, owner: { id: string; slug: string; name: string }, packIds: string[]): Promise<Grid> {
  const assets = await db.select().from(asset).where(eq(asset.businessId, owner.id)).orderBy(asset.name)
  const packs = builtinPacks().filter(pack => packIds.includes(pack.id))
  const business: Business = {
    id: owner.slug,
    name: owner.name,
    // A repo row is named by its repo, not by its homepage.
    assets: assets.map(row => ({
      id: row.slug,
      kind: row.kind,
      ...(row.url && row.kind !== 'repo' ? { url: row.url } : {}),
      ...(row.repo ? { repo: row.repo } : {}),
    })),
    packs: packIds,
    waivers: [],
  }
  const [run] = await db.select().from(checkRun).where(eq(checkRun.businessId, owner.id)).orderBy(desc(checkRun.createdAt)).limit(1)
  const stored = assets.length
    ? await db
        .select({ cell, result })
        .from(cell)
        .innerJoin(result, eq(result.id, cell.resultId))
        .where(
          inArray(
            cell.assetId,
            assets.map(row => row.id),
          ),
        )
    : []
  const byKey = new Map(stored.map(row => [`${row.cell.assetId}:${row.cell.item}`, row]))
  const live = run && (run.state === 'queued' || run.state === 'running')
  const runItems = new Set(run?.items ?? [])
  const cells: CellStatus[] = []
  for (const row of assets)
    for (const pack of packs)
      for (const item of pack.entries) {
        if (!item.applies_to.includes(row.kind)) continue
        const found = byKey.get(`${row.id}:${item.key}`)
        const fresh = found && run && found.cell.checkedAt >= (run.startedAt ?? run.createdAt)
        const checking = live && (runItems.size === 0 || runItems.has(item.key)) && !fresh
        cells.push({
          asset: row.slug,
          item: item.key,
          title: item.title,
          state: found ? found.cell.state : 'unchecked',
          ...(found
            ? {
                result: {
                  business: owner.slug,
                  asset: row.slug,
                  item: item.key,
                  item_version: found.result.itemVersion,
                  state: found.result.state,
                  evidence: found.result.evidence,
                  checked_at: found.result.checkedAt.toISOString(),
                  ms: found.result.ms,
                },
              }
            : {}),
          ...(checking ? { checking: true } : {}),
        })
      }
  return {
    business,
    packs,
    cells,
    ...(run ? { run: { id: run.id, state: run.state, error: run.error, createdAt: run.createdAt.toISOString() } } : {}),
  }
}

/** The results of one cell, newest first: its history. */
export const historyOf = (db: Db, assetId: string, item: string) =>
  db
    .select()
    .from(result)
    .where(and(eq(result.assetId, assetId), eq(result.item, item)))
    .orderBy(desc(result.checkedAt))
