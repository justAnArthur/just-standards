// Which executor this deployment uses, and the installation token a run gets.
import { type Env, isProduction } from '../env/index.ts'
import type { GithubApi } from '../github/index.ts'
import type { Executor } from './executor.ts'
import { FakeExecutor } from './fake.ts'
import { SandboxExecutor } from './sandbox.ts'

export function executorKind(e: Env): 'sandbox' | 'fake' {
  if (e.CHECK_EXECUTOR) return e.CHECK_EXECUTOR
  if (e.SANDBOX_SNAPSHOT_ID || isProduction(e)) return 'sandbox'
  return 'fake'
}

/** `timeoutMs`: how long a sandbox may live before it stops itself. */
export function executorFor(kind: 'sandbox' | 'fake', e: Env, { timeoutMs }: { timeoutMs?: number } = {}): Executor {
  if (kind === 'fake') {
    if (isProduction(e)) throw new Error('production never makes results up: set SANDBOX_SNAPSHOT_ID')
    return new FakeExecutor(e.FAKE_EXECUTOR_DELAY_MS)
  }
  if (!e.SANDBOX_SNAPSHOT_ID) throw new Error('checks run in Vercel Sandbox: set SANDBOX_SNAPSHOT_ID (node scripts/sandbox-snapshot.ts)')
  return new SandboxExecutor({
    snapshotId: e.SANDBOX_SNAPSHOT_ID,
    ...(timeoutMs ? { timeoutMs } : {}),
    ...(e.SANDBOX_CHROMIUM ? { chromium: e.SANDBOX_CHROMIUM } : {}),
    ...(e.VERCEL_GIT_COMMIT_SHA ? { engineRef: e.VERCEL_GIT_COMMIT_SHA } : {}),
  })
}

/** A token that can only read the run's repos (contents and metadata), for an hour. */
export const readToken = (api: GithubApi) => (installationId: number, repoIds: number[]) =>
  api.installationToken(installationId, { repositoryIds: repoIds, permissions: { contents: 'read', metadata: 'read' } })
