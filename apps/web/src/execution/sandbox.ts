// Runs the unchanged standards CLI in a Vercel Sandbox, booted from the snapshot scripts/sandbox-snapshot.ts builds.
// Functions only orchestrate: no check code runs in them. The SDK loads only when a run starts: it needs Node's undici,
// which Bun replaces, so tests under Bun import the pure helpers below without it.
import type { CheckAsset, CheckRequest, Executor, Prepared, ScanRequest } from './executor.ts'

/** Where the snapshot keeps the engine, and where a run writes its workspace. */
export const ENGINE_DIR = '/opt/just-standards'
export const WORKSPACE_DIR = '/vercel/sandbox/workspace'

/**
 * Where a run clones a repo asset: `.worktrees/std-<asset>`, the engine's name for a checkout of its own, so the repo's
 * linter and tsc run in place on the dependencies installed here, instead of in a second worktree with a second install.
 */
export const checkoutDir = (assetId: string) => `/vercel/sandbox/.worktrees/std-${assetId}`

/** Items that run the repo's linter and tsc on its installed dependencies: their asset's dependencies are installed. */
export const INSTALL_ITEMS = new Set(['code-quality/lint', 'code-quality/typecheck', 'code-quality/lint-rules'])

/** The longest an install may take while an asset is set up, in seconds: the rest of its step clones and snapshots. */
export const INSTALL_MAX_S = 140

/**
 * How long a prepared asset's snapshot is kept should its run never release it: a day, the shortest expiration Vercel
 * takes (0, never, is the only shorter value). A run releases it as soon as its batches are done.
 */
export const PREPARED_TTL_MS = 24 * 60 * 60_000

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

/** Where sandboxes boot when SANDBOX_REGION isn't set: the SDK's own default, where the snapshot has been built. */
export const DEFAULT_REGION = 'iad1'

/** The most stderr a run keeps: its tail, where the error usually is. */
const STDERR_MAX = 64 * 1024

export interface SandboxExecutorOptions {
  /** The snapshot with Bun, gh, Chromium and the engine (scripts/sandbox-snapshot.ts prints it). */
  snapshotId: string
  /** The region sandboxes boot in (SANDBOX_REGION): the snapshot's own, since a snapshot boots nowhere else. iad1 when unset. */
  region?: string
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
  /**
   * What `claude -p` (the AI checks' judge) signs in with in the sandbox: CLAUDE_CODE_OAUTH_TOKEN (from `claude
   * setup-token`) or ANTHROPIC_API_KEY. Given to the checks' process only; redacted from what the run keeps.
   */
  claude?: { CLAUDE_CODE_OAUTH_TOKEN?: string; ANTHROPIC_API_KEY?: string }
  /** The PageSpeed Insights key the speed checks read as PSI_KEY. */
  psiKey?: string
  /**
   * GH_PACKAGES_TOKEN: a classic PAT that reads GitHub Packages, used before the request's App packages token. It goes
   * to the install and the step that reads the private packages' latest versions, never to the checks.
   */
  packagesToken?: string
}

/**
 * The token GitHub Packages is read with (the install's NODE_AUTH_TOKEN, and the step before the checks that reads the
 * private packages' latest versions for deps-current): the deployment's PAT, else the run's App packages token. None for
 * a run without a repo token, one with a pack source that isn't trusted. Never in the checks' environment.
 */
export const packagesTokenOf = (request: CheckRequest, pat: string | undefined) => (request.githubToken ? (pat ?? request.packagesToken) : undefined)

/** Every occurrence of each secret in `text`, replaced. */
export const redact = (text: string, secrets: (string | undefined)[]) =>
  secrets.reduce<string>((out, secret) => (secret && secret.length >= 8 ? out.replaceAll(secret, '…') : out), text)

/**
 * The workspace secret a website's bypass secret is handed to the engine as (`check_bypass` on the asset), and the
 * variable the engine reads it from (its `secretVar`): in the engine process's environment, never in a file.
 */
export const CHECK_BYPASS_SECRET = 'check-bypass'
export const CHECK_BYPASS_VAR = 'STANDARDS_SECRET_CHECK_BYPASS'

/**
 * Where the latest versions of a checkout's private packages are written before the checks (`engine/cli/npm-latest.ts`,
 * the one step besides the install that holds the packages token), and deps-current reads them (STANDARDS_NPM_LATEST).
 */
