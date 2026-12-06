// Where checks run: an Executor takes a check request and streams the engine's NDJSON lines back.

export interface CheckAsset {
  id: string
  kind: 'website' | 'repo'
  url?: string
  repo?: string
}

/** An item an asset skips: the engine's waiver, here for items switched off for one asset. */
export interface CheckWaiver {
  item: string
  /** Every asset when absent. */
  asset?: string
  reason: string
  /** The last day it holds, an ISO date. */
  until?: string
}

/** A pack source the run's packs come from: cloned at its commit before the checks, with its token if private. */
export interface CheckSource {
  /** The engine's source id: the pack source row's. */
  id: string
  repo: string
  sha: string
  /** Reads the private repo, for the clone only; never handed to check code. */
  token?: string
}

export interface CheckRequest {
  runId: string
  business: { id: string; name: string; packs: string[]; waivers?: CheckWaiver[] }
  sources?: CheckSource[]
  /** The cells the run fills (asset × item, at the item's version), for an executor that doesn't load packs: the fake. */
  expected?: { asset: string; item: string; version: number }[]
  assets: CheckAsset[]
  /** `pack/item`; all the business's items when absent. */
  items?: string[]
  /** Asset ids to check; every asset when absent (a re-check of one cell names one). */
  onlyAssets?: string[]
  /** A read-only installation token for the run's repos; absent when a pack source of the run isn't trusted. */
  githubToken?: string
}

export interface Executor {
  /** Runs the checks and calls onLine for each NDJSON line standards prints, in order. Resolves when the CLI exits. */
  run(request: CheckRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal): Promise<{ exitCode: number; stderr: string }>
}
