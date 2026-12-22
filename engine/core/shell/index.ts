import { env, hostEnv, toolEnv, withoutTokens } from '../env/index.ts'
import { noRepoCode } from './repo-code.ts'

export { noRepoCode, refuseRepoCode } from './repo-code.ts'

// Running programs: a command's output, the gh binary, and reading a process's output line by line.

/**
 * `environment` with git told to run no hook and no file-system monitor of the checkout it works in: husky points git at a
 * folder the repo tracks, and code that ran in a worktree can have written the config it shares. For git, and for gh, which runs git.
 */
function quietGit(environment: Record<string, string>): Record<string, string> {
  const given = Number(environment.GIT_CONFIG_COUNT) || 0
  const quiet = Object.entries({ 'core.hooksPath': '/dev/null', 'core.fsmonitor': 'false' })
  const settings = quiet.flatMap(([key, value], i) => [
    [`GIT_CONFIG_KEY_${given + i}`, key],
    [`GIT_CONFIG_VALUE_${given + i}`, value],
  ])
  return { ...environment, GIT_CONFIG_COUNT: String(given + quiet.length), ...Object.fromEntries(settings) }
}

/** git's commands that reach a remote, where gh's credential helper may read GH_TOKEN. */
const REMOTE = new Set(['clone', 'fetch', 'ls-remote', 'pull', 'push', 'remote'])
/** A checkout's own settings that name a program git runs to reach a remote, or say how and where it connects. */
const LEADS_AWAY = '^(credential|http|url|protocol)\\.|^core\\.(sshcommand|askpass|gitproxy)$|^remote\\..*\\.(uploadpack|receivepack|proxy|vcs)$'

/** Whether the settings of the checkout at `cwd` itself choose a program or a way to reach a remote: a token sent there may go elsewhere. */
export async function leadsAway(cwd: string | undefined) {
  const asked = Bun.spawn(['git', 'config', '--show-scope', '--includes', '--name-only', '--get-regexp', LEADS_AWAY], {
    cwd,
    env: quietGit(withoutTokens(hostEnv())),
    stdout: 'pipe',
    stderr: 'ignore',
  })
  return (await new Response(asked.stdout).text()).split('\n').some(line => /^(local|worktree)\s/.test(line))
}

/** git's environment: GH_TOKEN only for a command that reaches a remote, in a folder whose own settings can't take it elsewhere. */
const gitEnv = async (args: string[], cwd: string | undefined) =>
  quietGit(REMOTE.has(args[0] ?? '') && !(await leadsAway(cwd)) ? hostEnv() : withoutTokens(hostEnv()))

/**
 * Runs a host tool the engine trusts (git, gh) and returns what it printed. gh gets `hostEnv()`, so GH_TOKEN but no registry
 * or API token and no site's bypass secret; git gets no token but to reach a remote (`gitEnv`). `signal` stops it. A checked
 * repo's own code goes through `exec`.
 */
export async function run(cmd: string[], cwd?: string, signal?: AbortSignal) {
  noRepoCode(cmd, cwd)
  const environment = cmd[0] === 'git' ? await gitEnv(cmd.slice(1), cwd) : quietGit(hostEnv())
  const proc = Bun.spawn(cmd, { cwd, env: environment, signal, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { ok: code === 0, stdout, stderr: stderr.trim() }
}

export class RunError extends Error {}

/** Files left out of a diff a reviewer reads: long, generated, and saying little. */
export const LOCKFILES = ['bun.lock', 'bun.lockb', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.lock', 'poetry.lock', 'composer.lock']

const withoutLockfiles = ['.', ...LOCKFILES.map(file => `:(exclude,glob)**/${file}`)]

/**
 * git for commits nobody has vouched for: no hooks, no file-system monitor, no background maintenance, no submodules, no
 * password prompt, and the environment a checked repo's tools get (`toolEnv`), never the host's tokens. `env` adds what one
 * command needs. The objects are only ever read: a checkout would run the repo's filters (LFS, a smudge command).
 */
export async function untrustedGit(args: string[], { cwd, env, signal, timeoutMs = GIT_TIMEOUT_MS }: GitOptions) {
  const isolated = [
    'core.hooksPath=/dev/null',
    'core.fsmonitor=false',
    'core.quotePath=false',
    'gc.auto=0',
    'maintenance.auto=false',
    'submodule.recurse=false',
  ]
  const cmd = ['git', ...isolated.flatMap(setting => ['-c', setting]), ...args]
  const ran = await exec(cmd, { cwd, timeoutMs, signal, env: { GIT_TERMINAL_PROMPT: '0', ...env } })
  return { ok: ran.code === 0 && !ran.timedOut, stdout: ran.stdout, stderr: ran.timedOut ? `no answer in ${timeoutMs / 1000} s` : ran.stderr.trim() }
}
const GIT_TIMEOUT_MS = 10 * 60_000
interface GitOptions {
  cwd: string
  env?: Record<string, string>
  signal?: AbortSignal
  timeoutMs?: number
}

/** A diff as git defines it, whatever the user's config says: no external diff, text conversion, colour or other prefixes. */
const PLAIN_DIFF = [
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--submodule=short',
  '--ignore-submodules=none',
  '--no-relative',
]

/** `git diff <range>` of a folder without its lockfiles, so a size cut never hides the code behind them. */
export const reviewableDiff = (range: string, cwd: string, signal?: AbortSignal) =>
  untrustedGit(['diff', ...PLAIN_DIFF, range, '--', ...withoutLockfiles], { cwd, signal })

/** What `git diff <range>` changes, by path as git stores it: every file `reviewableDiff` covers, and the lockfiles it leaves out. */
export async function changedPaths(range: string, cwd: string, signal?: AbortSignal) {
  const names = async (...args: string[]) => {
    const listed = await untrustedGit(['diff', ...PLAIN_DIFF, '--name-only', '-z', ...args], { cwd, signal })
    if (!listed.ok) throw new RunError(`git diff --name-only: ${listed.stderr}`)
    return listed.stdout.split('\0').filter(Boolean)
  }
  return {
    covered: await names(range, '--', ...withoutLockfiles),
    lockfiles: await names('--no-renames', range, '--', ...LOCKFILES.map(file => `:(glob)**/${file}`)),
  }
}

export const ghBin = () => env().STANDARDS_GH_BIN

/** A byte stream as its lines, without the newlines. */
export async function* lines(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true })
    const parts = buffer.split('\n')
    buffer = parts.pop()!
    yield* parts
  }
  if (buffer) yield buffer
}

