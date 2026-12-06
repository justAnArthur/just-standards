// Where checks run: an Executor takes a check request and streams the engine's NDJSON lines back.

export interface CheckAsset {
  id: string
  kind: 'website' | 'repo'
  url?: string
  repo?: string
}

export interface CheckRequest {
  runId: string
  business: { id: string; name: string; packs: string[] }
  assets: CheckAsset[]
  /** `pack/item`; all the business's items when absent. */
  items?: string[]
  /** A read-only installation token for the run's repos; absent for untrusted code. */
  githubToken?: string
}

export interface Executor {
  /** Runs the checks and calls onLine for each NDJSON line standards prints, in order. Resolves when the CLI exits. */
  run(request: CheckRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal): Promise<{ exitCode: number; stderr: string }>
}
