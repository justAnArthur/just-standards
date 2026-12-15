import { env, hostEnv, toolEnv } from '../env/index.ts'
// Running programs: a command's output, the gh binary, and reading a process's output line by line.

/**
 * Runs a host tool the engine trusts (git, gh) and returns what it printed. It gets `hostEnv()`: gh keeps GH_TOKEN, but
 * no registry or API token and no site's bypass secret reaches it. A checked repo's own code goes through `exec`.
 */
export async function run(cmd: string[], cwd?: string) {
  const proc = Bun.spawn(cmd, { cwd, env: hostEnv(), stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { ok: code === 0, stdout, stderr: stderr.trim() }
}

export class RunError extends Error {}

/** Files left out of a diff a reviewer reads: long, generated, and saying little. */
export const LOCKFILES = ['bun.lock', 'bun.lockb', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.lock', 'poetry.lock', 'composer.lock']

/** `git diff <range>` of a folder without its lockfiles, so a size cut never hides the code behind them. */
export const reviewableDiff = (range: string, cwd: string) => run(['git', 'diff', range, '--', '.', ...LOCKFILES.map(file => `:(exclude,glob)**/${file}`)], cwd)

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
  { cwd, timeoutMs, env, signal }: { cwd?: string; timeoutMs: number; env?: Record<string, string>; signal?: AbortSignal },
): Promise<Ran> {
  const started = performance.now()
  let timedOut = false
  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn(cmd, { cwd, env: toolEnv(env), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', detached: true })
  } catch (error) {
    return { code: 127, stdout: '', stderr: (error as Error).message, timedOut: false, ms: 0 }
  }
  const stop = (kill: NodeJS.Signals) => {
    try {
      process.kill(-proc.pid, kill)
    } catch {
      // the group already exited
    }
  }
  const end = () => {
    stop('SIGTERM')
    setTimeout(() => stop('SIGKILL'), 5_000).unref()
  }
  const timer = setTimeout(() => {
    timedOut = true
    end()
  }, timeoutMs)
  if (signal?.aborted) end()
  signal?.addEventListener('abort', end, { once: true })
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout as ReadableStream).text(),
      new Response(proc.stderr as ReadableStream).text(),
      proc.exited,
    ])
    return { code, stdout, stderr, timedOut, ms: Math.round(performance.now() - started) }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', end)
    // Whatever it left running in the background goes with it.
    stop('SIGTERM')
  }
}
