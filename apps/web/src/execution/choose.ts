// Which executor this deployment uses, and the installation token a run gets.
import { type Env, isProduction } from '../env/index.ts'
import { type GithubApi, GithubError } from '../github/index.ts'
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
    region: e.SANDBOX_REGION,
    ...(timeoutMs ? { timeoutMs } : {}),
    ...(e.SANDBOX_CHROMIUM ? { chromium: e.SANDBOX_CHROMIUM } : {}),
    ...(e.VERCEL_GIT_COMMIT_SHA ? { engineRef: e.VERCEL_GIT_COMMIT_SHA } : {}),
    ...(e.PSI_KEY ? { psiKey: e.PSI_KEY } : {}),
    ...(e.GH_PACKAGES_TOKEN ? { packagesToken: e.GH_PACKAGES_TOKEN } : {}),
    ...(e.CHECK_BYPASS_TOKEN ? { checkBypassToken: e.CHECK_BYPASS_TOKEN } : {}),
    ...(e.CLAUDE_CODE_OAUTH_TOKEN || e.ANTHROPIC_API_KEY
      ? {
          claude: {
            ...(e.CLAUDE_CODE_OAUTH_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN: e.CLAUDE_CODE_OAUTH_TOKEN } : {}),
            ...(e.ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY: e.ANTHROPIC_API_KEY } : {}),
          },
        }
      : {}),
  })
}

const READ = { contents: 'read', metadata: 'read' } as const

/**
 * The run's tokens, each for an hour: one that can only read the run's repos (contents and metadata), and `packages`,
 * one that can only read packages, of every repo the installation grants. A private npm package is read with its own
 * repo's access, so a token narrowed to the run's repos can't install `@utegsk/ui` from utegsk/ui. An installation that
 * hasn't granted Packages: read refuses that token (422): there is none, and the install and deps-current say why.
 */
export const readToken = (api: GithubApi) =>
  Object.assign((installationId: number, repoIds: number[]) => api.installationToken(installationId, { repositoryIds: repoIds, permissions: READ }), {
    packages: async (installationId: number) => {
      try {
        return await api.installationToken(installationId, { permissions: { packages: 'read' } })
      } catch (error) {
        if (!(error instanceof GithubError) || error.status !== 422) throw error
        return undefined
      }
    },
  })
