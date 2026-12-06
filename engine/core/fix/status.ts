// What a cell's state means once fix runs are reviewed (docs/rework, part 2.3): `pass` only when the check passes and
// the change that made it pass was accepted by the reviewer (or no fix run touched it).
import { type CellStatus, statusOf } from '../checks/index.ts'
import { type Business, resolveKey, type RunRecord, type Workspace } from '../workspace/index.ts'
import { listRuns } from './runs.ts'

/** The newest run of each cell, by `asset:item` (old keys in a record resolved). */
function latestRuns(ws: Workspace, runs: RunRecord[]) {
  const latest = new Map<string, RunRecord>()
  // newest first: the first run seen for a cell is its latest
  for (const run of runs) {
    for (const key of run.items.map(item => resolveKey(ws, item))) {
      const cell = `${run.asset}:${key}`
      if (!latest.has(cell)) latest.set(cell, run)
    }
  }
  return latest
}

/**
 * The cells' states with their fix runs read in:
 * - `pass-unreviewed`: the check passes, but the merged change that made it pass was never accepted by a reviewer
 *   (a run from before reviews, or one whose reviewer gave no verdict);
 * - `proposal`: the latest run filed a proposal for a person (a `fix: propose` item, another layer's fix, or two rejects);
 * - `rejected`: the latest run's change was rejected, and the cell doesn't pass.
 * Only `pass` counts as passing.
 */
export async function reviewedStatus(ws: Workspace, business: Business): Promise<(CellStatus & { run?: string })[]> {
  const cells = await statusOf(ws, business)
  const latest = latestRuns(ws, await listRuns(ws, [business.id]))
  return cells.map(cell => {
    const run = latest.get(`${cell.asset}:${cell.item}`)
    if (!run || cell.state === 'waived' || cell.state === 'na') return cell
    const withRun = { ...cell, run: run.id }
    if (cell.state === 'pass') {
      const merged = run.pr?.state === 'merged'
      return merged && run.outcome !== 'accepted' ? { ...withRun, state: 'pass-unreviewed' } : cell
    }
    // a cell that failed, erred or went stale since: its open run says what is happening to it
    if (!['fail', 'error', 'stale'].includes(cell.state)) return cell
    if (run.outcome === 'proposal' && run.state === 'done') return { ...withRun, state: 'proposal' }
    if (run.outcome === 'rejected') return { ...withRun, state: 'rejected' }
    return cell
  })
}
