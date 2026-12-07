// Runs the unchanged standards CLI in a Vercel Sandbox, booted from the snapshot scripts/sandbox-snapshot.ts builds.
// Functions only orchestrate: no check code runs in them. The SDK loads only when a run starts: it needs Node's undici,
// which Bun replaces, so tests under Bun import the pure helpers below without it.
import type { CheckRequest, Executor } from './executor.ts'

/** Where the snapshot keeps the engine, and where a run writes its workspace. */
export const ENGINE_DIR = '/opt/just-standards'
export const WORKSPACE_DIR = '/vercel/sandbox/workspace'

/**
 * The sandbox reaches the public internet only: no private, loopback, link-local (cloud metadata) or CGNAT ranges.
 * IPv4 only: the Sandbox API refuses IPv6 CIDRs ("Invalid CIDR \"fc00::/7\"", status 400), so listing them failed every run.
 */
export const NETWORK_POLICY = {
  allow: ['*'],
  subnets: {
    deny: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16', '100.64.0.0/10', '0.0.0.0/8'],
  },
}

/** The most stderr a run keeps: its tail, where the error usually is. */
const STDERR_MAX = 64 * 1024

export interface SandboxExecutorOptions {
  /** The snapshot with Bun, gh, Chromium and the engine (scripts/sandbox-snapshot.ts prints it). */
  snapshotId: string
  /** How long the sandbox may live, in ms; it stops itself after that. */
  timeoutMs?: number
  /** STANDARDS_CHROMIUM inside the sandbox: the Chromium binary the snapshot script printed. */
  chromium?: string
  vcpus?: number
  /**
   * The engine commit checks run with: this deployment's, so the engine knows every pack the app's catalog shows. The
   * snapshot's engine is moved to it when they differ.
   */
  engineRef?: string
  /** A Vercel token, team and project. Left out on Vercel (OIDC), or when VERCEL_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID are set. */
  credentials?: { token: string; teamId: string; projectId: string }
}

/** Where a run clones a pack source, inside the workspace. */
export const sourcePath = (id: string) => `.state/pack-sources/${id}`

/**
 * The workspace a run writes, as YAML the engine's schema reads (JSON is YAML): one business with the request's
 * assets, packs and waivers, and `packs.yml` pointing at the cloned pack sources.
 */
export function workspaceFiles(request: CheckRequest): { path: string; content: string }[] {
  const { business, assets, sources = [] } = request
  const yml = {
    id: business.id,
    name: business.name,
    packs: business.packs,
    assets: assets.map(({ id, kind, url, repo }) => ({ id, kind, ...(url ? { url } : {}), ...(repo ? { repo } : {}) })),
    ...(business.waivers?.length ? { waivers: business.waivers } : {}),
  }
  const files = [{ path: `businesses/${business.id}.yml`, content: `${JSON.stringify(yml, null, 2)}\n` }]
  if (sources.length)
    files.push({
      path: 'packs.yml',
      content: `${JSON.stringify(
        sources.map(({ id }) => ({ id, path: sourcePath(id) })),
        null,
        2,
      )}\n`,
    })
  return files
}

/**
 * The script that moves the snapshot's engine to `ref` when it is at another commit: the snapshot is built once, while
 * the app (and its catalog) follows main. Nothing to do, and nothing fetched, when they match.
 */
export function engineSyncScript(ref: string, dir = ENGINE_DIR): string {
  if (!/^[0-9a-f]{7,40}$/.test(ref)) throw new Error(`not a commit: ${ref}`)
  return `cd ${dir}
[ "$(git rev-parse HEAD)" = "${ref}" ] && exit 0
git fetch --quiet --depth 1 origin ${ref}
git -c advice.detachedHead=false checkout --quiet --force FETCH_HEAD
rm -rf apps && bun install --production`
}

/**
 * The git commands that put each pack source at its commit, before any check runs. A private source's token goes in
 * the clone's own header, so it isn't written to the clone's config, where check code could read it.
 */
export function sourceCommands(request: CheckRequest, root = WORKSPACE_DIR): { args: string[]; secret?: string }[] {
  return (request.sources ?? []).flatMap(source => {
    const dir = `${root}/${sourcePath(source.id)}`
    const auth = source.token ? ['-c', `http.extraHeader=AUTHORIZATION: basic ${Buffer.from(`x-access-token:${source.token}`).toString('base64')}`] : []
    return [
      { args: [...auth, 'clone', '--quiet', '--no-checkout', `https://github.com/${source.repo}.git`, dir], ...(source.token ? { secret: source.token } : {}) },
      { args: ['-C', dir, 'checkout', '--quiet', '--detach', source.sha] },
    ]
  })
}

/**
 * The `standards check` invocations for a request: one for every item, or one per named item and asset, since the
 * CLI takes a single `--item` and `--asset`.
 */
