import { dirname, join } from 'node:path'

/** Where a run keeps everything it makes, removed when it ends: one folder directly in `checks`, whatever the app calls the run. */
export function runFolder(dataDir: string, runId: string): string {
  const all = join(dataDir, 'checks')
  const folder = join(all, runId)
  if (!/^[\w-]{1,80}$/.test(runId) || dirname(folder) !== all) throw new Error(`a run can’t be called ${JSON.stringify(runId)}`)
  return folder
}
