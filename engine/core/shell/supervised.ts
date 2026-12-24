// A program in a process group of its own, read to its end, and stopped with all it started.

export interface Ran {
  code: number
  stdout: string
  stderr: string
  /** It was stopped at the deadline: its output is partial and proves nothing. */
  timedOut: boolean
  ms: number
}

/** A command's one time limit, which every step taken for it draws on: `ms` in all, over at `at`. */
export interface Deadline {
  ms: number
  at: number
}

export const deadlineOf = (ms: number | undefined): Deadline | undefined => (ms === undefined ? undefined : { ms, at: performance.now() + ms })

/** What is left of it for the next step; never 0, which some limits read as none. */
export const leftOf = ({ at }: Deadline) => Math.max(1, Math.round(at - performance.now()))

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
