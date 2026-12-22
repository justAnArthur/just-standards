// A check run on this machine, in place of Vercel Sandbox: the same engine workspace a sandbox gets, each website
// checked first and alone with its own bypass secret, then each repo on a fresh checkout of its default branch (never
// your working tree), `standards check --json` per asset, every line reported to the web app as it comes. What runs a
// repo's own programs (an install, its linter, its tsc) waits until everything that needs a token is done: a program of
// the same user can read the environment of any process that runs beside it. Everything the run made (its workspace,
// worktrees, clones, node_modules) is removed at the end, however it ends.
import { mkdir, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { ownBun, withoutTokens } from 'just-standards/env'
import { installLocked } from 'just-standards/install'
import { type Api, ApiError, type CheckJob, type CheckOutcome, Disconnected, ReportOutOfStep } from '../api/index.ts'
import { checkEnv } from '../env/index.ts'
import { checksOut, forgetWorktrees, gitAuthEnv, gitIn, guardedGit } from '../git/index.ts'
import { privateFolder, runFolder } from '../machine/index.ts'
import { type Proc, refuseJob, type Spawn } from '../jobs/index.ts'
import type { Admitted, Gate, Known, Wanted } from '../trust/index.ts'

/** A program run to its end: git, a package manager, the npm-latest step. A missing program is exit code 127. */
export type Exec = (
  argv: string[],
  options?: {
    cwd?: string
    env?: Record<string, string>
    timeoutMs?: number
    /** `env` is all it gets: nothing of the runner's own environment. For a program that runs a repo's code. */
    onlyEnv?: boolean
    /** Stops it, and what it started. */
    signal?: AbortSignal
  },
) => Promise<{ code: number; stdout: string; stderr: string }>

export interface CheckContext {
  client: Api
  token: string
  home: string
  dataDir: string
  /** The just-standards CLI: the program and its first arguments (see `Settings.standards`). */
  standards: string[]
  spawn: Spawn
  exec: Exec
  /** Where a program is on PATH; null when it isn't. */
  which: (program: string) => string | null
  /** What may run on this machine: asked before anything of a run is cloned. */
  gate: Gate
  log: (line: string) => void
  sleep: (ms: number) => Promise<void>
  /** How often lines go out while a run is quiet, and at most how long a line waits. */
  flushMs?: number
  /** The longest the run may take here; its checks are stopped then. */
  maxMs?: number
  /** This machine's own PageSpeed Insights key (the runner's PSI_KEY); the app never sends its own. */
  psiKey?: string
  /** The runner's environment, of which the checks get an allowlisted part (`checkEnv`). */
  environment?: Record<string, string | undefined>
  /** The time now, in ms: the clock that says when the app hasn't heard from the run for too long. */
  now?: () => number
  /** How long a stopped check gets to exit, with all it started, before its folder is removed. */
  killWaitMs?: number
  /** Where SIGTERM and SIGINT are heard, and how the runner exits after cleaning up on one: the process's own. */
  signals?: { on(signal: 'SIGTERM' | 'SIGINT', listener: () => void): unknown; off(signal: 'SIGTERM' | 'SIGINT', listener: () => void): unknown }
  exit?: (code: number) => void
}

/** A report stays under this many lines and characters: the app takes 500 lines and 4 MB a request. */
const BATCH_LINES = 200
const BATCH_CHARS = 1_000_000
/** The app stores no longer line; a longer one is dropped here. */
const LINE_MAX = 256_000
/** A quiet run still reports this often: the app knows it is alive. */
const QUIET_MS = 3000
/** The app gives a run up after 2 minutes without a report: the runner stops it a little before. */
const GIVE_UP_MS = 110_000
/** How many times the last lines and the finish are retried, backing off to 15 s. */
const FINAL_ATTEMPTS = 8
/** The app gives a run an hour; the runner stops its checks a little before, so it can still say how they ended. */
export const RUN_MAX_MS = 55 * 60_000
/** A clone may take this long. */
const CLONE_MS = 10 * 60_000
/** The most of an asset's stderr its outcome carries: the tail, where the error usually is. */
const STDERR_MAX = 8000

/** The workspace secret a website's bypass secret is handed to the engine as, and the variable the engine reads it from. */
const CHECK_BYPASS_SECRET = 'check-bypass'
const CHECK_BYPASS_VAR = 'STANDARDS_SECRET_CHECK_BYPASS'

/** Where a check run keeps everything it makes, removed when it ends. */
export const checkRunDir = runFolder

/** Every occurrence of each secret in `text`, replaced. */
export const redact = (text: string, secrets: (string | undefined)[]) =>
  secrets.reduce<string>((out, secret) => (secret && secret.length >= 8 ? out.replaceAll(secret, '…') : out), text)

/** The items checked on an asset: its cells, of the items the run names when it names some. */
export function itemsOf(request: CheckJob['request'], assetId: string): string[] {
  const named = request.items?.length ? new Set(request.items) : undefined
  return [...new Set((request.expected ?? []).filter(cell => cell.asset === assetId && (!named || named.has(cell.item))).map(cell => cell.item))]
}

/** The assets a run checks, websites first: a website's bypass secret is used before any repo is set up on this machine. */
export function assetsInOrder(request: CheckJob['request']): CheckJob['request']['assets'] {
  const only = new Set(request.onlyAssets ?? [])
  const checked = request.assets.filter(asset => (!only.size || only.has(asset.id)) && itemsOf(request, asset.id).length > 0)
  return [...checked.filter(asset => asset.kind === 'website'), ...checked.filter(asset => asset.kind !== 'website')]
}

/**
 * The workspace's business, as YAML the engine reads (JSON is YAML): every asset, a checked-out repo at its path, and
 * `check_bypass` on `bypassed` alone, the one website this invocation checks with its secret in its environment.
 */
export function businessFile(request: CheckJob['request'], paths: ReadonlyMap<string, string>, bypassed?: string): string {
  const { business } = request
  const yml = {
    id: business.id,
    name: business.name,
    packs: business.packs,
    assets: request.assets.map(({ id, kind, url, repo }) => ({
      id,
      kind,
      ...(url ? { url } : {}),
      ...(repo ? { repo } : {}),
      ...(paths.has(id) ? { path: paths.get(id) } : {}),
      ...(id === bypassed ? { check_bypass: CHECK_BYPASS_SECRET } : {}),
    })),
    ...(business.waivers?.length ? { waivers: business.waivers } : {}),
  }
  return `${JSON.stringify(yml, null, 2)}\n`
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

/**
 * What a runner killed mid-run left behind, removed when it starts: every run's folder, and their worktrees of the
 * runner's own clones. A runner before 0.8 made those worktrees of your `checkouts`, so their entries there go too:
 * only the ones that point into the runs' folders, and by deleting them, so no git runs in a checkout.
 * Returns how many run folders were removed and how many checkouts had such an entry.
 */
export async function cleanLeftovers(dataDir: string, checkouts: string[], exec: Exec): Promise<{ runs: number; checkouts: number }> {
  // git records a worktree by its real path
  const root = join(await realpath(await privateFolder(dataDir)), 'checks')
  const runs = await readdir(root).catch(() => [])
  for (const run of runs) await rm(join(root, run), { recursive: true, force: true })
  for (const clone of runs.length ? await readdir(join(dataDir, 'repos')).catch(() => []) : [])
    await exec(gitIn(join(dataDir, 'repos', clone), 'worktree', 'prune'))
  let forgot = 0
  for (const checkout of checkouts) if (await forgetWorktrees(checkout, root)) forgot++
  return { runs: runs.length, checkouts: forgot }
}

/**
 * Reports a run's lines in batches at a pace, one report at a time. A line leaves the queue only once the app took
 * it: a report whose answer was lost is sent again, and the app answers where it is (ReportOutOfStep), so nothing is
 * stored twice or skipped. A batch the app finds too large is split. Stops the run when the app says it ended
 * (`stopped`: no finish), and fails it when a line can't be reported at all (`failure`: the finish says why).
 */
function reporter(job: CheckJob, ctx: CheckContext, say: (line: string) => void, onEnd: () => void) {
  const flushMs = ctx.flushMs ?? 1000
  const now = ctx.now ?? Date.now
  /** Lines not yet taken by the app: the first is line `delivered` of the run. */
  const queue: string[] = []
  let delivered = 0
  let maxLines = BATCH_LINES
  let maxChars = BATCH_CHARS
  let inFlight = false
  let lastSent = 0
  let lastOk = now()
  let stopped = false
  let failure: string | undefined
  let disconnected = false

  const stop = (why: string) => {
    if (!stopped && !failure) say(why)
    stopped = true
    queue.length = 0
    onEnd()
  }
  const fail = (why: string) => {
    if (!stopped && !failure) say(why)
    failure ??= why
    queue.length = 0
    onEnd()
  }

  /** Sends what is queued (or nothing, to say the run is alive). False when the app couldn't be reached. */
  async function send(): Promise<boolean> {
    if (inFlight || stopped || failure) return true
    inFlight = true
    try {
      do {
        let count = 0
        let chars = 0
        while (count < queue.length && count < maxLines && (count === 0 || chars + queue[count]!.length <= maxChars)) chars += queue[count++]!.length
        const batch = queue.slice(0, count)
        lastSent = now()
        try {
          const reply = await ctx.client.reportCheck(ctx.token, job.id, { from: delivered, lines: batch })
          queue.splice(0, batch.length)
          delivered += batch.length
          lastOk = now()
          if (reply.stop) stop('the app ended the run: stopping its checks')
        } catch (error) {
          if (error instanceof ReportOutOfStep) {
            // The app answered where it is: it hears the run. Nothing else short of a success says so.
            lastOk = now()
            // The app took lines whose answer was lost: they leave the queue, and the rest go from where it is.
            const taken = error.reported - delivered
            if (taken < 0 || taken > queue.length) {
              fail(`the app is at line ${error.reported} of this run, where the runner can't follow it`)
              return true
            }
            queue.splice(0, taken)
            delivered = error.reported
            continue
          }
          if (error instanceof Disconnected) {
            disconnected = true
            stop('this machine was disconnected: stopping the run')
            return true
          }
          // Not this machine's run any more: nothing more to report.
          if (error instanceof ApiError && error.status === 404) {
            stop(`the app refused the run: ${error.message}`)
            return true
          }
          if (error instanceof ApiError && (error.status === 413 || error.status === 400) && batch.length > 1) {
            maxLines = Math.max(1, Math.ceil(batch.length / 2))
            maxChars = Math.max(1, Math.ceil(chars / 2))
            continue
          }
          if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) {
            fail(`the app refused a report of this run (${error.message}): its checks were stopped`)
            return true
          }
          say(`couldn’t report: ${error instanceof Error ? error.message : String(error)}`)
          if (now() - lastOk > GIVE_UP_MS) stop('the app hasn’t heard from this run in 2 minutes: stopping it')
          return false
        }
      } while (queue.length && !stopped && !failure)
      return true
    } finally {
      inFlight = false
    }
  }

  let ticking = true
  const ticker = (async () => {
    while (ticking) {
      await ctx.sleep(flushMs)
      if (!ticking) break
      if (queue.length || now() - lastSent >= QUIET_MS) await send()
    }
  })()

  return {
    get stopped() {
      return stopped
    },
    get failure() {
      return failure
    },
    get disconnected() {
      return disconnected
    },
    push(line: string) {
      if (stopped || failure || !line.trim()) return
      if (line.length > LINE_MAX) return say(`a line of ${line.length} characters was left out`)
      queue.push(line)
      if (queue.length >= maxLines) void send()
    },
    /** Stops the pace and sends what is left, retrying for a while. */
    async close() {
      ticking = false
      await ticker
      for (let attempt = 0, wait = 1000; ; attempt++) {
        while (inFlight) await ctx.sleep(50)
        if ((await send()) || stopped || failure) return
        if (attempt >= FINAL_ATTEMPTS) return say(`gave up reporting ${queue.length} lines`)
        await ctx.sleep(wait)
        wait = Math.min(wait * 2, 15_000)
      }
    },
  }
}

/**
 * Runs a claimed check run to its end, reporting as it goes. A failure is the run's outcome; it throws only Disconnected,
 * after cleaning up, when the app disconnected this machine. Stopped by SIGTERM or SIGINT (the service stopped, Ctrl-C),
 * it kills its checks and removes what it made before the runner exits.
 */
export async function runCheckJob(job: CheckJob, context: CheckContext): Promise<void> {
  const ctx = { ...context }
  const say = (line: string) => ctx.log(`check run ${job.id.slice(0, 8)}: ${line}`)
  const { request } = job
  const environment = ctx.environment ?? process.env
  const dir = checkRunDir(ctx.dataDir, job.id)
  const ws = join(dir, 'workspace')
  const npmLatest = join(ws, '.state', 'npm-latest.json')
  const outcomes: CheckOutcome[] = []
  // This machine's own gh sign-in: what a member's run reads repos and private pack sources with, and what private
  // packages are read with when the App gives no packages token.
  const own = request.packagesToken && !job.ownCredentials ? undefined : await ghToken(ctx)
  const packagesRead = request.packagesToken ?? own
  /** How repos are read: the App's token on an owner's run, the person's own sign-in on a member's. */
  const reader: Reader = job.ownCredentials ? { token: own, own: true } : { token: request.githubToken, own: false }
  const secrets = [
    request.githubToken,
    request.packagesToken,
    packagesRead,
    own,
    ctx.psiKey,
    ...(request.sources ?? []).map(source => source.token),
    ...request.assets.map(asset => asset.checkBypass),
  ]
  const clean = (text: string) => redact(text, secrets)
  // Before anything else: code nobody marked as trusted here isn't even fetched.
  const checkedRepos = assetsInOrder(request).flatMap(asset => (asset.kind === 'repo' && asset.repo ? [asset.repo] : []))
  const asked = await ctx.gate.admit([
    ...checkedRepos.map((repo): Wanted => ({ kind: 'repo', repo, tokens: [reader.token, own] })),
    ...(request.sources ?? []).map((source): Wanted => ({ kind: 'pack', repo: source.repo, commit: source.sha, tokens: [source.token, reader.token, own] })),
  ])
  if ('refusal' in asked) {
    const refusal = { ...asked.refusal, message: clean(asked.refusal.message) }
    say(refusal.message)
    // an app that knows no refusals hears it as the run's end
    if ((await refuseJob(ctx, 'check', job.id, refusal, say)) === 'unknown')
      await finish(job, ctx, [{ asset: 'setup', exitCode: 1, error: refusal.message, stderr: '' }], say)
    return
  }
  const { admitted } = asked
  let proc: Proc | undefined
  /** The last check started: what it started may outlive it, writing into the run's folder. */
  let last: Proc | undefined
  let timedOut = false
  let cleaned: Promise<void> | undefined
  const cleanUp = () =>
    (cleaned ??= (async () => {
      if (last && !(await last.gone(ctx.killWaitMs ?? KILL_WAIT_MS))) say('its checks were still exiting: cleaning up anyway')
      await rm(dir, { recursive: true, force: true }).catch(error => say(`couldn’t remove ${dir}: ${String(error)}`))
    })())
  const signals = ctx.signals ?? process
  /** Aborted when the run is over before its end: the git call in flight ends then. */
  const halt = new AbortController()
  const stopNow = () => {
    halt.abort()
    proc?.kill()
  }
  /** The runner itself is being stopped. */
  let leaving = false
  const onSignal = (signal: 'SIGTERM' | 'SIGINT') => () => {
    leaving = true
    say(`${signal}: stopping its checks and cleaning up`)
    stopNow()
    void cleanUp().then(() => (ctx.exit ?? process.exit)(signal === 'SIGINT' ? 130 : 143))
  }
  const onTerm = onSignal('SIGTERM')
  const onInt = onSignal('SIGINT')
  signals.on('SIGTERM', onTerm)
  signals.on('SIGINT', onInt)
  const report = reporter(job, ctx, say, stopNow)
  /** Whether the run is over, whoever ended it. Asked right before each program starts: a stop finds only the one that runs. */
  const over = () => report.stopped || !!report.failure || timedOut || leaving
  /** Why the run is over, for an asset it didn't get to: what a program that wasn't started says is nothing about the asset. */
  const overWhy = (then: string) =>
    report.failure ?? (timedOut ? `the run ran out of time on this machine${then}` : leaving ? 'the runner was stopped on this machine' : undefined)
  ctx.exec = async (argv, options) => {
    if (over()) return { code: 130, stdout: '', stderr: 'the run was stopped' }
    return context.exec(argv, argv[0] === 'git' ? { ...options, signal: halt.signal } : options)
  }
  const deadline = setTimeout(() => {
    timedOut = true
    stopNow()
  }, ctx.maxMs ?? RUN_MAX_MS)
  try {
    await rm(dir, { recursive: true, force: true })
    await privateFolder(ctx.dataDir)
    await mkdir(join(ws, 'businesses'), { recursive: true })
    const gotSources = await packSources(job, ws, ctx, reader, admitted)
    if (gotSources !== true) outcomes.push({ asset: 'setup', exitCode: 1, error: overWhy(' while its packs were fetched') ?? clean(gotSources), stderr: '' })
    else {
      if (request.sources?.length)
        await writeFile(
          join(ws, 'packs.yml'),
          `${JSON.stringify(
            request.sources.map(({ id }) => ({ id, path: `.state/pack-sources/${id}` })),
            null,
            2,
          )}\n`,
        )
      const paths = new Map<string, string>()
      const order = assetsInOrder(request)
      const planOf = (asset: { id: string }) =>
        job.checkouts.find(c => c.asset === asset.id) ?? { asset: asset.id, history: false, install: false, npmLatest: false }
      /** The repos checked so far, whose own programs haven't run yet. */
      const programs: { asset: (typeof order)[number]; plan: ReturnType<typeof planOf>; notes: string[]; first: Checked }[] = []
      /** One `standards check` of an asset, its lines reported as they come; undefined when the app ended the run. `repoCode` picks the items. */
      const checked = async (asset: { id: string }, repoCode: 'skip' | 'only' | undefined, run: Record<string, string>): Promise<Checked | undefined> => {
        const argv = [
          ...ctx.standards,
          'check',
          request.business.id,
          '--json',
          '--workspace',
          ws,
          ...(request.items ?? []).flatMap(item => ['--item', item]),
          ...(repoCode ? ['--repo-code', repoCode] : []),
          '--asset',
          asset.id,
        ]
        say(repoCode === 'only' ? `checking ${asset.id} with its own linter and tsc` : `checking ${asset.id}`)
        // an allowlisted environment: none of the runner's other variables reach a check
        const env = checkEnv(environment, { ...run, ...((await exists(npmLatest)) ? { STANDARDS_NPM_LATEST: npmLatest } : {}) })
        if (over()) return report.stopped ? undefined : { code: null, stderr: '' }
        proc = last = ctx.spawn(argv, {
          cwd: ws,
          env,
          onlyEnv: true,
          group: true,
        })
        for await (const line of proc.lines) report.push(line)
        const code = await proc.exited
        const stderr = (await proc.stderr).trim()
        // Whatever it started and left running (a browser) goes with it.
        proc.kill()
        proc = undefined
        return report.stopped ? undefined : { code, stderr }
      }
      const end = (asset: { id: string }, notes: string[], runs: Checked[]) => {
        const stderr = clean([...notes, ...runs.map(run => run.stderr)].filter(Boolean).join('\n')).slice(-STDERR_MAX)
        const code = runs.find(run => run.code !== 0)?.code ?? (runs.every(run => run.code === 0) ? 0 : null)
        const error = overWhy('; the results it stored are kept')
        outcomes.push({ asset: asset.id, exitCode: code ?? 1, ...(error ? { error } : {}), stderr })
        say(`${asset.id}: ${error ?? `exited with ${code ?? 'a signal'}`}`)
      }
      say(`checking ${order.map(asset => asset.id).join(', ')}`)
      for (const asset of order) {
        if (report.stopped || report.failure) break
        if (timedOut) {
          outcomes.push({ asset: asset.id, exitCode: 1, error: 'the run ran out of time on this machine before this asset was checked', stderr: '' })
          continue
        }
        const notes: string[] = []
        if (asset.kind === 'repo' && asset.repo) {
          const plan = planOf(asset)
          const path = await checkoutOf(job, asset, plan, dir, npmLatest, packagesRead, reader, admitted.repos.get(asset.repo.toLowerCase())!, ctx, notes)
          if (report.stopped) break
          // The run ended during its setup: there is no checking it any more, and whatever failed there failed for that.
          const why = overWhy(' while this asset was set up')
          if (why) {
            outcomes.push({ asset: asset.id, exitCode: 1, error: why, stderr: clean(notes.join('\n')) })
            continue
          }
          // A member's own GitHub access can't read it: said, never checked without it.
          if (typeof path === 'object') {
            outcomes.push({ asset: asset.id, exitCode: 1, error: clean(path.cantRead), stderr: clean(notes.join('\n')) })
            say(`${asset.id}: ${clean(path.cantRead)}`)
            continue
          }
          if (path) paths.set(asset.id, path)
        }
        if (asset.kind === 'website' && !ctx.psiKey) notes.push(NO_PSI_KEY)
        const bypass = asset.kind === 'website' && asset.url ? asset.checkBypass : undefined
        await writeFile(join(ws, 'businesses', `${request.business.id}.yml`), businessFile(request, paths, bypass ? asset.id : undefined))
        // the items that run the repo's own programs come after all of this: these processes hold the run's tokens
        const first = await checked(asset, asset.kind === 'repo' ? 'skip' : undefined, {
          ...(request.githubToken ? { GH_TOKEN: request.githubToken } : {}),
          ...(ctx.psiKey ? { PSI_KEY: ctx.psiKey } : {}),
          ...(bypass ? { [CHECK_BYPASS_VAR]: bypass } : {}),
        })
        if (!first) break
        if (asset.kind === 'repo') programs.push({ asset, plan: planOf(asset), notes, first })
        else end(asset, notes, [first])
      }
      // Nothing that holds a token runs any more, so the repos' own code may: installed here, then checked without one.
      for (const { asset, plan, notes, first } of programs) {
        if (report.stopped) break
        if (report.failure || timedOut) {
          end(asset, notes, [first])
          continue
        }
        const path = paths.get(asset.id)
        // its own programs run now: what was let in may have changed hands since
        const foreign = path ? await notOwn(join(dir, '.worktrees', `std-${asset.id}`), admitted.repos.get(asset.repo!.toLowerCase())!, reader, ctx) : undefined
        if (foreign) {
          end(asset, [...notes, `its own linter and tsc weren't run: ${clean(foreign)}`], [first, { code: 1, stderr: '' }])
          continue
        }
        if (plan.install && path) {
          const root = join(dir, '.worktrees', `std-${asset.id}`)
          const said = await installLocked(root, path, { token: request.packagesToken, exec: ctx.exec, which: ctx.which, home: ctx.home, environment })
          notes.push(`${asset.id}: ${said.note}`)
        }
        if (timedOut) {
          end(asset, notes, [first])
          continue
        }
        await writeFile(join(ws, 'businesses', `${request.business.id}.yml`), businessFile(request, paths))
        const second = await checked(asset, 'only', {})
        if (!second) break
        end(asset, notes, [first, second])
      }
    }
  } catch (error) {
    proc?.kill()
    const message = error instanceof Error ? error.message : String(error)
    // A missing CLI: say how to get it.
    const why = /ENOENT|not found|No such file/i.test(message) ? `${ctx.standards.join(' ')} isn’t installed here: ${message}` : message
    outcomes.push({ asset: 'setup', exitCode: 1, error: clean(why).slice(0, 2000), stderr: '' })
  } finally {
    clearTimeout(deadline)
    await report.close()
    if (!report.stopped) await finish(job, ctx, outcomes, say)
    await cleanUp()
    signals.off('SIGTERM', onTerm)
    signals.off('SIGINT', onInt)
  }
  if (report.disconnected) throw new Disconnected()
}

/** How one `standards check` ended; a null code is a signal. */
interface Checked {
  code: number | null
  stderr: string
}

/** A stopped check gets this long to exit, with all it started, before the run's folder is removed under it. */
const KILL_WAIT_MS = 5000

/** What a website's log says when this machine has no PageSpeed key of its own: the app never sends its key. */
export const NO_PSI_KEY =
  'no PSI key on this machine: the PageSpeed items use the shared keyless quota and say so when it is used up. Set PSI_KEY in the runner’s environment to give them a key.'

/** This machine's own gh sign-in token, to read private packages with when the App gives none; undefined without one. */
async function ghToken(ctx: CheckContext): Promise<string | undefined> {
  const asked = await ctx.exec(['gh', 'auth', 'token'])
  const token = asked.stdout.trim()
  return asked.code === 0 && token ? token : undefined
}

/** Tells the app how the run ended, retrying for a while: without it the app fails the run when it stops hearing from it. */
async function finish(job: CheckJob, ctx: CheckContext, outcomes: CheckOutcome[], say: (line: string) => void) {
  for (let attempt = 0, wait = 1000; ; attempt++) {
    try {
      await ctx.client.finishCheck(ctx.token, job.id, outcomes)
      say('ended')
      return
    } catch (error) {
      if (attempt >= FINAL_ATTEMPTS || error instanceof Disconnected || (error instanceof ApiError && error.status >= 400 && error.status < 500))
        return say(`couldn’t say how it ended: ${error instanceof Error ? error.message : String(error)}`)
      await ctx.sleep(wait)
      wait = Math.min(wait * 2, 15_000)
    }
  }
}

/** Clones each pack source at its commit into the workspace, a private one with its token. True, or why not. */
async function packSources(job: CheckJob, ws: string, ctx: CheckContext, reader: Reader, admitted: Admitted): Promise<true | string> {
  for (const source of job.request.sources ?? []) {
    const into = join(ws, '.state', 'pack-sources', source.id)
    // the commit that was marked, whole: what the job calls it may fit another
    const pack = admitted.packs.get(source.repo.toLowerCase())!
    // A private source's clone token on an owner's run; the person's own sign-in on a member's.
    const token = source.token ?? (reader.own ? reader.token : undefined)
    const cloned = await ctx.exec(['git', 'clone', '--quiet', '--no-checkout', `https://github.com/${pack.known.repo}.git`, into], {
      env: { GIT_TERMINAL_PROMPT: '0', ...gitAuthEnv(token) },
      timeoutMs: CLONE_MS,
    })
    if (cloned.code !== 0)
      return reader.own
        ? cantRead(`the pack source ${source.repo}`, reader, cloned.stderr)
        : `couldn't get the pack source ${source.repo}: ${cloned.stderr.trim()}`
    const checked = await ctx.exec(['git', '-C', into, 'checkout', '--quiet', '--detach', pack.commit])
    if (checked.code !== 0) return `couldn't check out ${source.repo} at ${pack.commit}: ${checked.stderr.trim()}`
    const why = await ctx.gate.packStands(pack.known, pack.commit, [token, reader.token])
    if (why) return `the packs of ${source.repo} weren't run: ${why}`
  }
  return true
}

/** How a run reads GitHub: `own` on a member's run, with their gh sign-in's token (none without one). */
interface Reader {
  token: string | undefined
  own: boolean
}

/** Why a member's run can't go on with something: their own GitHub access couldn't read it. */
const cantRead = (what: string, reader: Reader, stderr: string) =>
  `your GitHub account can't read ${what}${reader.token ? '' : ' (this machine has no gh sign-in: run `gh auth login`)'}: ${stderr.trim() || 'git failed'}`

/**
 * A fresh checkout of a repo asset's default branch in the run's folder, set up as its items need, and the path the
 * engine checks it at (its app folder in a monorepo); undefined when it couldn't be checked out, said in `notes` (its
 * checks then read the repo on GitHub, as in a sandbox). A clone from GitHub's address, never one of this machine's checkouts: a
 * folder's own git settings can name programs and other addresses. With all its history for an item that reads it.
 * On a member's run with their own sign-in, and a repo it can't read is `cantRead`: the asset isn't checked. Nor is one
 * whose code isn't the marked repo's own: GitHub must have its commit in that repo's default branch, whatever remote it came from.
 */
async function checkoutOf(
  job: CheckJob,
  asset: CheckJob['request']['assets'][number],
  plan: CheckJob['checkouts'][number],
  dir: string,
  npmLatest: string,
  packagesRead: string | undefined,
  reader: Reader,
  known: Known,
  ctx: CheckContext,
  notes: string[],
): Promise<string | undefined | { cantRead: string }> {
  const { request } = job
  const repo = asset.repo!
  // The engine checks `.worktrees/std-<asset>` in place: its linter and tsc run on the dependencies installed here.
  const into = join(dir, '.worktrees', `std-${asset.id}`)
  await mkdir(dirname(into), { recursive: true })
  const depth = plan.history ? ['--no-single-branch'] : ['--depth', '1', '--no-tags']
  // checked out below, through the engine's guard: the tree says where git-lfs would go
  const signedIn = { env: { GIT_TERMINAL_PROMPT: '0', ...gitAuthEnv(reader.token) }, timeoutMs: CLONE_MS }
  const cloned = await ctx.exec(['git', 'clone', '--quiet', '--no-checkout', ...depth, `https://github.com/${known.repo}.git`, into], signedIn)
  if (cloned.code !== 0 && reader.own) {
    await rm(into, { recursive: true, force: true })
    return { cantRead: cantRead(repo, reader, cloned.stderr) }
  }
  if (cloned.code !== 0) {
    const then = request.githubToken
      ? 'so its checks read it on GitHub'
      : "and the run has no GitHub token to read it there either, so its checks that read it say they couldn't check"
    notes.push(`couldn't clone ${repo}, ${then}: ${cloned.stderr.trim()}`)
    await rm(into, { recursive: true, force: true })
    return undefined
  }
  const foreign = await notOwn(into, known, reader, ctx)
  if (foreign) {
    await rm(into, { recursive: true, force: true })
    return { cantRead: `${repo} wasn't checked: ${foreign}` }
  }
  // after it is known to be the marked repo's own: a checkout runs git's filters over the tree
  const checkedOut = await ctx.exec(gitIn(into, 'checkout', '--quiet', '--force', 'HEAD'), signedIn)
  if (checkedOut.code !== 0) {
    await rm(into, { recursive: true, force: true })
    return { cantRead: `${repo} wasn't checked: couldn't check it out: ${checkedOut.stderr.trim()}` }
  }
  // Before the install, so nothing of the repo's has run yet: the checks then read the versions, not the token.
  const script = npmLatestScript(ctx.standards)
  if (plan.npmLatest && packagesRead) {
    if (!script) notes.push(`${asset.id}: couldn't read its private packages' latest versions: ${ctx.standards.join(' ')} has no npm-latest.ts beside it`)
    else {
      await mkdir(dirname(npmLatest), { recursive: true })
      const read = await ctx.exec(ownBun(script, into, npmLatest), { env: { NODE_AUTH_TOKEN: packagesRead } })
      if (read.code !== 0) notes.push(`${asset.id}: couldn't read its private packages' latest versions: ${read.stderr.trim()}`)
    }
  }
  if (!asset.appDir) return into
  // a folder of the repo may be a link, and an install would follow it
  const app = join(into, asset.appDir)
  const real = await realpath(app).catch(() => undefined)
  if (real && real !== (await realpath(into)) && !real.startsWith(`${await realpath(into)}/`))
    return { cantRead: `${repo} wasn't checked: its folder ${asset.appDir} leads out of the repo` }
  return app
}

/** Why a checkout's code isn't the marked repo's own, as GitHub says; undefined when it is. */
async function notOwn(dir: string, known: Known, reader: Reader, ctx: CheckContext): Promise<string | undefined> {
  const head = await ctx.exec(gitIn(dir, 'rev-parse', 'HEAD'))
  const commit = head.stdout.trim()
  return ctx.gate.stands(known, commit, [reader.token])
}

/** The engine's npm-latest step beside the CLI the runner runs (`engine/cli/npm-latest.ts`); undefined for another CLI. */
export function npmLatestScript(standards: string[]): string | undefined {
  const cli = standards.at(-1)
  return cli?.endsWith('/standards.ts') ? join(dirname(cli), 'npm-latest.ts') : undefined
}

/**
 * The real programs, each leading a process group of its own, with a hard limit: at the limit the whole group is
 * killed (a package manager's children too). A program that isn't there is exit code 127. It gets the runner's environment
 * without any GitHub or packages token in it, then `env`.
 */
export const bunExec: Exec = async (argv, { cwd, env, timeoutMs = 120_000, onlyEnv = false, signal } = {}) => {
  const environment = onlyEnv ? { ...env } : { ...withoutTokens(), GIT_TERMINAL_PROMPT: '0', ...env }
  if (argv[0] === 'git' && checksOut(argv)) return guardedGit(argv.slice(1), { cwd: cwd ?? homedir(), env: environment, timeoutMs, signal })
  let child: ReturnType<typeof Bun.spawn<'ignore', 'pipe', 'pipe'>>
  try {
    child = Bun.spawn(argv, {
      // not the folder the runner was started in, which may be anybody's
      cwd: cwd ?? homedir(),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      detached: true,
      env: environment,
    })
  } catch (error) {
    return { code: 127, stdout: '', stderr: error instanceof Error ? error.message : String(error) }
  }
  const group = (signal: 'SIGTERM' | 'SIGKILL') => {
    try {
      process.kill(-child.pid, signal)
    } catch {
      // Nothing of it is left.
    }
  }
  const end = () => {
    group('SIGTERM')
    setTimeout(() => group('SIGKILL'), 5000).unref()
  }
  if (signal?.aborted) end()
  signal?.addEventListener('abort', end, { once: true })
  let timedOut = false
  const limit = setTimeout(() => {
    timedOut = true
    end()
  }, timeoutMs)
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return timedOut ? { code: 124, stdout, stderr: `${stderr}\n(stopped after ${Math.round(timeoutMs / 1000)} s)` } : { code, stdout, stderr }
  } finally {
    clearTimeout(limit)
    signal?.removeEventListener('abort', end)
  }
}
