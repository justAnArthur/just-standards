// Where checks run: an Executor takes a check request and streams the engine's NDJSON lines back.

export interface CheckAsset {
  id: string
  kind: 'website' | 'repo'
  url?: string
  repo?: string
  /** A repo's app folder in a monorepo (`frontend/apps/www`), relative to its root: the checkout's path points there. */
  appDir?: string
  /**
   * A website's firewall bypass secret, unsealed: set only on the one website a request checks (`onlyAssets`), and only
   * the engine's process gets it, for requests to that site's own origin.
   */
  checkBypass?: string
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
  /**
   * The followed items whose check reads the repo's git history (`history: true` in their item.yml), as `pack/item`:
   * a repo asset checked for one is cloned with all its history, any other shallow.
   */
  historyItems: string[]
  /** `pack/item`; all the business's items when absent. */
  items?: string[]
  /** Asset ids to check; every asset when absent (a re-check of one cell names one). */
  onlyAssets?: string[]
  /** A read-only installation token for the run's repos; absent when a pack source of the run isn't trusted. */
  githubToken?: string
  /** The run's pack sources not marked trusted, as `owner/name`: why it has no `githubToken`, told in its setup log. */
  untrustedSources?: string[]
  /**
   * An installation token that reads only packages, of every repo the installation grants: a private npm package on
   * GitHub Packages is read with its own repo's access (`@utegsk/ui` from utegsk/ui), which `githubToken` doesn't
   * cover. Absent with `githubToken`, or where the GitHub App has no Packages: read.
   */
  packagesToken?: string
  /** What `prepare` made for this asset: its checks start from there, with nothing to set up. */
  prepared?: Prepared
}

/** An asset set up once for all its batches: the engine at its commit, the pack sources, its repo cloned and installed. */
export interface Prepared {
  /** Where batches start from: the executor's own id (a sandbox snapshot). */
  base: string
  /** The repo assets cloned in it: their checkout is a local path. */
  checkouts: string[]
  /** What setting up said that a person should know (a clone or an install that failed), for the run's log. */
  notes: string
}

/** An anonymous scan of one URL: `standards scan <url> --json --stream`, every anonymous item of the bundled packs. */
export interface ScanRequest {
  /** Names the sandbox (its tag); never the scan's link. */
  runId: string
  /** A URL the private-address guard accepted. */
  url: string
  /** What the scan's AI-judged items may spend, USD, reserved from the day's budget: 0 pauses them. */
  aiUsd: number
}

export interface Executor {
  /** Runs the checks and calls onLine for each NDJSON line standards prints, in order. Resolves when the CLI exits. */
  run(request: CheckRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal): Promise<{ exitCode: number; stderr: string }>
  /**
   * Sets an asset up once (engine, pack sources, its checkout and dependencies), for several `run`s of its items to start
   * from. Absent where there is nothing to set up (the fake).
   */
  prepare?(request: CheckRequest, signal?: AbortSignal): Promise<Prepared>
  /**
   * Scans a URL: calls onLine for each NDJSON line `standards scan --json --stream` prints, each result first, the v1
   * result contract last. Resolves when the CLI exits. Absent where scans don't run.
   */
  scan?(request: ScanRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal): Promise<{ exitCode: number; stderr: string }>
  /** Throws away what `prepare` made; never throws. */
  release?(prepared: Prepared): Promise<void>
}
