// A fix run on this machine: the engine workspace it needs, the check of its items, then `standards fix
// --interactive`, whose lines go to the web app in batches; the app's answers to Claude Code's permission questions
// come back and go to the run's stdin. Only the public CLI is used: nothing of the engine is imported.
import { allow, deny } from '@justanarthur/kit-claude-code/protocol'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type Api, ApiError, type Checkout, Disconnected, type Job, type LineKind, RunEnded } from '../api/index.ts'
import { expandHome } from '../env/index.ts'

/** A process the runner started: its stdout by line, its stdin, and how it ended (null: killed by a signal). */
export interface Proc {
  lines: AsyncIterable<string>
  write(line: string): void
  kill(): void
  exited: Promise<number | null>
  stderr: Promise<string>
  /** Waits at most `ms` for it to have exited, and for a group, everything in it; whether it did. */
  gone(ms: number): Promise<boolean>
}
/**
 * `env` is added to the runner's own environment, or is the whole of it with `onlyEnv`. With `group`, the process
 * leads a process group of its own, and a kill reaches everything it started (a browser, a linter).
 */
export type Spawn = (argv: string[], options: { cwd: string; env?: Record<string, string>; onlyEnv?: boolean; group?: boolean }) => Proc

export type Git = (argv: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

export interface JobContext {
  client: Api
  token: string
  home: string
  dataDir: string
  /** The just-standards CLI: the program and its first arguments (see `Settings.standards`). */
  standards: string[]
  checkouts: Checkout[]
  spawn: Spawn
  git: Git
  log: (line: string) => void
  /** This machine allows presets that bypass permissions (`just-standards-runner bypass on`). */
  allowBypass?: boolean
  /** How often lines go out while a run is quiet, and at most how long a line waits. */
  flushMs?: number
  sleep: (ms: number) => Promise<void>
}

/** A report stays under this many lines and characters: the app takes 500 lines and 4 MB a request. */
const BATCH_LINES = 200
const BATCH_CHARS = 1_000_000
/** A quiet run still reports this often: the app knows it is alive, and its answers come back. */
const QUIET_MS = 3000
/** The app gives a run up after 2 minutes without a report: the runner stops it a little before. */
const GIVE_UP_MS = 110_000
/** The app keeps this much of a line. */
const LINE_MAX = 64_000
/** At most this many lines wait while the app can't be reached. */
const QUEUE_MAX = 20_000
/** How many times the last lines are retried, backing off to 15 s. */
const FINAL_ATTEMPTS = 8

/**
 * The worker a run uses here: a preset that bypasses permissions keeps doing so only on a machine that allows it;
 * elsewhere it asks in the app, as Accept edits does. Returns the note to show when it was changed.
 */
export function workerHere(worker: Job['worker'], allowBypass: boolean): { worker: Job['worker']; note?: string } {
  if (worker.permission_mode !== 'bypassPermissions' || allowBypass) return { worker }
  return {
    worker: { ...worker, permission_mode: 'acceptEdits' },
    note: 'this preset bypasses permissions, but this machine doesn’t allow that: it asks in the app instead. To allow it, run `just-standards-runner bypass on` on the machine.',
  }
}

/** Where a business's runs keep their workspace. */
export const workspaceOf = (dataDir: string, business: string) => join(dataDir, 'workspaces', business)

/**
 * Writes the engine workspace for a job: the business with its one asset at this machine's checkout, the worker, and
 * the git pack sources at their commits (cloned with this machine's own git credentials).
 */
export async function writeWorkspace(job: Job, path: string, ctx: Pick<JobContext, 'dataDir' | 'git'>): Promise<string> {
  const dir = workspaceOf(ctx.dataDir, job.business.id)
  await mkdir(join(dir, 'businesses'), { recursive: true })
  const business = { ...job.business, assets: job.business.assets.map(asset => ({ ...asset, path })) }
  // JSON is YAML: the engine reads these as its own files.
  await writeFile(join(dir, 'businesses', `${job.business.id}.yml`), `${JSON.stringify(business, null, 2)}\n`)
  await writeFile(join(dir, 'workers.yml'), `${JSON.stringify([job.worker], null, 2)}\n`)
  const sources = []
  for (const source of job.sources) {
    const into = join(dir, '.state', 'pack-sources', source.id)
    const cloned = await stat(join(into, '.git')).then(
      () => true,
      () => false,
    )
    if (!cloned) await must(ctx.git(['clone', '--quiet', '--no-checkout', `https://github.com/${source.repo}.git`, into]), `clone ${source.repo}`)
    // A commit the clone doesn't have yet is fetched first.
    const has = await ctx.git(['-C', into, 'cat-file', '-e', `${source.sha}^{commit}`])
    if (has.code !== 0) await must(ctx.git(['-C', into, 'fetch', '--quiet', 'origin', source.sha]), `fetch ${source.repo}@${source.sha}`)
    await must(ctx.git(['-C', into, 'checkout', '--quiet', '--detach', source.sha]), `check out ${source.repo}@${source.sha}`)
    sources.push({ id: source.id, path: `.state/pack-sources/${source.id}` })
  }
  await writeFile(join(dir, 'packs.yml'), `${JSON.stringify(sources, null, 2)}\n`)
  return dir
}

async function must(result: Promise<{ code: number; stderr: string }>, what: string) {
  const done = await result
  if (done.code !== 0) throw new Error(`couldn’t ${what}: ${done.stderr.trim() || `git exited with ${done.code}`}`)
}

/** One line of `standards fix --json`, as the app stores it: Claude Code's and the reviewer's lines unwrapped. */
export function lineOf(text: string): { kind: LineKind; line: string } | undefined {
  if (!text.trim()) return undefined
  let value: { type?: unknown; line?: unknown }
  try {
    value = JSON.parse(text) as typeof value
  } catch {
    return { kind: 'runner', line: text }
  }
  if ((value.type === 'claude' || value.type === 'reviewer') && typeof value.line === 'string') return { kind: value.type, line: value.line }
  if (value.type === 'run' || value.type === 'review') return { kind: value.type, line: text }
  return { kind: 'runner', line: text }
}

/** A proposal run's `proposal.md`, from the run's folder in the workspace; undefined for any other run. */
export async function proposalOf(ws: string, runLine: string): Promise<string | undefined> {
  try {
    const { run } = JSON.parse(runLine) as { run?: { id?: unknown; outcome?: unknown; proposal?: { file?: unknown } } }
    if (run?.outcome !== 'proposal' || typeof run.id !== 'string' || !/^[\w.-]+$/.test(run.id)) return undefined
    // The file is the run's own, never a path out of its folder.
    const file = typeof run.proposal?.file === 'string' && /^[\w.-]+\.md$/.test(run.proposal.file) ? run.proposal.file : 'proposal.md'
    return await readFile(join(ws, '.state', 'runs', run.id, file), 'utf8')
  } catch {
    return undefined
  }
}

/** A result line of `standards check --json`, as one line for the runner's log. */
function checkNote(text: string): string | undefined {
  try {
    const value = JSON.parse(text) as { type?: string; item?: string; asset?: string; state?: string; evidence?: string }
    if (value.type !== 'result') return undefined
    const evidence = (value.evidence ?? '').replace(/\s+/g, ' ').slice(0, 300)
    return `${value.item} on ${value.asset}: ${value.state}${evidence ? `, ${evidence}` : ''}`
  } catch {
    return undefined
  }
}

/** Runs a claimed job to its end, reporting as it goes. Never throws: a failure is reported as the run's end. */
export async function runJob(job: Job, ctx: JobContext): Promise<void> {
  const flushMs = ctx.flushMs ?? 1000
  const say = (line: string) => ctx.log(`run ${job.id.slice(0, 8)}: ${line}`)
  const checkout = ctx.checkouts.find(c => c.repo.toLowerCase() === job.repo.toLowerCase())
  if (!checkout) return end('failed', `this machine has no checkout of ${job.repo} any more`)

  let ended = false
  /** The app ended the run itself (or will, having heard nothing): it needs no word on how. */
  let endedByApp = false
  let proc: Proc | undefined
  const queue: { kind: LineKind; line: string }[] = []
  /** Lines the app has: the next report's first line is this one of the run. */
  let delivered = 0
  /** Answers written to the run's stdin, said back to the app so it stops sending them. */
  const applied = new Set<string>()
  let inFlight = false
  let lastSent = 0
  let lastOk = Date.now()
  let dropped = 0

  async function end(state: 'done' | 'failed' | 'stopped', error?: string) {
    say(`${state}${error ? `: ${error}` : ''}`)
    await ctx.client.finish(ctx.token, job.id, state, error).catch(failure => say(`couldn’t say how it ended: ${String(failure)}`))
  }

  const stopRun = (why: string, byApp: boolean) => {
    if (!ended) say(why)
    ended = true
    endedByApp ||= byApp
    proc?.kill()
  }

  /**
   * One report at a time: the queued lines in batches (or none, to hear the app's answers), then the answers written to
   * the run's stdin and a stop applied. The app drops lines it already has, so a batch whose answer was lost is sent
   * again whole. Returns false when the app couldn't be reached.
   */
  async function send(): Promise<boolean> {
    if (inFlight || endedByApp) return true
    inFlight = true
    try {
      do {
        const batch: typeof queue = []
        let chars = 0
        while (queue.length && batch.length < BATCH_LINES && (batch.length === 0 || chars + queue[0]!.line.length <= BATCH_CHARS)) {
          const next = queue.shift()!
          chars += next.line.length
          batch.push(next)
        }
        lastSent = Date.now()
        try {
          const reply = await ctx.client.report(ctx.token, job.id, { from: delivered, lines: batch, acked: [...applied] })
          delivered += batch.length
          lastOk = Date.now()
          applied.clear()
          for (const answer of reply.answers) {
            proc?.write(
              answer.behavior === 'allow'
                ? allow(answer.requestId, answer.input ? { updatedInput: answer.input } : {})
                : deny(answer.requestId, answer.message ?? 'Denied in the app.'),
            )
            applied.add(answer.requestId)
          }
          if (reply.stop) stopRun('stopped in the app', false)
        } catch (error) {
          if (error instanceof RunEnded) {
            queue.length = 0
            stopRun(`the app ended it: ${error.message}`, true)
            return true
          }
          if (error instanceof Disconnected) {
            queue.length = 0
            stopRun('this machine was disconnected: stopping the run', true)
            return true
          }
          // The app refused the batch itself (too large, unreadable): sending it again won't help.
          // The run's own records (small, and how it ended) go again alone; a refused batch of only those is dropped.
          if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) {
            const records = batch.filter(line => line.kind === 'run' || line.kind === 'review')
            const kept = records.length < batch.length ? records : []
            say(`the app refused ${batch.length} lines (${error.message}); ${batch.length - kept.length} left out`)
            queue.unshift(...kept)
            continue
          }
          queue.unshift(...batch)
          say(`couldn’t report: ${error instanceof Error ? error.message : String(error)}`)
          // Unheard this long, the app has given the run up: stop spending on it.
          if (Date.now() - lastOk > GIVE_UP_MS) stopRun('the app hasn’t heard from this run in 2 minutes: stopping it', true)
          return false
        }
      } while (queue.length && !endedByApp)
      return true
    } finally {
      inFlight = false
    }
  }

  const push = (kind: LineKind, text: string) => {
    if (endedByApp) return
    // The app keeps 64 KB of a line: no use sending more.
    queue.push({ kind, line: text.length > LINE_MAX ? text.slice(0, LINE_MAX) : text })
    // Unsent for long, the oldest of Claude Code's lines go first; the run's own records stay.
    if (queue.length > QUEUE_MAX) {
      const at = queue.findIndex(line => line.kind !== 'run')
      if (at >= 0) {
        queue.splice(at, 1)
        if (dropped++ === 0) say('the app is behind: dropping the oldest unsent lines')
      }
    }
    if (queue.length >= BATCH_LINES) void send()
  }
  // The pace: a line waits at most flushMs; a quiet run reports every QUIET_MS, so its answers come back.
  let ticking = true
  const ticker = (async () => {
    while (ticking) {
      await ctx.sleep(flushMs)
      if (!ticking) break
      if (queue.length || Date.now() - lastSent >= QUIET_MS) await send()
    }
  })()

  try {
    const here = workerHere(job.worker, ctx.allowBypass ?? false)
    if (here.note) {
      say(here.note)
      push('runner', here.note)
    }
    const ws = await writeWorkspace({ ...job, worker: here.worker }, expandHome(checkout.path, ctx.home), ctx)
    const base = ['--json', '--workspace', ws]
    say(`checking ${job.items.join(', ')} on ${job.asset}`)
    for (const item of job.items) {
      if (ended) break
      proc = ctx.spawn([...ctx.standards, 'check', job.business.id, '--asset', job.asset, '--item', item, ...base], { cwd: ws })
      for await (const text of proc.lines) {
        const note = checkNote(text)
        if (note) push('check', note)
      }
      await proc.exited
    }
    if (ended) {
      await finishLoop()
      if (!endedByApp) await end('stopped', 'stopped in the app')
      return
    }
    say(`fixing with ${String(job.worker.id)}`)
    proc = ctx.spawn([...ctx.standards, 'fix', job.business.id, job.asset, ...job.items, '--worker', String(job.worker.id), '--interactive', ...base], {
      cwd: ws,
    })
    let recorded = false
    for await (const text of proc.lines) {
      const line = lineOf(text)
      if (!line) continue
      if (line.kind === 'run' && /"event"\s*:\s*"finished"/.test(line.line)) {
        recorded = true
        // A proposal goes ahead of the record that ends the run: the app takes nothing after that.
        const proposal = await proposalOf(ws, line.line)
        if (proposal) push('proposal', proposal)
      }
      push(line.kind, line.line)
    }
    const code = await proc.exited
    const stderr = (await proc.stderr).trim()
    await finishLoop()
    // The engine's last `run` line said how it ended; otherwise the runner says.
    if (!recorded && !endedByApp)
      await end(code === 0 ? 'done' : code === null || ended ? 'stopped' : 'failed', stderr.slice(-2000) || `standards fix exited with ${code}`)
    else say('ended')
  } catch (error) {
    proc?.kill()
    await finishLoop()
    const message = error instanceof Error ? error.message : String(error)
    // A missing CLI: say how to get it.
    await end('failed', /ENOENT|not found|No such file/i.test(message) ? `${ctx.standards.join(' ')} isn’t installed here: ${message}` : message)
  }

  /** Stops the pace and sends what is left, retrying for a while: the last lines say how the run ended. */
  async function finishLoop() {
    ticking = false
    await ticker
    for (let attempt = 0, wait = 1000; ; attempt++) {
      while (inFlight) await ctx.sleep(50)
      if ((await send()) || endedByApp) return
      if (attempt >= FINAL_ATTEMPTS) return say(`gave up reporting ${queue.length} lines`)
      await ctx.sleep(wait)
      wait = Math.min(wait * 2, 15_000)
    }
  }
}

