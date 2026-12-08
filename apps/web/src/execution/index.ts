// Where checks run: the Executor interface, its sandbox and fake implementations, and a check run's life.
export { executorFor, executorKind, readToken } from './choose.ts'
export type { CheckAsset, CheckRequest, Executor, Prepared } from './executor.ts'
export { FakeExecutor, fakeState } from './fake.ts'
export {
  type AssetOutcome,
  type AssetPlan,
  beginCheckRun,
  checkRunAsset,
  executeCheckRun,
  failRun,
  failStale,
  finishCheckRun,
  prepareRunAsset,
  RunInProgress,
  requestFor,
  runScope,
  type ScopedRun,
  STALE_MS,
  startCheckRun,
  startCheckRuns,
  stepBudgetMs,
} from './runs.ts'
export { SandboxExecutor } from './sandbox.ts'
export { checkRunWorkflow } from './workflow.ts'
export { cronRefusal, type NightlyOutcome, nightlyRuns, startNightlyRun } from './nightly.ts'
export { type CheckRunDetail, type CheckRunSummary, checkRunOf, checkRunsOf } from './history.ts'