export function checkCommands(request: CheckRequest): string[][] {
  const base = [`${ENGINE_DIR}/engine/cli/standards.ts`, 'check', request.business.id, '--json']
  const items: (string | undefined)[] = request.items?.length ? request.items : [undefined]
  const assets: (string | undefined)[] = request.onlyAssets?.length ? request.onlyAssets : [undefined]
  // The CLI takes one --item and one --asset: a run of several is several invocations.
  return items.flatMap(item => assets.map(asset => [...base, ...(item ? ['--item', item] : []), ...(asset ? ['--asset', asset] : [])]))
}

/** Splits a stream of text chunks into lines, whatever the chunk boundaries; empty lines are dropped. */
export function lineSplitter() {
  let rest = ''
  const complete = (text: string) =>
    text
      .split('\n')
      .map(line => line.replace(/\r$/, ''))
      .filter(line => line !== '')
  return {
    /** The lines this chunk completes. */
    push(chunk: string): string[] {
      const text = rest + chunk
      const end = text.lastIndexOf('\n')
      if (end === -1) {
        rest = text
        return []
      }
      rest = text.slice(end + 1)
      return complete(text.slice(0, end))
    },
    /** What was left without a final newline. */
    end(): string[] {
      const last = rest
      rest = ''
      return complete(last)
    },
  }
}

/** Runs checks in a fresh sandbox per request, and always stops it. */
export class SandboxExecutor implements Executor {
  constructor(private readonly options: SandboxExecutorOptions) {}

  async run(request: CheckRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const { snapshotId, timeoutMs = 15 * 60_000, vcpus, credentials, chromium, engineRef } = this.options
    const { Sandbox } = await import('@vercel/sandbox')
    const sandbox = await Sandbox.create({
      source: { type: 'snapshot', snapshotId },
      timeout: timeoutMs,
      ...(vcpus ? { resources: { vcpus } } : {}),
      tags: { run: request.runId },
      // One run, one throwaway sandbox: nothing to resume, so no filesystem snapshot when it stops.
      persistent: false,
      networkPolicy: NETWORK_POLICY,
      signal,
      ...credentials,
    })

    let stopped: Promise<unknown> | undefined
    const stop = () =>
      (stopped ??= sandbox
        .stop()
        .catch(() => undefined)
        .then(() => sandbox.delete())
        .catch(() => undefined))
    signal?.addEventListener('abort', stop, { once: true })
    try {
      await sandbox.fs.mkdir(`${WORKSPACE_DIR}/businesses`, { recursive: true, signal })
      const files = workspaceFiles(request).map(({ path, content }) => ({ path: `${WORKSPACE_DIR}/${path}`, content }))
      await sandbox.writeFiles(files, { signal })

      const env: Record<string, string> = { STANDARDS_WORKSPACE: WORKSPACE_DIR, PLAYWRIGHT_BROWSERS_PATH: '/opt/ms-playwright' }
      if (chromium) env.STANDARDS_CHROMIUM = chromium
      if (request.githubToken) env.GH_TOKEN = request.githubToken

      if (engineRef) {
        const synced = await sandbox.runCommand({ cmd: 'bash', args: ['-euo', 'pipefail', '-c', engineSyncScript(engineRef)], signal })
        if (synced.exitCode !== 0) {
          const said = await synced.stderr({ signal }).catch(() => '')
          return { exitCode: synced.exitCode, stderr: `couldn't move the engine to ${engineRef.slice(0, 7)}: ${said}`.slice(-STDERR_MAX) }
        }
      }

      let exitCode = 0
      let stderr = ''
      for (const { args, secret } of sourceCommands(request)) {
        const done = await sandbox.runCommand({ cmd: 'git', args, cwd: WORKSPACE_DIR, signal })
        if (done.exitCode !== 0) {
          const said = (await done.stderr({ signal }).catch(() => '')).replaceAll(secret ?? '\u0000', '…')
          return { exitCode: done.exitCode, stderr: `couldn't get a pack source: ${said}`.slice(-STDERR_MAX) }
        }
      }
      for (const args of checkCommands(request)) {
        const command = await sandbox.runCommand({ cmd: 'bun', args, env, cwd: WORKSPACE_DIR, detached: true, signal })
        const lines = lineSplitter()
        for await (const log of command.logs({ signal })) {
          if (log.stream === 'stdout') for (const line of lines.push(log.data)) await onLine(line)
          else stderr = (stderr + log.data).slice(-STDERR_MAX)
        }
        for (const line of lines.end()) await onLine(line)
        const done = await command.wait({ signal })
        if (exitCode === 0) exitCode = done.exitCode
      }
      return { exitCode, stderr }
    } finally {
      signal?.removeEventListener('abort', stop)
      await stop()
    }
  }
}