export interface Ran {
  code: number
  stdout: string
  stderr: string
  /** It was stopped at the deadline: its output is partial and proves nothing. */
  timedOut: boolean
  ms: number
}

/**
 * Runs `cmd` in `cwd` until it exits, `timeoutMs` passes or `signal` aborts. It runs in its own process group, so a
 * deadline also stops what it started (a package manager's eslint, tsc), not only the command itself. It gets
 * `toolEnv(env)`: the checked repo's code runs here, so the host's tokens are never passed.
 */
export async function exec(
  cmd: string[],
  { cwd, timeoutMs, env, signal, graceMs }: { cwd?: string; timeoutMs: number; env?: Record<string, string>; signal?: AbortSignal; graceMs?: number },
): Promise<Ran> {
  noRepoCode(cmd, cwd)
  return spawned(cmd, { cwd, env: toolEnv(env), timeoutMs, signal, graceMs })
}

async function spawned(
  cmd: string[],
  { cwd, env, ...limits }: { cwd?: string; env: Record<string, string>; timeoutMs: number; signal?: AbortSignal; graceMs?: number },
): Promise<Ran> {
  let proc: Bun.Subprocess<'ignore', 'pipe', 'pipe'>
  try {
    proc = Bun.spawn(cmd, { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', detached: true })
  } catch (error) {
    return { code: 127, stdout: '', stderr: (error as Error).message, timedOut: false, ms: 0 }
  }
  return supervised(proc, limits)
}

/** `exec` for a caller that made the whole environment itself: the program gets `env` and nothing of this process's. */
export const execOnly = (argv: string[], { cwd, env, timeoutMs }: { cwd: string; env: Record<string, string>; timeoutMs: number }) =>
  spawned(argv, { cwd, env, timeoutMs })

/** The process groups of the programs running now. */
const groups = new Set<number>()

/**
 * Kills every program running in a group of its own (`exec`, a judge with a signal): the terminal's Ctrl-C, or a kill of
 * this process, doesn't reach them, and they would run on alone. For a command that is being stopped.
 */
export function killGroups() {
  for (const pid of groups) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // already gone, or not a group of its own
    }
  }
}

/** How long a stopped program has to end by itself before it is killed. */
const KILL_AFTER_MS = 5_000

/** A process started `detached`, read to its end: at `timeoutMs` or when `signal` aborts, its whole group is stopped, and killed `graceMs` later. */
export async function supervised(
  proc: Bun.Subprocess<'ignore' | Blob, 'pipe', 'pipe'>,
  { timeoutMs, signal, graceMs = KILL_AFTER_MS }: { timeoutMs?: number; signal?: AbortSignal; graceMs?: number },
): Promise<Ran> {
  const started = performance.now()
  let timedOut = false
  groups.add(proc.pid)
  const stop = (kill: NodeJS.Signals) => {
    try {
      process.kill(-proc.pid, kill)
    } catch {
      // the group already exited
    }
  }
  const end = () => {
    stop('SIGTERM')
    setTimeout(() => stop('SIGKILL'), graceMs).unref()
  }
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true
          end()
        }, timeoutMs)
  if (signal?.aborted) end()
  signal?.addEventListener('abort', end, { once: true })
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { code, stdout, stderr, timedOut, ms: Math.round(performance.now() - started) }
  } finally {
    groups.delete(proc.pid)
    clearTimeout(timer)
    signal?.removeEventListener('abort', end)
    // Whatever it left running in the background goes with it.
    stop('SIGTERM')
  }
}