export const NPM_LATEST = `${WORKSPACE_DIR}/.state/npm-latest.json`
/** The items that read the latest versions of a repo's dependencies: their asset's private ones are read before the checks. */
export const NPM_LATEST_ITEMS = new Set(['code-quality/deps-current'])

/**
 * The bypass secret this request's engine gets: the website's own, when the request checks that one website alone, from
 * a fresh sandbox where no repo was cloned or installed, so no repo's code ever runs beside it. Otherwise none.
 */
export function checkBypassOf(request: CheckRequest): string | undefined {
  const [only, ...more] = request.onlyAssets ?? []
  if (!only || more.length || request.prepared || checkoutPlan(request).length) return undefined
  const asset = request.assets.find(a => a.id === only)
  return asset?.kind === 'website' && asset.url ? asset.checkBypass : undefined
}

/** Where a run clones a pack source, inside the workspace. */
export const sourcePath = (id: string) => `.state/pack-sources/${id}`

/** The items a request checks on one asset: those it names, else every cell it expects of the asset. */
export function itemsOf(request: CheckRequest, assetId: string): string[] {
  if (request.items?.length) return request.items
  return [...new Set((request.expected ?? []).filter(cell => cell.asset === assetId).map(cell => cell.item))]
}

/** A repo asset to clone: where, whether with its whole history, and whether its dependencies are installed. */
export interface CheckoutPlan {
  asset: CheckAsset
  dir: string
  history: boolean
  install: boolean
}

/** The repo assets a request checks, each cloned once: fully when an item reads history, installed when one runs tsc. */
export function checkoutPlan(request: CheckRequest): CheckoutPlan[] {
  const only = new Set(request.onlyAssets ?? [])
  const readsHistory = new Set(request.historyItems)
  return request.assets
    .filter(asset => asset.kind === 'repo' && asset.repo && (!only.size || only.has(asset.id)))
    .map(asset => {
      const items = itemsOf(request, asset.id)
      return {
        asset,
        dir: checkoutDir(asset.id),
        history: items.some(item => readsHistory.has(item)),
        install: items.some(item => INSTALL_ITEMS.has(item)),
      }
    })
    .filter(plan => itemsOf(request, plan.asset.id).length > 0)
}

/** The local path the engine checks a cloned repo asset at: its checkout, or the app folder in it. */
export const assetPath = (asset: CheckAsset) => (asset.appDir ? `${checkoutDir(asset.id)}/${asset.appDir}` : checkoutDir(asset.id))

/**
 * The workspace a run writes, as YAML the engine's schema reads (JSON is YAML): one business with the request's
 * assets, packs and waivers, and `packs.yml` pointing at the cloned pack sources. A repo asset in `checkouts` was
 * cloned: its `path` is the clone, or the app folder in it.
 */
