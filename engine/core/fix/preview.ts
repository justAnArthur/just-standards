import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { type AiBudget, alias, authorize, type Cell, CHECK_HEADER, cellsOf, checkCell, checkedSite, headersFor, inRun, resultFor } from '../checks/index.ts'
import { ghBin, run } from '../shell/index.ts'
import { type Business, type Preview, resolveKey, type RunRecord, secretOf, type Workspace } from '../workspace/index.ts'

const BYPASS_HEADER = 'x-vercel-protection-bypass'

async function api<T>(path: string): Promise<T | undefined> {
  const answered = await run([ghBin(), 'api', path])
  if (!answered.ok) return undefined
  try {
    return JSON.parse(answered.stdout) as T
  } catch {
    return undefined
  }
}

/** The URL of the newest successful deployment of `sha`, from the GitHub deployments Vercel, Netlify and others report. */
export async function previewUrl(repo: string, sha: string) {
  const deployments = (await api<{ id: number }[]>(`repos/${repo}/deployments?sha=${sha}`)) ?? []
  for (const deployment of deployments) {
    const statuses = (await api<{ state: string; environment_url?: string }[]>(`repos/${repo}/deployments/${deployment.id}/statuses`)) ?? []
    const live = statuses.find(status => status.state === 'success' && status.environment_url)
    if (live) return live.environment_url
  }
  return undefined
}

/** A protected deployment answers 401, or redirects to Vercel's sign-in. */
async function isProtected(url: string, headers: Record<string, string>) {
  try {
    const response = await fetch(url, { redirect: 'manual', headers, signal: AbortSignal.timeout(20_000) })
    await response.body?.cancel()
    const location = response.headers.get('location') ?? ''
    return response.status === 401 || response.status === 403 || /vercel\.com\/(sso-api|login)/.test(location)
  } catch {
    return false
  }
}

/** Production's deployments: GitHub Pages reports `production_environment: false`, so its name counts too. */
const isProduction = (d: { environment: string; production_environment?: boolean }) =>
  !!d.production_environment || /production|github-pages/i.test(d.environment)

/** Whether the repo has ever deployed a preview: one that only deploys production (GitHub Pages) has none to wait for. */
export async function hasPreviews(repo: string) {
  const deployments = (await api<{ environment: string; production_environment?: boolean }[]>(`repos/${repo}/deployments?per_page=30`)) ?? []
  return deployments.some(d => !isProduction(d))
}

/**
 * Checks the run's items on its PR's head commit `sha`. A site's items are read from the preview deployment, which
 * stands in for production (see `alias`); a repo's items from the run's worktree, which holds the PR's branch. Items only
 * production can show are skipped. One run: a re-check reads the preview anew, at the same address or another.
 */
export function checkPreview(ws: Workspace, record: RunRecord, sha: string, judges?: AiBudget): Promise<Preview> {
  return inRun(() => lookAtPreview(ws, record, sha, judges))
}

const GONE = "after the change the files no longer show that this check applies: package.json can't be read, or the framework is gone from it"

async function lookAtPreview(ws: Workspace, record: RunRecord, sha: string, judges?: AiBudget): Promise<Preview> {
  const checked_at = new Date().toISOString()
  const business = businessOf(ws, record)
  const asset = business?.assets.find(a => a.id === record.asset)
  if (!business || !asset?.repo) return { sha, checked_at, results: [], note: `${record.business}/${record.asset} is gone, or has no repo` }

  const all = cellsOfRun(ws, record)
  const applying = new Set(
    cellsOf(business, ws)
      .filter(cell => cell.asset.id === asset.id)
      .map(cell => cell.item.key),
  )
  const cells = all.filter(cell => cell.item.preview)
  const skipped = all.filter(cell => !cell.item.preview).map(cell => cell.item.key)
  const base = { sha, checked_at, ...(skipped.length ? { skipped } : {}) }
  if (cells.length === 0) return { ...base, results: [], note: 'only production can show these: they are checked after the merge' }
  const check = (cells: Cell[], url = asset.url) =>
    Promise.all(
      cells.map(async cell =>
        applying.has(cell.item.key)
          ? checkCell(business, { asset: { ...asset, url }, item: cell.item }, ws.dir, undefined, judges)
          : // it did when the run started: a change that hides what is checked has not mended it
            resultFor(business, cell, { state: 'error', reason: 'prerequisite', evidence: GONE }, 0),
      ),
    )

  // An item that reads the code is checked in the worktree, whether or not the asset is also served somewhere.
  const code = await check(cells.filter(cell => readsCode(cell.item)))
  const site = cells.filter(cell => !readsCode(cell.item))
  if (site.length === 0) return { ...base, results: code }
  if (!asset.url) return { ...base, results: [...code, ...(await check(site))] }
  const url = await previewUrl(asset.repo, sha)
  if (!url) return { ...base, results: code, note: `no preview deployment of ${sha.slice(0, 7)} yet` }
  const headers: Record<string, string> = asset.vercel_bypass ? { [BYPASS_HEADER]: await secretOf(ws.dir, asset.vercel_bypass) } : {}
  // the preview is the checked site now: its firewall's bypass rule sees CHECK_HEADER, when the asset names a check_bypass
  checkedSite(url, asset.check_bypass ? await secretOf(ws.dir, asset.check_bypass) : undefined)
  const token = headersFor(url)?.[CHECK_HEADER]
  if (await isProtected(url, { ...(token ? { [CHECK_HEADER]: token } : {}), ...headers })) {
    const note = asset.vercel_bypass
      ? `${url} still asks to sign in: check the ${asset.vercel_bypass} secret`
      : `${url} is protected: set vercel_bypass on ${asset.id} to a secret holding the project's Protection Bypass for Automation`
    return { ...base, url, results: code, note }
  }
  if (asset.vercel_bypass) authorize(url, headers)
  // The preview's links, canonicals and sitemap name production URLs: read them from the preview.
  const unalias = alias(asset.url, url)
  try {
    return { ...base, url, results: [...code, ...(await check(site, new URL(new URL(asset.url).pathname, url).href))] }
  } finally {
    unalias()
  }
}

/** The business with one asset's files at `path`: which items apply to it, and what they say, is read there. */
export const placedAt = (business: Business, assetId: string, path: string): Business => ({
  ...business,
  assets: business.assets.map(asset => (asset.id === assetId ? { ...asset, path } : asset)),
})

/** The run's business with its asset where the run changed it, as long as that is there. */
function businessOf(ws: Workspace, record: RunRecord): Business | undefined {
  const business = ws.businesses.find(b => b.id === record.business)
  return business && existsSync(record.worktree) ? placedAt(business, record.asset, join(record.worktree, record.app_dir ?? '')) : business
}

/** The run's items on its asset: those it was started for, also where its files no longer show their framework. */
export function cellsOfRun(ws: Workspace, record: RunRecord): Cell[] {
  const business = businessOf(ws, record)
  // a record written before an item moved names it by its old key
  const items = record.items.map(key => resolveKey(ws, key))
  return business ? cellsOf(business, ws, { anyStack: true }).filter(cell => cell.asset.id === record.asset && items.includes(cell.item.key)) : []
}

/** Whether any of the run's items is read from its preview deployment. */
export const readsSite = (ws: Workspace, record: RunRecord) => cellsOfRun(ws, record).some(cell => cell.item.preview && !readsCode(cell.item))

/** An item that reads the repo (AGENTS.md, a lockfile, CI config), not the served site: the PR's worktree shows it. */
const readsCode = (item: Cell['item']) => item.scope === 'repo' || item.check.kind === 'repo'
