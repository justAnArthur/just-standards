// Results: append-only check results, the cell each one moves, and the grid they make: one business's, or every one's.
export { type CellNow, nextCell, parseResult, type ResultLine, type ResultState } from './cells.ts'
export { failingSinceOf, type Grid, type GridStandards, gridOf, historyOf, NOT_APPLICABLE } from './grid.ts'
export { ingestLine } from './ingest.ts'
export { runProgress } from './progress.ts'
export { type BusinessRow, type Dashboard, dashboardOf, isLive, joinedAsset, shownOf, splitAsset } from './dashboard.ts'
export { type Group, type GroupAsset, groupOf, groupsOf } from './groups.ts'
export {
  type AssetTrend,
  daysBetween,
  type FailingCell,
  type Flip,
  failingLongest,
  flips,
  latestOf,
  passRateByRun,
  type RunPoint,
  trendsByAsset,
  type Waived,
} from './trends.ts'
