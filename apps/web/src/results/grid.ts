// The grid as the app draws it: the business with its assets and adopted packs, and a cell for every asset × item
// that applies to it.
import type { Business, CellStatus, LoadedPack } from '@justanarthur/modo-ui-standards'
import { and, desc, eq, inArray, ne } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { type Project, projectsOf } from './projects.ts'

const { asset, cell, checkRun, result } = schema

/** The reason a not-applicable cell shows with: the grid sets it aside like a waiver. */
export const NOT_APPLICABLE = 'Not applicable here: '

export interface Grid {
  business: Business
  packs: LoadedPack[]
  cells: CellStatus[]
  /** The rows by project: each repo with its websites, then the websites of no repo. */
  projects: Project[]
  /** The latest check run, if any. */
  run?: {
    id: string
    state: 'queued' | 'running' | 'done' | 'failed'
    error: string | null
    createdAt: string
    /** The cells this run checks, and how many of them it has checked so far: results from earlier runs don't count. */
    progress: { done: number; total: number }
  }
}

/** What the grid shows: the packs some asset follows, and the items assets switched off, as the engine's waivers. */
export interface GridStandards {
  packs: LoadedPack[]
  /** Without an asset, the item is waived on every asset. */
  waivers: { item: string; asset?: string; reason: string; until?: string }[]
}

export async function gridOf(db: Db, owner: { id: string; slug: string; name: string }, { packs, waivers }: GridStandards): Promise<Grid> {
  const assets = await db.select().from(asset).where(eq(asset.businessId, owner.id)).orderBy(asset.name)
  const packIds = packs.map(pack => pack.id)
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
    waivers,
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
  const runAssets = new Set(run?.assets ?? [])
  const cells: CellStatus[] = []
  const progress = { done: 0, total: 0 }
  for (const row of assets)
    for (const pack of packs)
      for (const item of pack.entries) {
        if (!item.applies_to.includes(row.kind)) continue
        // The first waiver of the cell, as the engine's waiverOf finds it.
        const waiver = waivers.find(w => w.item === item.key && (!w.asset || w.asset === row.slug))
        if (waiver) {
          cells.push({ asset: row.slug, item: item.key, title: item.title, state: 'waived', waiver })
          continue
        }
        const found = byKey.get(`${row.id}:${item.key}`)
        // The run checks this cell, and has, when its result is from this run (not one stored before it).
        const inRun = run && (runItems.size === 0 || runItems.has(item.key)) && (runAssets.size === 0 || runAssets.has(row.slug))
        const fresh = Boolean(found && run && found.cell.checkedAt >= (run.startedAt ?? run.createdAt))
        if (inRun) {
          progress.total++
          if (fresh) progress.done++
        }
        // Not applicable here (a feature the asset lacks, or implied by an item that passes): set aside like a waiver,
        // with the engine's reason. The grid's states have no "n/a" of their own.
        if (found?.cell.state === 'na') {
          cells.push({
            asset: row.slug,
            item: item.key,
            title: item.title,
            state: 'waived',
            waiver: { item: item.key, asset: row.slug, reason: `${NOT_APPLICABLE}${found.result.evidence}` },
          })
          continue
        }
        const checking = live && inRun && !fresh
        cells.push({
          asset: row.slug,
          item: item.key,
          title: item.title,
          state: found ? (found.cell.state as Exclude<typeof found.cell.state, 'na'>) : 'unchecked',
          ...(found
            ? {
                result: {
                  business: owner.slug,
                  asset: row.slug,
                  item: item.key,
                  item_version: found.result.itemVersion,
                  state: found.result.state as Exclude<typeof found.result.state, 'na'>,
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
    projects: projectsOf(assets),
    ...(run ? { run: { id: run.id, state: run.state, error: run.error, createdAt: run.createdAt.toISOString(), progress } } : {}),
  }
}

/** The results of one cell, newest first: its history (the last `limit`). */
export const historyOf = (db: Db, assetId: string, item: string, limit = 50, { applicableOnly = false } = {}) =>
  db
    .select()
    .from(result)
    .where(and(eq(result.assetId, assetId), eq(result.item, item), applicableOnly ? ne(result.state, 'na') : undefined))
    .orderBy(desc(result.checkedAt))
    .limit(limit)

/** When the cell started failing, while it fails. */
export async function failingSinceOf(db: Db, assetId: string, item: string): Promise<Date | undefined> {
  const [row] = await db
    .select({ since: cell.failingSince })
    .from(cell)
    .where(and(eq(cell.assetId, assetId), eq(cell.item, item)))
  return row?.since ?? undefined
}
