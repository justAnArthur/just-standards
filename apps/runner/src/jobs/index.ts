// A fix run on this machine: the engine workspace it needs, the check of its items, then `standards fix
// --interactive`, whose lines go to the web app in batches; the app's answers to Claude Code's permission questions
// come back and go to the run's stdin. Only the public CLI is used.
import { allow, deny } from '@justanarthur/kit-claude-code/protocol'
import { mkdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { lookUsd } from 'just-standards/budget'
import { withoutTokens } from 'just-standards/env'
import { type Api, ApiError, type Checkout, Disconnected, type Job, type LineKind, RunEnded } from '../api/index.ts'
import { checkEnv, expandHome } from '../env/index.ts'
import { appFolder, checksOut, committer, freshClone, ghSignInEnv, type Git, guardedGit, quietArgs } from '../git/index.ts'
import { runFolder, skippedLink } from '../machine/index.ts'
import type { Admitted, Gate } from '../trust/index.ts'
import { refuseJob } from './refuse.ts'
import { type JobWorker, workerHere } from './worker.ts'

export { refuseJob } from './refuse.ts'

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
  /** What may run on this machine: asked before anything of a job is cloned or run. */
  gate: Gate
  /** This machine's own GitHub sign-in, to ask GitHub about private repos with. */
  githubToken?: () => Promise<string | undefined>
  log: (line: string) => void
  /** This machine's Claude Code profiles, as it reports them: a fix runs with one of these. */
  profiles: () => Promise<string[]>
  /** The runner's environment, of which the checks get an allowlisted part (`checkEnv`). */
  environment?: Record<string, string | undefined>
  /** Where SIGTERM and SIGINT are heard, how the runner exits after cleaning up on one, and how long it takes at most: the process's own. */
  signals?: { on(signal: 'SIGTERM' | 'SIGINT', listener: () => void): unknown; off(signal: 'SIGTERM' | 'SIGINT', listener: () => void): unknown }
  exit?: (code?: number) => unknown
  stopMs?: number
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
/** Stopped by a signal, the runner is gone after this long whatever the app answers: launchd kills it after 20 s. */
const STOP_MS = 12_000
/** A stopped check gets this long to exit, with all it started. */
const GONE_MS = 5000
/** How many times the last lines are retried, backing off to 15 s. */
const FINAL_ATTEMPTS = 8

/** Where a business's runs keep their workspace. */
export const workspaceOf = (dataDir: string, business: string) => join(dataDir, 'workspaces', business)

/**
 * Writes the engine workspace for a job: the business with its one asset at `path`, the worker, and
 * the git pack sources at the commits marked here (cloned with this machine's own git credentials).
 */
export async function writeWorkspace(
  job: Omit<Job, 'worker'> & { worker: JobWorker },
  path: string,
  packs: Admitted['packs'],
  ctx: Pick<JobContext, 'dataDir' | 'git'>,
): Promise<string> {
  const dir = workspaceOf(ctx.dataDir, job.business.id)
  await mkdir(join(dir, 'businesses'), { recursive: true })
  const [{ appDir: _, ...asset }] = job.business.assets as [Job['business']['assets'][number]]
  const business = { ...job.business, assets: [{ ...asset, path }] }
  // JSON is YAML: the engine reads these as its own files.
  await writeFile(join(dir, 'businesses', `${job.business.id}.yml`), `${JSON.stringify(business, null, 2)}\n`)
  await writeFile(join(dir, 'workers.yml'), `${JSON.stringify([job.worker], null, 2)}\n`)
  const sources = []
  for (const source of job.sources) {
    const into = join(dir, '.state', 'pack-sources', source.id)
    const { known, commit } = packs.get(source.repo.toLowerCase())!
    const cloned = await stat(join(into, '.git')).then(
      () => true,
      () => false,
    )
    if (!cloned) await must(ctx.git(['clone', '--quiet', '--no-checkout', `https://github.com/${known.repo}.git`, into]), `clone ${source.repo}`)
    // A commit the clone doesn't have yet is fetched first.
    const has = await ctx.git(['-C', into, 'cat-file', '-e', `${commit}^{commit}`])
    if (has.code !== 0) await must(ctx.git(['-C', into, 'fetch', '--quiet', 'origin', commit]), `fetch ${source.repo}@${commit}`)
    await must(ctx.git(['-C', into, 'checkout', '--quiet', '--force', '--detach', commit]), `check out ${source.repo}@${commit}`)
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

/** The permission question in a line of Claude Code's, if it is one. */
function questionOf(text: string): { id: string; input: Record<string, unknown> } | undefined {
  try {
    const value = JSON.parse(text) as { type?: unknown; request_id?: unknown; request?: { subtype?: unknown; input?: unknown } }
    const { request } = value
    if (value.type !== 'control_request' || typeof value.request_id !== 'string' || request?.subtype !== 'can_use_tool') return undefined
    return typeof request.input === 'object' && request.input !== null ? { id: value.request_id, input: request.input as Record<string, unknown> } : undefined
  } catch {
    return undefined
  }
}

/** Where the work of a fix that didn't get to its end is, from its last record. */
function keptIn(text: string): string | undefined {
  try {
    const { run } = JSON.parse(text) as { run?: { state?: unknown; worktree?: unknown; branch?: unknown } }
    if (!run || run.state === 'done' || typeof run.worktree !== 'string' || !existsSync(run.worktree)) return undefined
    return `what it did so far is kept on this computer, in ${run.worktree} (branch ${String(run.branch)}): it goes once GitHub has all of it and its pull request is closed, or when you say so`
  } catch {
    return undefined
  }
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

/** What a result line of `standards check --json` says its AI judges cost, or may have; undefined for any other line. */
function costIn(text: string): number | undefined {
  try {
    const value = JSON.parse(text) as { type?: string; cost_usd?: number; uncounted_usd?: number }
    return value.type === 'result' ? (value.cost_usd ?? 0) + (value.uncounted_usd ?? 0) : undefined
  } catch {
    return undefined
  }
}

/** Runs a claimed job to its end, reporting as it goes. Never throws: a failure is reported as the run's end. */
export async function runJob(job: Job, ctx: JobContext): Promise<void> {
  const flushMs = ctx.flushMs ?? 1000
  const say = (line: string) => ctx.log(`run ${job.id.slice(0, 8)}: ${line}`)
  // what is asked about below has to be what the engine then works on
  const [target] = job.business.assets
  if (target?.id !== job.asset || target.repo.toLowerCase() !== job.repo.toLowerCase())
    return end('failed', `the app sent a fix of ${job.repo} whose asset is ${target?.repo ?? 'none'}: nothing was run`)
  // Before anything else: code nobody marked as trusted here isn't even fetched.
  const own = [await ctx.githubToken?.()]
  const asked = await ctx.gate
    .admit([
      { kind: 'repo', repo: job.repo, tokens: own },
      ...job.sources.map(source => ({ kind: 'pack' as const, repo: source.repo, commit: source.sha, tokens: own })),
    ])
    .catch((error: unknown) => String(error))
  if (typeof asked === 'string') return end('failed', asked)
  if ('refusal' in asked) {
    const { refusal } = asked
    say(refusal.message)
    // an app that knows no refusals hears it as the run's end
    if ((await refuseJob(ctx, 'job', job.id, refusal, say)) === 'unknown') await end('failed', refusal.message)
    return
  }
  const known = asked.admitted.repos.get(job.repo.toLowerCase())!
  const checkout = ctx.checkouts.find(c => c.repo.toLowerCase() === job.repo.toLowerCase())

  let ended = false
  /** The app ended the run itself (or will, having heard nothing): it needs no word on how. */
  let endedByApp = false
  let stopped = 'stopped in the app'
  let proc: Proc | undefined
  /** Aborted when the run is stopped: the git call in flight ends then. */
  const halt = new AbortController()
  const queue: { kind: LineKind; line: string }[] = []
  /** Lines the app has: the next report's first line is this one of the run. */
  let delivered = 0
  /** Answers written to the run's stdin, said back to the app so it stops sending them. */
  const applied = new Set<string>()
  /** What Claude Code asked to do, by the question's id. */
  const questions = new Map<string, Record<string, unknown>>()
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
    halt.abort()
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
            const input = questions.get(answer.requestId)
            if (!input) say(`the app answered ${JSON.stringify(answer.requestId)}, which nothing here asked`)
            // The app says yes or no to what was asked, never what is run instead.
            else if (answer.behavior === 'allow' && answer.input && !Bun.deepEquals(answer.input, input)) {
              say('the app allowed something else than what was asked: denied')
              push('runner', 'the app allowed something else than what Claude Code asked about, so it was denied')
              proc?.write(deny(answer.requestId, 'Denied: the answer was to something else than what was asked.'))
            } else if (answer.behavior === 'allow') proc?.write(allow(answer.requestId, { updatedInput: input }))
            else proc?.write(deny(answer.requestId, answer.message ?? 'Denied in the app.'))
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

  // Ctrl-C at the terminal doesn't reach the checks, which lead a process group of their own, nor does the service's stop: the run
  // is stopped from here, with all it started, and the app told.
  let exitCode: number | undefined
  const exit = ctx.exit ?? process.exit
  const onSignal = (signal: 'SIGTERM' | 'SIGINT') => () => {
    if (exitCode !== undefined) return
    exitCode = signal === 'SIGINT' ? 130 : 143
    stopped = 'the runner was stopped on this machine'
    stopRun(`${signal}: stopping the run and cleaning up`, false)
    // an app that can't be reached holds up the end no longer than this
    setTimeout(() => {
      proc?.kill()
      void (remove?.() ?? Promise.resolve()).catch(() => undefined).then(() => exit(exitCode))
    }, ctx.stopMs ?? STOP_MS).unref()
  }
  const signals = ctx.signals ?? process
  const [onTerm, onInt] = [onSignal('SIGTERM'), onSignal('SIGINT')]
  signals.on('SIGTERM', onTerm)
  signals.on('SIGINT', onInt)

  /** The worktree the items are checked in, removed when the run ends. */
  let remove: (() => Promise<unknown>) | undefined
  /** git for the steps of the fix: a stop ends the one that runs, and none starts after it. Cleaning up goes on with `ctx.git`. */
  const git: Git = async (argv, env, timeoutMs) => {
    if (ended) throw new Error(stopped)
    return ctx.git(argv, env, timeoutMs, halt.signal)
  }
  try {
    const folder = runFolder(ctx.dataDir, job.id)
    const here = workerHere(job.worker, ctx.allowBypass ?? false, await ctx.profiles())
    for (const note of here.notes) {
      say(note)
      push('runner', note)
    }
    const yours = checkout && expandHome(checkout.path, ctx.home)
    const linked = yours && (await skippedLink(yours))
    if (linked) say(`your name and email for commits weren’t read from ${yours}: ${linked}`)
    const by = yours ? await committer(yours) : {}
    const { dir: repoDir, commit: from } = await freshClone(ctx.dataDir, known, by, own[0], git)
    /** Asked before each step that runs the repo's code: what was let in may have changed hands since. */
    const stands = async () => {
      const why = await ctx.gate.stands(known, from, own)
      if (why) throw new Error(`nothing more of ${job.repo} was run: ${why}`)
    }
    await stands()
    const note = `working from ${known.defaultBranch} of ${known.repo} at ${from.slice(0, 12)}, as GitHub has it, in the runner’s own copy: your checkout isn’t read or changed`
    say(note)
    push('runner', note)
    const into = join(folder, '.worktrees', `std-${job.asset}`)
    await mkdir(join(into, '..'), { recursive: true })
    /** Where the app would be in the runner's own copy, which is never checked out. */
    let place = repoDir
    remove = async () => {
      // left there, the empty folders would read as work of its own (unpushed)
      for (let at = place; at !== repoDir; at = dirname(at))
        if (
          !(await rmdir(at).then(
            () => true,
            () => false,
          ))
        )
          break
      await ctx.git(quietArgs(repoDir, 'worktree', 'remove', '--force', into))
      await rm(folder, { recursive: true, force: true })
      await ctx.git(quietArgs(repoDir, 'worktree', 'prune'))
    }
    // it downloads the repo's LFS files, as the fetch read the repo
    const added = git(quietArgs(repoDir, 'worktree', 'add', '--detach', '--quiet', into, from), ghSignInEnv(own[0]))
    await must(added, `make a worktree of ${known.repo}`)
    const worker = { ...job, worker: here.worker }
    const appDir = job.business.assets[0]!.appDir
    const app = appDir ? await appFolder(into, appDir) : into
    if (!app) throw new Error(`the folder ${appDir} of ${job.repo} leads out of it`)
    if (appDir && !(await stat(app).catch(() => undefined))?.isDirectory()) throw new Error(`${job.repo} has no folder ${appDir}`)
    const ws = await writeWorkspace(worker, app, asked.admitted.packs, { ...ctx, git })
    for (const { known: pack, commit } of asked.admitted.packs.values()) {
      const why = await ctx.gate.packStands(pack, commit, own)
      if (why) throw new Error(`the packs of ${pack.repo} weren’t run: ${why}`)
    }
    const base = ['--json', '--workspace', ws]
    const forChecks = (more: Record<string, string>) => ({
      cwd: ws,
      // as a check run's: none of the runner's other variables
      env: checkEnv(ctx.environment ?? process.env, more),
      onlyEnv: true,
      group: true,
    })
    // a fix that would be refused is refused before its checks are paid for
    const asking = ctx.spawn(
      [...ctx.standards, 'fix', job.business.id, job.asset, ...job.items, '--worker', here.worker.id, '--dry-run', ...base],
      forChecks({}),
    )
    proc = asking
    for await (const _ of asking.lines);
    if ((await asking.exited) !== 0 && !ended) throw new Error((await asking.stderr).trim().slice(-2000) || 'standards fix refused, and gave no reason')
    say(`checking ${job.items.join(', ')} on ${job.asset}`)
    /** What the checks before the fix cost: it is part of what the person confirmed. */
    let spentUsd = 0
    for (const item of job.items) {
      if (ended) break
      const mayUsd = lookUsd(here.worker.max_cost_usd, spentUsd)
      let cost: number | undefined
      proc = ctx.spawn(
        [...ctx.standards, 'check', job.business.id, '--asset', job.asset, '--item', item, ...base],
        forChecks({ STANDARDS_AI_RUN_USD: String(mayUsd) }),
      )
      for await (const text of proc.lines) {
        const note = checkNote(text)
        if (note) push('check', note)
        cost = costIn(text) ?? cost
      }
      // one that broke off without a result may have used all it had
      spentUsd += cost ?? ((await proc.exited) === 0 ? 0 : mayUsd)
      // told at once: whatever comes of the fix, this was spent
      if (spentUsd) push('run', JSON.stringify({ type: 'run', event: 'changed', run: { state: 'running', check_cost_usd: spentUsd } }))
      // whatever it started and left running goes with it, before its folder does
      proc.kill()
      if (!(await proc.gone(GONE_MS))) say('its checks were still exiting: cleaning up anyway')
    }
    if (!ended) {
      await stands()
      // the fix makes its own worktree in that copy, from the same commit
      // that copy is never checked out: its folder only says where in the repo the app is
      place = join(repoDir, appDir ?? '')
      await mkdir(place, { recursive: true })
      await writeWorkspace(worker, place, asked.admitted.packs, { ...ctx, git })
    }
    // asked right before it starts: a stop finds only what runs
    if (ended) {
      await finishLoop()
      if (!endedByApp) await end('stopped', stopped)
      return
    }
    say(`fixing with ${here.worker.id}`)
    proc = ctx.spawn(
      [
        ...ctx.standards,
        'fix',
        job.business.id,
        job.asset,
        ...job.items,
        '--worker',
        here.worker.id,
        '--base',
        from,
        '--spent',
        spentUsd.toFixed(6),
        '--interactive',
        ...base,
      ],
      {
        cwd: ws,
        // the engine's fetch and Claude Code's push sign in with your gh
        env: ghSignInEnv(),
      },
    )
    let recorded = false
    for await (const text of proc.lines) {
      const line = lineOf(text)
      if (!line) continue
      if (line.kind === 'run' && /"event"\s*:\s*"finished"/.test(line.line)) {
        recorded = true
        // A proposal goes ahead of the record that ends the run: the app takes nothing after that.
        const proposal = await proposalOf(ws, line.line)
        if (proposal) push('proposal', proposal)
        const kept = keptIn(line.line)
        if (kept) {
          say(kept)
          push('runner', kept)
        }
      }
      const asking = line.kind === 'claude' ? questionOf(line.line) : undefined
      if (asking) questions.set(asking.id, asking.input)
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
    if (ended) {
      if (!endedByApp) await end('stopped', stopped)
    } else await end('failed', /ENOENT|not found|No such file/i.test(message) ? `${ctx.standards.join(' ')} isn’t installed here: ${message}` : message)
  } finally {
    await remove?.().catch(error => say(`couldn’t clean up: ${String(error)}`))
    signals.off('SIGTERM', onTerm)
    signals.off('SIGINT', onInt)
    if (exitCode !== undefined) exit(exitCode)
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
    env: onlyEnv ? { ...env } : { ...withoutTokens(), ...env },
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

export const bunGit: Git = async (argv, env, timeoutMs = 600_000, signal) => {
  // A clone that hangs (a network gone quiet) gives up after 10 minutes. Not started in the folder the runner was: it may be anybody's.
  const environment = { ...withoutTokens(), GIT_TERMINAL_PROMPT: '0', ...env }
  if (checksOut(argv)) return guardedGit(argv, { cwd: homedir(), env: environment, timeoutMs, signal })
  const child = Bun.spawn(['git', ...argv], {
    cwd: homedir(),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: timeoutMs,
    env: environment,
    // a group of its own where it can be stopped, so that what it started (a remote helper) is stopped with it
    detached: !!signal,
  })
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      // Nothing of it is left.
    }
  }
  if (signal?.aborted) stop()
  signal?.addEventListener('abort', stop, { once: true })
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { code, stdout, stderr }
  } finally {
    signal?.removeEventListener('abort', stop)
  }
}
