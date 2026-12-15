import { env, hostEnv, toolEnv } from '../env/index.ts'
// Running programs: a command's output, the gh binary, and reading a process's output line by line.

/**
 * Runs a host tool the engine trusts (git, gh) and returns what it printed. It gets `hostEnv()`: gh keeps GH_TOKEN, but
 * no registry or API token and no site's bypass secret reaches it. `signal` stops it. A checked repo's own code goes through `exec`.
 */
export async function run(cmd: string[], cwd?: string, signal?: AbortSignal) {
  const proc = Bun.spawn(cmd, { cwd, env: hostEnv(), signal, stdout: 'pipe', stderr: 'pipe' })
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
  let proc: Bun.Subprocess<'ignore', 'pipe', 'pipe'>
  try {
    proc = Bun.spawn(cmd, { cwd, env: toolEnv(env), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', detached: true })
  } catch (error) {
    return { code: 127, stdout: '', stderr: (error as Error).message, timedOut: false, ms: 0 }
  }
  return supervised(proc, { timeoutMs, signal, graceMs })
}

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
