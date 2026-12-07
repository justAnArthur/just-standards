// A business's results over time: its pass rate run by run, per asset, the cells failing longest, and the cells that
// changed state lately. The history page draws them.
import { and, asc, count, desc, eq, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'

const { asset, cell, checkRun, result } = schema

const DAY = 24 * 60 * 60 * 1000

/** The cells set aside, as the engine's waivers: an item on one asset (by slug), or on every asset without one. */
export type Waived = { item: string; asset?: string }[]

const waived = (waivers: Waived, assetSlug: string, item: string) => waivers.some(w => w.item === item && (!w.asset || w.asset === assetSlug))

/** One check run's results, by state, and its pass rate: passes over every result that applied (`na` doesn't count). */
export interface RunPoint {
  runId: string
  at: Date
  pass: number
  fail: number
  error: number
  /** Between 0 and 1. */
  rate: number
}

export interface AssetTrend {
  slug: string
  name: string
  /** The runs that checked the asset, oldest first. */
  series: RunPoint[]
}

export interface FailingCell {
  assetSlug: string
  assetName: string
  item: string
  since: Date
  /** The fails in a row since it started failing (errors in between don't break it, and don't count). */
  streak: number
}

export interface Flip {
  assetSlug: string
  assetName: string
  item: string
  /** A regression goes from pass to fail, a fix from fail to pass. Errors say nothing either way. */
  kind: 'regression' | 'fix'
  at: Date
  runId: string
}

/** A run's point, or none when nothing in it applied (every result `na`): no rate to draw. */
const point = (runId: string, at: Date, { na: _, ...counts }: { pass: number; fail: number; error: number; na: number }): RunPoint[] => {
  const total = counts.pass + counts.fail + counts.error
  return total ? [{ runId, at, ...counts, rate: counts.pass / total }] : []
}

/** The last `limit` finished runs that checked every item on every asset, oldest first. */
async function fullRuns(db: Db, businessId: string, limit: number) {
  const rows = await db
    .select({ id: checkRun.id, at: checkRun.createdAt })
    .from(checkRun)
    .where(
      and(
        eq(checkRun.businessId, businessId),
        eq(checkRun.state, 'done'),
        inArray(checkRun.trigger, ['manual', 'nightly']),
        sql`cardinality(${checkRun.items}) = 0`,
        // Every asset too: a nightly run of the repos that changed would read as the whole business's rate.
        sql`cardinality(${checkRun.assets}) = 0`,
        // A run that stored nothing (no assets yet) has no rate.
        sql`exists (select 1 from ${result} where ${result.checkRunId} = ${checkRun.id})`,
      ),
    )
    .orderBy(desc(checkRun.createdAt))
    .limit(limit)
  return rows.reverse()
}

/** The pass rate of each of the last `limit` runs that checked every item, oldest first. */
export async function passRateByRun(db: Db, businessId: string, limit = 30): Promise<RunPoint[]> {
  const runs = await fullRuns(db, businessId, limit)
  if (!runs.length) return []
  const rows = await db
    .select({ run: result.checkRunId, state: result.state, n: count() })
    .from(result)
    .where(
      inArray(
        result.checkRunId,
        runs.map(run => run.id),
      ),
    )
    .groupBy(result.checkRunId, result.state)
  return runs.flatMap(run => {
    const counts = { pass: 0, fail: 0, error: 0, na: 0 }
    for (const row of rows) if (row.run === run.id) counts[row.state] = row.n
    return point(run.id, run.at, counts)
  })
}

/** The same per asset, by name: each asset's pass rate in the runs that checked it. */
export async function trendsByAsset(db: Db, businessId: string, limit = 30): Promise<AssetTrend[]> {
  const [runs, assets] = await Promise.all([
    fullRuns(db, businessId, limit),
    db.select({ id: asset.id, slug: asset.slug, name: asset.name }).from(asset).where(eq(asset.businessId, businessId)).orderBy(asset.name),
  ])
  const rows = runs.length
    ? await db
        .select({ run: result.checkRunId, asset: result.assetId, state: result.state, n: count() })
        .from(result)
        .where(
          inArray(
            result.checkRunId,
            runs.map(run => run.id),
          ),
        )
        .groupBy(result.checkRunId, result.assetId, result.state)
    : []
  return assets.map(row => ({
    slug: row.slug,
    name: row.name,
    series: runs.flatMap(run => {
      const mine = rows.filter(r => r.run === run.id && r.asset === row.id)
      if (!mine.length) return []
      const counts = { pass: 0, fail: 0, error: 0, na: 0 }
      for (const r of mine) counts[r.state] = r.n
      return point(run.id, run.at, counts)
    }),
  }))
}

/** The cells failing now, the one failing longest first, but the waived ones. */
export async function failingLongest(db: Db, businessId: string, waivers: Waived = [], limit = 20): Promise<FailingCell[]> {
  const rows = await db
    .select({ assetId: asset.id, assetSlug: asset.slug, assetName: asset.name, item: cell.item, since: cell.failingSince })
    .from(cell)
    .innerJoin(asset, eq(asset.id, cell.assetId))
    .where(and(eq(asset.businessId, businessId), eq(cell.state, 'fail'), isNotNull(cell.failingSince)))
    .orderBy(asc(cell.failingSince), asset.name, cell.item)
  const failing = rows.filter(row => !waived(waivers, row.assetSlug, row.item)).slice(0, limit)
  if (!failing.length) return []
  const streaks = await db
    .select({ assetId: result.assetId, item: result.item, n: count() })
    .from(result)
    .innerJoin(cell, and(eq(cell.assetId, result.assetId), eq(cell.item, result.item)))
    .where(
      and(
        inArray(
          result.assetId,
          failing.map(row => row.assetId),
        ),
        eq(result.state, 'fail'),
        gte(result.checkedAt, cell.failingSince),
      ),
    )
    .groupBy(result.assetId, result.item)
  return failing.map(({ assetId, since, ...row }) => ({
    ...row,
    since: since!,
    streak: streaks.find(s => s.assetId === assetId && s.item === row.item)?.n ?? 0,
  }))
}

/**
 * The cells whose state changed from one result to the next in the last `sinceDays` days, newest first, but the
 * waived ones. The result before the window counts as the one before: a cell that passed a month ago and fails today
 * regressed today.
 */
export async function flips(db: Db, businessId: string, waivers: Waived = [], sinceDays = 14, now = new Date(), limit = 50): Promise<Flip[]> {
  const ordered = db
    .select({
      assetId: result.assetId,
      item: result.item,
      state: result.state,
      checkedAt: result.checkedAt,
      runId: result.checkRunId,
      previous: sql<string | null>`lag(${result.state}) over (partition by ${result.assetId}, ${result.item} order by ${result.checkedAt}, ${result.id})`.as(
        'previous',
      ),
    })
    .from(result)
    .innerJoin(asset, eq(asset.id, result.assetId))
    // Errors and not-applicable say nothing about the standard either way.
    .where(and(eq(asset.businessId, businessId), ne(result.state, 'error'), ne(result.state, 'na')))
    .as('ordered')
  const rows = await db
    .select({
      assetSlug: asset.slug,
      assetName: asset.name,
      item: ordered.item,
      state: ordered.state,
      at: ordered.checkedAt,
      runId: ordered.runId,
    })
    .from(ordered)
    .innerJoin(asset, eq(asset.id, ordered.assetId))
    .where(and(gte(ordered.checkedAt, new Date(now.getTime() - sinceDays * DAY)), sql`${ordered.previous} <> ${ordered.state}`))
    .orderBy(desc(ordered.checkedAt))
  return rows
    .filter(row => !waived(waivers, row.assetSlug, row.item))
    .slice(0, limit)
    .map(({ state, at, ...row }) => ({ ...row, kind: state === 'fail' ? 'regression' : 'fix', at: new Date(at) }))
}

/** The latest rate and its change from the run before, in points; no change until there are two runs. */
export function latestOf(series: RunPoint[]): { rate: number; change?: number } | undefined {
  const last = series.at(-1)
  if (!last) return undefined
  const before = series.at(-2)
  return { rate: last.rate, ...(before ? { change: Math.round(last.rate * 100) - Math.round(before.rate * 100) } : {}) }
}

/** Whole days from `since` to `now`: 0 within the first day. */
export const daysBetween = (since: Date, now: Date) => Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY))