export function workspaceFiles(request: CheckRequest, checkouts: readonly string[] = []): { path: string; content: string }[] {
  const { business, assets, sources = [] } = request
  const cloned = new Set(checkouts)
  // the asset names its secret; the value is in the engine's environment only
  const bypassed = checkBypassOf(request) ? request.onlyAssets?.[0] : undefined
  const yml = {
    id: business.id,
    name: business.name,
    packs: business.packs,
    assets: assets.map(asset => {
      const { id, kind, url, repo } = asset
      return {
        id,
        kind,
        ...(url ? { url } : {}),
        ...(repo ? { repo } : {}),
        ...(cloned.has(id) ? { path: assetPath(asset) } : {}),
        ...(id === bypassed ? { check_bypass: CHECK_BYPASS_SECRET } : {}),
      }
    }),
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

/** git's `-c` for one command (before the subcommand, so never written to the clone's config): the token as a header. */
const authArgs = (token: string | undefined) =>
  token ? ['-c', `http.extraHeader=AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`] : []

/**
 * The git commands that put each pack source at its commit, before any check runs. A private source's token goes in
 * the clone's own header, so it isn't written to the clone's config, where check code could read it.
 */
export function sourceCommands(request: CheckRequest, root = WORKSPACE_DIR): { args: string[]; secret?: string }[] {
  return (request.sources ?? []).flatMap(source => {
    const dir = `${root}/${sourcePath(source.id)}`
    return [
      {
        args: [...authArgs(source.token), 'clone', '--quiet', '--no-checkout', `https://github.com/${source.repo}.git`, dir],
        ...(source.token ? { secret: source.token } : {}),
      },
      { args: ['-C', dir, 'checkout', '--quiet', '--detach', source.sha] },
    ]
  })
}

/**
 * The clone of a repo asset, with the run's read-only token in its header like a pack source's: its default branch at
 * depth 1, or every branch and tag with all their history for an item that reads history.
 */
export function cloneCommand(plan: CheckoutPlan, token: string | undefined): { args: string[]; secret?: string } {
  const depth = plan.history ? ['--no-single-branch'] : ['--depth', '1', '--no-tags']
  return {
    args: [...authArgs(token), 'clone', '--quiet', ...depth, `https://github.com/${plan.asset.repo}.git`, plan.dir],
    ...(token ? { secret: token } : {}),
  }
}

/**
 * Installs a checkout's dependencies as its lockfile pins them, with the repo's own package manager and its install
 * scripts off: from the nearest lockfile at or above the app's folder (a monorepo installs at its workspace root), for
 * at most `seconds`. A scope on GitHub Packages reads with NODE_AUTH_TOKEN through a user .npmrc that names the
 * variable, not the token, and is gone after. A failed install leaves no node_modules behind, so the check that needs
 * it says why itself.
 */
export function installScript(root: string, dir: string, seconds = INSTALL_MAX_S): string {
  const quote = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`
  return `root=${quote(root)}
cd ${quote(dir)}
lock=""
while :; do
  for file in bun.lock bun.lockb pnpm-lock.yaml yarn.lock package-lock.json; do
    if [ -f "$file" ]; then lock="$file"; break; fi
  done
  [ -n "$lock" ] && break
  if [ "$PWD" = "$root" ] || [ "$PWD" = / ]; then echo "no lockfile: no dependencies installed" >&2; exit 0; fi
  cd ..
done
if [ -n "\${NODE_AUTH_TOKEN:-}" ]; then
  printf '%s\\n' '//npm.pkg.github.com/:_authToken=\${NODE_AUTH_TOKEN}' > "$HOME/.npmrc"
  trap 'rm -f "$HOME/.npmrc"' EXIT
fi
export CI=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
launch() { if command -v "$1" >/dev/null 2>&1; then echo "$1"; elif command -v corepack >/dev/null 2>&1; then echo "corepack $1"; else echo "npx --yes $1"; fi; }
case "$lock" in
  bun.lock|bun.lockb) cmd="bun install --frozen-lockfile --ignore-scripts" ;;
  pnpm-lock.yaml) cmd="$(launch pnpm) install --frozen-lockfile --ignore-scripts" ;;
  yarn.lock)
    if grep -q '__metadata:' yarn.lock; then export YARN_ENABLE_SCRIPTS=false; cmd="$(launch yarn) install --immutable"
    else cmd="$(launch yarn) install --frozen-lockfile --ignore-scripts"; fi ;;
  package-lock.json) cmd="npm ci --ignore-scripts" ;;
esac
where="\${PWD#"$root"}"
if ! timeout ${seconds} $cmd > "\${TMPDIR:-/tmp}/install.log" 2>&1; then
  echo "\\\`$cmd\\\` in \${where:-the repo root} failed or took over ${seconds} s: $(tail -c 1200 "\${TMPDIR:-/tmp}/install.log")" >&2
  rm -rf node_modules
  exit 1
fi
echo "installed with \\\`$cmd\\\` in \${where:-the repo root}" >&2`
}

/**
 * What the setup log says first when the run has no GitHub token because a pack source isn't trusted, naming it: without
 * it a private repo neither clones nor reads on GitHub, and its checks say they couldn't check. Undefined otherwise.
 */
export function tokenNote(request: CheckRequest): string | undefined {
  const untrusted = request.untrustedSources ?? []
  if (request.githubToken || !untrusted.length) return undefined
  const named = untrusted.join(', ')
  return `this run has no GitHub token: it includes the untrusted pack source${untrusted.length > 1 ? 's' : ''} ${named}, so private repos are neither cloned nor read on GitHub. Mark ${untrusted.length > 1 ? 'them' : 'it'} trusted to check them.`
}

/** The setup log's line for a repo that didn't clone: with a token its checks read it on GitHub, without one they can't. */
export function cloneNote(plan: CheckoutPlan, request: CheckRequest, said: string): string {
  const then = request.githubToken
    ? 'so its checks read it on GitHub'
    : "and the run has no GitHub token to read it there either, so its checks that read it say they couldn't check"
  return `couldn't clone ${plan.asset.repo}, ${then}: ${said}`
}

/**
 * The `standards check` invocations for a request: one for every item, or one per named item and asset, since the
 * CLI takes a single `--item` and `--asset`.
 */
