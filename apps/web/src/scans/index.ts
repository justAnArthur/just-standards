// The free anonymous scan of a URL: starting one within the limits, its workflow, its result by link, the cleanup.
export { contractState, ScanResult } from './contract.ts'
export {
  claimScan,
  clientKey,
  expireScans,
  failScan,
  finishScan,
  hostKey,
  idOf,
  recordLine,
  RETENTION_DAYS,
  runScan,
  SCAN_STALE_MS,
  ScanRefused,
  type ScanState,
  type ScanView,
  scanOf,
  settleAi,
  type StartedScan,
  startScan,
  stopStale,
  take as takeLimit,
  type Tx,
  windowOf,
} from './scans.ts'
export { scanWorkflow } from './workflow.ts'