/** Splits a byte stream into lines, whatever the chunk boundaries. */
export async function* linesOf(stream: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const chunk of stream) {
    const parts = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = parts.pop() ?? ''
    yield* parts
  }
  rest += decoder.decode()
  if (rest) yield rest
}

/**
 * The real processes. A stop is SIGTERM (the CLI ends its worker and records the run), then SIGKILL after 10 s; for a
 * group, to every process in it, even once its leader has exited.
 */
export const bunSpawn: Spawn = (argv, { cwd, env, onlyEnv = false, group = false }) => {
  const child = Bun.spawn(argv, {
    cwd,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env: onlyEnv ? { ...env } : { ...process.env, ...env },
    detached: group,
  })
  const ended = () => child.exitCode !== null || Boolean(child.signalCode)
  const send = (signal: 'SIGTERM' | 'SIGKILL') => {
    try {
      if (group) process.kill(-child.pid, signal)
      else if (!ended()) child.kill(signal)
    } catch {
      // Nothing of it is left.
    }
  }
  return {
    lines: linesOf(child.stdout),
    write: line => {
      try {
        child.stdin.write(`${line}\n`)
        child.stdin.flush()
      } catch {
        // The run closed its stdin: it is ending, and its last line says how.
      }
    },
    kill: () => {
      if (!group && ended()) return
      send('SIGTERM')
      setTimeout(() => (group || !ended()) && send('SIGKILL'), 10_000).unref()
    },
    exited: child.exited.then(code => (child.signalCode ? null : code)),
    stderr: new Response(child.stderr).text(),
    gone: async ms => {
      const until = Date.now() + ms
      const left = () => until - Date.now()
      const exited = await Promise.race([child.exited.then(() => true), Bun.sleep(ms).then(() => false)])
      if (!exited) return false
      while (group && alive(-child.pid)) {
        if (left() <= 0) return false
        await Bun.sleep(Math.min(50, left()))
      }
      return true
    },
  }
}

/** Whether a process (a negative pid: a process group) is still there. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it is there, run by someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export const bunGit: Git = async argv => {
  // A clone that hangs (a network gone quiet) gives up after 2 minutes.
  const child = Bun.spawn(['git', ...argv], { stdout: 'pipe', stderr: 'pipe', timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, stdout, stderr }
}