export function checkCommands(request: CheckRequest): string[][] {
  const base = [`${ENGINE_DIR}/engine/cli/standards.ts`, 'check', request.business.id, '--json']
  const items = (request.items ?? []).flatMap(item => ['--item', item])
  const assets: (string | undefined)[] = request.onlyAssets?.length ? request.onlyAssets : [undefined]
  // Every named item in one invocation, so items that share work (the linter and tsc) share it; one --asset each.
  return assets.map(asset => [...base, ...items, ...(asset ? ['--asset', asset] : [])])
}

/**
 * The environment of the engine's `standards check` process: the run's read-only repo token for gh, the judge's
 * sign-in, the PageSpeed key and, for a website checked alone, its bypass secret. Never the packages token: GitHub
 * Packages was read before the checks. The engine passes none of these on to a checked repo's code (`toolEnv`), nor its
 * engine-only ones to git or gh (`hostEnv`).
 */
export function checkEnv(request: CheckRequest, options: Pick<SandboxExecutorOptions, 'chromium' | 'claude' | 'psiKey'>): Record<string, string> {
  const { chromium, claude = {}, psiKey } = options
  const env: Record<string, string> = { STANDARDS_WORKSPACE: WORKSPACE_DIR, PLAYWRIGHT_BROWSERS_PATH: '/opt/ms-playwright', STANDARDS_NPM_LATEST: NPM_LATEST }
  if (chromium) env.STANDARDS_CHROMIUM = chromium
  if (request.githubToken) env.GH_TOKEN = request.githubToken
  if (claude.CLAUDE_CODE_OAUTH_TOKEN) env.CLAUDE_CODE_OAUTH_TOKEN = claude.CLAUDE_CODE_OAUTH_TOKEN
  if (claude.ANTHROPIC_API_KEY) env.ANTHROPIC_API_KEY = claude.ANTHROPIC_API_KEY
  if (psiKey) env.PSI_KEY = psiKey
  const bypass = checkBypassOf(request)
  if (bypass) env[CHECK_BYPASS_VAR] = bypass
  return env
}

/** The install's environment: the packages token, by every name a package manager reads it under, and nothing else of the run's. */
export const installEnv = (token: string | undefined): Record<string, string> =>
  token ? { NODE_AUTH_TOKEN: token, NPM_TOKEN: token, GITHUB_TOKEN: token } : {}

/** The engine step that reads the latest versions of a checkout's private packages into NPM_LATEST, with the packages token alone. */
export const npmLatestCommand = (plan: CheckoutPlan, token: string) => ({
  cmd: 'bun',
  args: [`${ENGINE_DIR}/engine/cli/npm-latest.ts`, plan.dir, NPM_LATEST],
  cwd: ENGINE_DIR,
  env: { NODE_AUTH_TOKEN: token },
})

/** Where a scan's engine records its AI spend inside the sandbox: empty in each fresh sandbox, so it spends its reservation only. */
export const SCAN_AI_LEDGER = '/tmp/standards-ai-ledger'

/** The engine's anonymous scan of a URL: each result on a line as it lands, then the v1 result contract. */
export const scanCommand = (url: string) => [`${ENGINE_DIR}/engine/cli/standards.ts`, 'scan', url, '--json', '--stream']

/**
 * The environment of a scan's engine: the browser, the PageSpeed key, and the AI budget it reserved (the engine pauses
 * the AI-judged items once it is spent). The judge signs in with the Anthropic API key alone, and only when the scan
 * may spend: a hosted run never uses a subscription's token (trust.md). No GitHub token: a scan reads no repo.
 */
