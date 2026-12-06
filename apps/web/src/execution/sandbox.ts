// Runs the unchanged standards CLI in a Vercel Sandbox, booted from the snapshot scripts/sandbox-snapshot.ts builds.
// Functions only orchestrate: no check code runs in them. The SDK loads only when a run starts: it needs Node's undici,
// which Bun replaces, so tests under Bun import the pure helpers below without it.
import type { CheckRequest, Executor } from './executor.ts'

/** Where the snapshot keeps the engine, and where a run writes its workspace. */
export const ENGINE_DIR = '/opt/just-standards'
export const WORKSPACE_DIR = '/vercel/sandbox/workspace'

/** The sandbox reaches the public internet only: no private, loopback, link-local (cloud metadata) or CGNAT ranges. */
export const NETWORK_POLICY = {
  allow: ['*'],
  subnets: {
    deny: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16', '100.64.0.0/10', '0.0.0.0/8', 'fc00::/7', 'fe80::/10', '::1/128'],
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
  /** A Vercel token, team and project. Left out on Vercel (OIDC), or when VERCEL_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID are set. */
  credentials?: { token: string; teamId: string; projectId: string }
}

/** The workspace a run writes: one business with the request's assets, as YAML the engine's schema reads (JSON is YAML). */
export function workspaceFiles(request: CheckRequest): { path: string; content: string }[] {
  const { business, assets } = request
  const yml = {
    id: business.id,
    name: business.name,
    packs: business.packs,
    assets: assets.map(({ id, kind, url, repo }) => ({ id, kind, ...(url ? { url } : {}), ...(repo ? { repo } : {}) })),
  }
  return [{ path: `businesses/${business.id}.yml`, content: `${JSON.stringify(yml, null, 2)}\n` }]
}

/**
 * The `standards check` invocations for a request: one for every item, or one per item, since the CLI takes a
 * single `--item`.
 */
export function checkCommands(request: CheckRequest): string[][] {
  const base = [`${ENGINE_DIR}/engine/cli/standards.ts`, 'check', request.business.id, '--json']
  return request.items?.length ? request.items.map(item => [...base, '--item', item]) : [base]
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
    const { snapshotId, timeoutMs = 15 * 60_000, vcpus, credentials, chromium } = this.options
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

      let exitCode = 0
      let stderr = ''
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