export function scanEnv(request: ScanRequest, options: Pick<SandboxExecutorOptions, 'chromium' | 'claude' | 'psiKey'>): Record<string, string> {
  const { chromium, claude = {}, psiKey } = options
  const env: Record<string, string> = {
    PLAYWRIGHT_BROWSERS_PATH: '/opt/ms-playwright',
    STANDARDS_AI_DAILY_USD: String(request.aiUsd),
    STANDARDS_AI_LEDGER: SCAN_AI_LEDGER,
  }
  if (chromium) env.STANDARDS_CHROMIUM = chromium
  if (psiKey) env.PSI_KEY = psiKey
  if (request.aiUsd > 0 && claude.ANTHROPIC_API_KEY) env.ANTHROPIC_API_KEY = claude.ANTHROPIC_API_KEY
  return env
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

type Sandbox = import('@vercel/sandbox').Sandbox
type Command = import('@vercel/sandbox').Command

/** A detached command's stdout, line by line to onLine as it comes, then its exit code and the tail of its stderr. */
async function follow(command: Command, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal) {
  let stderr = ''
  const lines = lineSplitter()
  for await (const log of command.logs({ signal })) {
    if (log.stream === 'stdout') for (const line of lines.push(log.data)) await onLine(line)
    else stderr = (stderr + log.data).slice(-STDERR_MAX)
  }
  for (const line of lines.end()) await onLine(line)
  const done = await command.wait({ signal })
  return { exitCode: done.exitCode, stderr }
}

/**
 * Runs checks in a fresh sandbox per request, and always stops it. `prepare` sets an asset up once and snapshots it,
 * so each batch of its items starts from its clone and its installed dependencies.
 */
export class SandboxExecutor implements Executor {
  constructor(private readonly options: SandboxExecutorOptions) {}

  /** A sandbox from `snapshotId`, and how to stop and delete it (once). */
  private async boot(snapshotId: string, runId: string, signal?: AbortSignal) {
    const { timeoutMs = 15 * 60_000, vcpus, credentials, region = DEFAULT_REGION } = this.options
    const { Sandbox } = await import('@vercel/sandbox')
    const sandbox = await Sandbox.create({
      source: { type: 'snapshot', snapshotId },
      region,
      timeout: timeoutMs,
      ...(vcpus ? { resources: { vcpus } } : {}),
      tags: { run: runId },
      // A throwaway sandbox: what is kept is a snapshot `prepare` takes, never the sandbox's own filesystem.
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
    return { sandbox, stop }
  }

  /** Moves the snapshot's engine to the deployment's commit, when one is set; why it couldn't, or nothing. */
  private async syncEngine(sandbox: Sandbox, signal?: AbortSignal): Promise<{ error: string } | undefined> {
    const { engineRef } = this.options
    if (!engineRef) return undefined
    const synced = await sandbox.runCommand({ cmd: 'bash', args: ['-euo', 'pipefail', '-c', engineSyncScript(engineRef)], signal })
    if (synced.exitCode === 0) return undefined
    return { error: `couldn't move the engine to ${engineRef.slice(0, 7)}: ${await synced.stderr().catch(() => '')}` }
  }

  /**
   * Everything before the checks: the engine at the deployment's commit, the pack sources, and each repo asset cloned
   * (and installed, where an item needs it). A clone or an install that fails is a note, not the end: the checks that
   * needed it say so. Returns the assets cloned, or why nothing can run.
   */
  private async setUp(sandbox: Sandbox, request: CheckRequest, signal?: AbortSignal): Promise<{ checkouts: string[]; notes: string[] } | { error: string }> {
    const said = async (done: { stderr: (o: { signal?: AbortSignal }) => Promise<string> }) => done.stderr({ signal }).catch(() => '')
    const synced = await this.syncEngine(sandbox, signal)
    if (synced) return synced
    await sandbox.fs.mkdir(`${WORKSPACE_DIR}/businesses`, { recursive: true, signal })
    for (const { args, secret } of sourceCommands(request)) {
      const done = await sandbox.runCommand({ cmd: 'git', args, cwd: WORKSPACE_DIR, signal })
      if (done.exitCode !== 0) return { error: `couldn't get a pack source: ${redact(await said(done), [secret])}` }
    }
    const checkouts: string[] = []
    const untrusted = tokenNote(request)
    const notes: string[] = untrusted ? [untrusted] : []
    for (const plan of checkoutPlan(request)) {
      const { args, secret } = cloneCommand(plan, request.githubToken)
      const cloned = await sandbox.runCommand({ cmd: 'git', args, signal })
      if (cloned.exitCode !== 0) {
        notes.push(cloneNote(plan, request, redact(await said(cloned), [secret]).trim()))
        continue
      }
      checkouts.push(plan.asset.id)
      // GitHub Packages reads a private package with its own repo's access: the packages token, not the repo token.
      const packages = packagesTokenOf(request, this.options.packagesToken)
      // Before the install, so nothing of the repo's has run yet; the checks then read the versions, not the token.
      if (packages && itemsOf(request, plan.asset.id).some(item => NPM_LATEST_ITEMS.has(item))) {
        const read = await sandbox.runCommand({ ...npmLatestCommand(plan, packages), signal })
        if (read.exitCode !== 0)
          notes.push(`${plan.asset.id}: couldn't read its private packages' latest versions: ${redact(await said(read), [packages]).trim()}`)
      }
      if (!plan.install) continue
      const token = packages ?? request.githubToken
      const installed = await sandbox.runCommand({
        cmd: 'bash',
        args: ['-uo', 'pipefail', '-c', installScript(plan.dir, assetPath(plan.asset))],
        env: installEnv(token),
        signal,
      })
      const told = redact(await said(installed), [token, request.githubToken]).trim()
      if (told) notes.push(`${plan.asset.id}: ${told}`)
    }
    return { checkouts, notes }
  }

  async run(request: CheckRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const { snapshotId, claude = {}, psiKey } = this.options
    const { sandbox, stop } = await this.boot(request.prepared?.base ?? snapshotId, request.runId, signal)
    signal?.addEventListener('abort', stop, { once: true })
    const secrets = [
      request.githubToken,
      request.packagesToken,
      this.options.packagesToken,
      claude.CLAUDE_CODE_OAUTH_TOKEN,
      claude.ANTHROPIC_API_KEY,
      psiKey,
      ...request.assets.map(asset => asset.checkBypass),
    ]
    try {
      let checkouts = request.prepared?.checkouts ?? []
      let notes: string[] = []
      if (!request.prepared) {
        const ready = await this.setUp(sandbox, request, signal)
        if ('error' in ready) return { exitCode: 1, stderr: ready.error.slice(-STDERR_MAX) }
        ;({ checkouts, notes } = ready)
      }
      const files = workspaceFiles(request, checkouts).map(({ path, content }) => ({ path: `${WORKSPACE_DIR}/${path}`, content }))
      await sandbox.writeFiles(files, { signal })

      const env = checkEnv(request, this.options)

      let exitCode = 0
      let stderr = notes.length ? `${notes.join('\n')}\n` : ''
      for (const args of checkCommands(request)) {
        const command = await sandbox.runCommand({ cmd: 'bun', args, env, cwd: WORKSPACE_DIR, detached: true, signal })
        const done = await follow(command, onLine, signal)
        stderr = (stderr + done.stderr).slice(-STDERR_MAX)
        if (exitCode === 0) exitCode = done.exitCode
      }
      return { exitCode, stderr: redact(stderr, secrets) }
    } finally {
      signal?.removeEventListener('abort', stop)
      await stop()
    }
  }

  async scan(request: ScanRequest, onLine: (line: string) => Promise<void> | void, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const { sandbox, stop } = await this.boot(this.options.snapshotId, request.runId, signal)
    signal?.addEventListener('abort', stop, { once: true })
    const { claude = {}, psiKey } = this.options
    try {
      const synced = await this.syncEngine(sandbox, signal)
      if (synced) return { exitCode: 1, stderr: redact(synced.error, [claude.ANTHROPIC_API_KEY, psiKey]).slice(-STDERR_MAX) }
      const command = await sandbox.runCommand({
        cmd: 'bun',
        args: scanCommand(request.url),
        env: scanEnv(request, this.options),
        cwd: ENGINE_DIR,
        detached: true,
        signal,
      })
      const done = await follow(command, onLine, signal)
      return { exitCode: done.exitCode, stderr: redact(done.stderr, [claude.ANTHROPIC_API_KEY, claude.CLAUDE_CODE_OAUTH_TOKEN, psiKey]) }
    } finally {
      signal?.removeEventListener('abort', stop)
      await stop()
    }
  }

  async prepare(request: CheckRequest, signal?: AbortSignal): Promise<Prepared> {
    signal?.throwIfAborted()
    const { sandbox, stop } = await this.boot(this.options.snapshotId, request.runId, signal)
    signal?.addEventListener('abort', stop, { once: true })
    try {
      const ready = await this.setUp(sandbox, request, signal)
      if ('error' in ready) throw new Error(ready.error)
      // The snapshot stops the sandbox; what is kept is the snapshot, which expires on its own if never released.
      const snapshot = await sandbox.snapshot({ expiration: PREPARED_TTL_MS, signal })
      return { base: snapshot.snapshotId, checkouts: ready.checkouts, notes: ready.notes.join('\n') }
    } finally {
      signal?.removeEventListener('abort', stop)
      await stop()
    }
  }

  async release(prepared: Prepared): Promise<void> {
    const { Snapshot } = await import('@vercel/sandbox')
    await Snapshot.get({ snapshotId: prepared.base, ...this.options.credentials })
      .then(snapshot => snapshot.delete())
      .catch(() => undefined)
  }
}
