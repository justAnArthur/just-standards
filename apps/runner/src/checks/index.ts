// A check run on this machine, in place of Vercel Sandbox: the same engine workspace a sandbox gets, each website
// checked first and alone with its own bypass secret, then each repo on a fresh checkout of its default branch (never
// your working tree) with its locked dependencies installed, `standards check --json` per asset, every line reported
// to the web app as it comes. Everything the run made (its workspace, worktrees, clones, node_modules) is removed at
// the end, however it ends. Only the public CLI is used: nothing of the engine is imported.
import { mkdir, readdir, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { type Api, ApiError, type CheckJob, type CheckOutcome, type Checkout, Disconnected, ReportOutOfStep } from '../api/index.ts'
import { expandHome } from '../env/index.ts'
import type { Proc, Spawn } from '../jobs/index.ts'

/** A program run to its end: git, a package manager, the npm-latest step. A missing program is exit code 127. */
export type Exec = (
  argv: string[],
  options?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number },
) => Promise<{ code: number; stdout: string; stderr: string }>

export interface CheckContext {
  client: Api
  token: string
  home: string
  dataDir: string
  /** The just-standards CLI: the program and its first arguments (see `Settings.standards`). */
  standards: string[]
  /** This machine's checkouts: a repo checked out here is fetched and a worktree made of it, not cloned again. */
  checkouts: Checkout[]
  spawn: Spawn
  exec: Exec
  /** Where a program is on PATH; null when it isn't. */
  which: (program: string) => string | null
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
/** A clone, and an install, may take this long. */
const CLONE_MS = 10 * 60_000
const INSTALL_MS = 10 * 60_000
/** The most of an asset's stderr its outcome carries: the tail, where the error usually is. */
const STDERR_MAX = 8000

/** The workspace secret a website's bypass secret is handed to the engine as, and the variable the engine reads it from. */
const CHECK_BYPASS_SECRET = 'check-bypass'
const CHECK_BYPASS_VAR = 'STANDARDS_SECRET_CHECK_BYPASS'

/** Where a check run keeps everything it makes, removed when it ends. */
export const checkRunDir = (dataDir: string, runId: string) => join(dataDir, 'checks', runId)

/** Every occurrence of each secret in `text`, replaced. */
export const redact = (text: string, secrets: (string | undefined)[]) =>
  secrets.reduce<string>((out, secret) => (secret && secret.length >= 8 ? out.replaceAll(secret, '…') : out), text)

/**
 * git's configuration for one command, through the environment rather than its arguments (which other processes
 * see): the token as github.com's authorization header, never written to a clone's config where check code reads it.
 */
export const gitAuthEnv = (token: string | undefined): Record<string, string> =>
  token
    ? {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
      }
    : {}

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

/** A package manager by its lockfile: the install that takes exactly what it pins, its install scripts off. */
const LOCKFILES = ['bun.lock', 'bun.lockb', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json'] as const

/** The install command for a lockfile, and what its environment adds; a manager not on PATH runs through corepack or npx. */
export function installCommand(
  lock: (typeof LOCKFILES)[number],
  yarnLock: string,
  which: (program: string) => string | null,
): { argv: string[]; env: Record<string, string> } {
  const launch = (program: string) => (which(program) ? [program] : which('corepack') ? ['corepack', program] : ['npx', '--yes', program])
  switch (lock) {
    case 'bun.lock':
    case 'bun.lockb':
      return { argv: [process.execPath, 'install', '--frozen-lockfile', '--ignore-scripts'], env: {} }
    case 'pnpm-lock.yaml':
      return { argv: [...launch('pnpm'), 'install', '--frozen-lockfile', '--ignore-scripts'], env: {} }
    case 'yarn.lock':
      // Yarn 2+ (its lockfile has __metadata) has no --ignore-scripts: scripts are off through its environment.
      return yarnLock.includes('__metadata:')
        ? { argv: [...launch('yarn'), 'install', '--immutable'], env: { YARN_ENABLE_SCRIPTS: 'false' } }
        : { argv: [...launch('yarn'), 'install', '--frozen-lockfile', '--ignore-scripts'], env: {} }
    case 'package-lock.json':
      return { argv: ['npm', 'ci', '--ignore-scripts'], env: {} }
  }
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

/**
 * The runner's variables a check's process gets, and nothing else of its environment: where programs are, the home
 * and user (where Claude Code, gh and git keep their sign-in), the temp folder, the locale, Claude Code's config
 * folder, and where a browser is. The run's own tokens are added to these. No API key or token of the runner's
 * (ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN): the repo's own code (an eslint config) runs in these processes and
 * could read it. Claude items use the user's own login, in Claude Code's config folder and the keychain.
 */
export const CHECK_ENV = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'CLAUDE_CONFIG_DIR',
  'PLAYWRIGHT_BROWSERS_PATH',
  'STANDARDS_CHROMIUM',
  'NODE_EXTRA_CA_CERTS',
] as const

/** A check's environment: the allowlisted variables of `environment`, then `run`'s (the run's tokens and keys). */
export function checkEnv(environment: Record<string, string | undefined>, run: Record<string, string>): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const name of CHECK_ENV) {
    const value = environment[name]
    if (value) kept[name] = value
  }
  return { ...kept, ...run }
}

/**
 * What a runner killed mid-run left behind, removed when it starts: every check run's folder, and the worktrees of
 * this machine's checkouts that pointed into them (pruned, now their folders are gone). Worktrees anywhere else, such
 * as a fix run's, are left alone. Returns how many checkouts were pruned.
 */
export async function cleanLeftovers(dataDir: string, checkouts: Checkout[], home: string, exec: Exec): Promise<number> {
  const root = join(dataDir, 'checks')
  const runs = await readdir(root).catch(() => [])
  for (const run of runs) await rm(join(root, run), { recursive: true, force: true })
  let pruned = 0
  for (const checkout of checkouts) {
    const repoDir = expandHome(checkout.path, home)
    const listed = await exec(['git', '-C', repoDir, 'worktree', 'list', '--porcelain'])
    const ours = listed.stdout.split('\n').some(line => line.startsWith(`worktree ${root}/`))
    if (!ours) continue
    await exec(['git', '-C', repoDir, 'worktree', 'prune'])
    pruned++
  }
  return pruned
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
export async function runCheckJob(job: CheckJob, ctx: CheckContext): Promise<void> {
  const say = (line: string) => ctx.log(`check run ${job.id.slice(0, 8)}: ${line}`)
  const { request } = job
  const environment = ctx.environment ?? process.env
  const dir = checkRunDir(ctx.dataDir, job.id)
  const ws = join(dir, 'workspace')
  const npmLatest = join(ws, '.state', 'npm-latest.json')
  /** What the run made outside its folder (worktrees of this machine's checkouts), undone at the end. */
  const undo: (() => Promise<unknown>)[] = []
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
  let proc: Proc | undefined
  /** The last check started: what it started may outlive it, writing into the run's folder. */
  let last: Proc | undefined
  let timedOut = false
  let cleaned: Promise<void> | undefined
  const cleanUp = () =>
    (cleaned ??= (async () => {
      if (last && !(await last.gone(ctx.killWaitMs ?? KILL_WAIT_MS))) say('its checks were still exiting: cleaning up anyway')
      for (const step of undo.reverse()) await step().catch(error => say(`couldn’t clean up: ${String(error)}`))
      await rm(dir, { recursive: true, force: true }).catch(error => say(`couldn’t remove ${dir}: ${String(error)}`))
    })())
  const signals = ctx.signals ?? process
  const onSignal = (signal: 'SIGTERM' | 'SIGINT') => () => {
    say(`${signal}: stopping its checks and cleaning up`)
    proc?.kill()
    void cleanUp().then(() => (ctx.exit ?? process.exit)(signal === 'SIGINT' ? 130 : 143))
  }
  const onTerm = onSignal('SIGTERM')
  const onInt = onSignal('SIGINT')
  signals.on('SIGTERM', onTerm)
  signals.on('SIGINT', onInt)
  const report = reporter(job, ctx, say, () => proc?.kill())
  const deadline = setTimeout(() => {
    timedOut = true
    proc?.kill()
  }, ctx.maxMs ?? RUN_MAX_MS)
  try {
    await rm(dir, { recursive: true, force: true })
    await mkdir(join(ws, 'businesses'), { recursive: true })
    const gotSources = await packSources(job, ws, ctx, reader)
    if (gotSources !== true) outcomes.push({ asset: 'setup', exitCode: 1, error: clean(gotSources), stderr: '' })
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
      say(`checking ${order.map(asset => asset.id).join(', ')}`)
      for (const asset of order) {
        if (report.stopped || report.failure) break
        if (timedOut) {
          outcomes.push({ asset: asset.id, exitCode: 1, error: 'the run ran out of time on this machine before this asset was checked', stderr: '' })
          continue
        }
        const notes: string[] = []
        if (asset.kind === 'repo' && asset.repo) {
          const plan = job.checkouts.find(c => c.asset === asset.id) ?? { asset: asset.id, history: false, install: false, npmLatest: false }
          const path = await checkoutOf(job, asset, plan, dir, npmLatest, packagesRead, reader, ctx, notes, undo)
          // A member's own GitHub access can't read it: said, never checked without it.
          if (typeof path === 'object') {
            outcomes.push({ asset: asset.id, exitCode: 1, error: clean(path.cantRead), stderr: clean(notes.join('\n')) })
            say(`${asset.id}: ${clean(path.cantRead)}`)
            continue
          }
          if (path) paths.set(asset.id, path)
          // Its setup used up the run's time: there is none left to check it in.
          if (timedOut) {
            outcomes.push({
              asset: asset.id,
              exitCode: 1,
              error: 'the run ran out of time on this machine while this asset was set up',
              stderr: clean(notes.join('\n')),
            })
            continue
          }
        }
        if (asset.kind === 'website' && !ctx.psiKey) notes.push(NO_PSI_KEY)
        const bypass = asset.kind === 'website' && asset.url ? asset.checkBypass : undefined
        await writeFile(join(ws, 'businesses', `${request.business.id}.yml`), businessFile(request, paths, bypass ? asset.id : undefined))
        const argv = [
          ...ctx.standards,
          'check',
          request.business.id,
          '--json',
          '--workspace',
          ws,
          ...(request.items ?? []).flatMap(item => ['--item', item]),
          '--asset',
          asset.id,
        ]
        // An allowlisted environment: none of the runner's other variables reach a check.
        const env = checkEnv(environment, {
          ...(request.githubToken ? { GH_TOKEN: request.githubToken } : {}),
          ...(ctx.psiKey ? { PSI_KEY: ctx.psiKey } : {}),
          ...(bypass ? { [CHECK_BYPASS_VAR]: bypass } : {}),
          ...((await exists(npmLatest)) ? { STANDARDS_NPM_LATEST: npmLatest } : {}),
        })
        say(`checking ${asset.id}`)
        proc = last = ctx.spawn(argv, { cwd: ws, env, onlyEnv: true, group: true })
        for await (const line of proc.lines) report.push(line)
        const code = await proc.exited
        const stderr = clean([...notes, (await proc.stderr).trim()].filter(Boolean).join('\n')).slice(-STDERR_MAX)
        // Whatever it started and left running (a browser) goes with it.
        proc.kill()
        proc = undefined
        if (report.stopped) break
        const error = report.failure ?? (timedOut ? 'the run ran out of time on this machine; the results it stored are kept' : undefined)
        outcomes.push({ asset: asset.id, exitCode: code ?? 1, ...(error ? { error } : {}), stderr })
        say(`${asset.id}: ${error ?? `exited with ${code ?? 'a signal'}`}`)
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
async function packSources(job: CheckJob, ws: string, ctx: CheckContext, reader: Reader): Promise<true | string> {
  for (const source of job.request.sources ?? []) {
    const into = join(ws, '.state', 'pack-sources', source.id)
    // A private source's clone token on an owner's run; the person's own sign-in on a member's.
    const token = source.token ?? (reader.own ? reader.token : undefined)
    const cloned = await ctx.exec(['git', 'clone', '--quiet', '--no-checkout', `https://github.com/${source.repo}.git`, into], {
      env: { GIT_TERMINAL_PROMPT: '0', ...gitAuthEnv(token) },
      timeoutMs: CLONE_MS,
    })
    if (cloned.code !== 0)
      return reader.own
        ? cantRead(`the pack source ${source.repo}`, reader, cloned.stderr)
        : `couldn't get the pack source ${source.repo}: ${cloned.stderr.trim()}`
    const checked = await ctx.exec(['git', '-C', into, 'checkout', '--quiet', '--detach', source.sha])
    if (checked.code !== 0) return `couldn't check out ${source.repo} at ${source.sha}: ${checked.stderr.trim()}`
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
 * checks then read the repo on GitHub, as in a sandbox). A worktree of this machine's checkout when there is one,
 * fetched first: your working tree is never touched. A clone otherwise, with all its history for an item that reads it.
 * On a member's run both use their own sign-in, and a repo it can't read is `cantRead`: the asset isn't checked.
 */
async function checkoutOf(
  job: CheckJob,
  asset: CheckJob['request']['assets'][number],
  plan: CheckJob['checkouts'][number],
  dir: string,
  npmLatest: string,
  packagesRead: string | undefined,
  reader: Reader,
  ctx: CheckContext,
  notes: string[],
  undo: (() => Promise<unknown>)[],
): Promise<string | undefined | { cantRead: string }> {
  const { request } = job
  const repo = asset.repo!
  // The engine checks `.worktrees/std-<asset>` in place: its linter and tsc run on the dependencies installed here.
  const into = join(dir, '.worktrees', `std-${asset.id}`)
  await mkdir(dirname(into), { recursive: true })
  let ready = false
  const local = ctx.checkouts.find(c => c.repo.toLowerCase() === repo.toLowerCase())
  if (local) {
    const repoDir = expandHome(local.path, ctx.home)
    // With this machine's own git credentials, never asking for a passphrase on a terminal nobody watches.
    const quiet = { GIT_TERMINAL_PROMPT: '0', ...(process.env.GIT_SSH_COMMAND ? {} : { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }) }
    const head = await ctx.exec(['git', '-C', repoDir, 'ls-remote', '--symref', 'origin', 'HEAD'], { env: quiet, timeoutMs: CLONE_MS })
    const branch = head.stdout.match(/^ref: refs\/heads\/(\S+)\s+HEAD$/m)?.[1]
    let why = head.code !== 0 ? head.stderr.trim() : branch ? '' : 'origin names no default branch'
    if (branch) {
      const ref = `refs/remotes/origin/${branch}`
      const fetched = await ctx.exec(['git', '-C', repoDir, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${ref}`], {
        env: quiet,
        timeoutMs: CLONE_MS,
      })
      const added = fetched.code === 0 ? await ctx.exec(['git', '-C', repoDir, 'worktree', 'add', '--detach', '--quiet', into, ref]) : fetched
      if (added.code === 0) {
        ready = true
        undo.push(async () => {
          await ctx.exec(['git', '-C', repoDir, 'worktree', 'remove', '--force', into])
          await rm(into, { recursive: true, force: true })
          await ctx.exec(['git', '-C', repoDir, 'worktree', 'prune'])
        })
      } else why = added.stderr.trim()
    }
    if (!ready) notes.push(`couldn't make a worktree of your checkout at ${local.path} (${why || 'git failed'}), so ${repo} was cloned`)
  }
  if (!ready) {
    const depth = plan.history ? ['--no-single-branch'] : ['--depth', '1', '--no-tags']
    const cloned = await ctx.exec(['git', 'clone', '--quiet', ...depth, `https://github.com/${repo}.git`, into], {
      env: { GIT_TERMINAL_PROMPT: '0', ...gitAuthEnv(reader.token) },
      timeoutMs: CLONE_MS,
    })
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
  }
  // Before the install, so nothing of the repo's has run yet: the checks then read the versions, not the token.
  const script = npmLatestScript(ctx.standards)
  if (plan.npmLatest && packagesRead) {
    if (!script) notes.push(`${asset.id}: couldn't read its private packages' latest versions: ${ctx.standards.join(' ')} has no npm-latest.ts beside it`)
    else {
      await mkdir(dirname(npmLatest), { recursive: true })
      const read = await ctx.exec([process.execPath, script, into, npmLatest], { env: { NODE_AUTH_TOKEN: packagesRead } })
      if (read.code !== 0) notes.push(`${asset.id}: couldn't read its private packages' latest versions: ${read.stderr.trim()}`)
    }
  }
  const app = asset.appDir ? join(into, asset.appDir) : into
  // With the App's packages token when there is one; otherwise the install reads with this machine's own npm config.
  if (plan.install) notes.push(...(await install(into, app, request.packagesToken, ctx)).map(note => `${asset.id}: ${note}`))
  return app
}

/** The engine's npm-latest step beside the CLI the runner runs (`engine/cli/npm-latest.ts`); undefined for another CLI. */
export function npmLatestScript(standards: string[]): string | undefined {
  const cli = standards.at(-1)
  return cli?.endsWith('/standards.ts') ? join(dirname(cli), 'npm-latest.ts') : undefined
}

/**
 * Installs a checkout's dependencies as its lockfile pins them, from the nearest lockfile at or above the app's folder
 * (a monorepo installs at its root), its install scripts off. A scope on GitHub Packages reads with NODE_AUTH_TOKEN
 * through a line the install's `.npmrc` gets for the install alone, naming the variable, not the token. What it says.
 */
async function install(root: string, app: string, token: string | undefined, ctx: CheckContext): Promise<string[]> {
  let at = app
  let lock: (typeof LOCKFILES)[number] | undefined
  for (;;) {
    for (const name of LOCKFILES) if (!lock && (await exists(join(at, name)))) lock = name
    if (lock || at === root || dirname(at) === at) break
    at = dirname(at)
  }
  if (!lock) return ['no lockfile: no dependencies installed']
  const { argv, env } = installCommand(lock, lock === 'yarn.lock' ? await readFile(join(at, lock), 'utf8') : '', ctx.which)
  const npmrc = join(at, '.npmrc')
  const before = token ? await readFile(npmrc, 'utf8').catch(() => undefined) : undefined
  if (token) await writeFile(npmrc, `${before ? `${before.replace(/\n?$/, '\n')}` : ''}//npm.pkg.github.com/:_authToken=\${NODE_AUTH_TOKEN}\n`)
  const where = at === root ? 'the repo root' : at.slice(root.length + 1)
  try {
    const done = await ctx.exec(argv, {
      cwd: at,
      env: { CI: '1', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', ...env, ...(token ? { NODE_AUTH_TOKEN: token, NPM_TOKEN: token, GITHUB_TOKEN: token } : {}) },
      timeoutMs: INSTALL_MS,
    })
    const command = argv.map(arg => (arg === process.execPath ? 'bun' : arg)).join(' ')
    if (done.code === 0) return [`installed with \`${command}\` in ${where}`]
    // A failed install leaves nothing behind, so the check that needs it says why itself.
    await rm(join(at, 'node_modules'), { recursive: true, force: true })
    return [`\`${command}\` in ${where} failed or took over ${INSTALL_MS / 60_000} min: ${`${done.stderr}\n${done.stdout}`.trim().slice(-1200)}`]
  } finally {
    if (token) await (before === undefined ? unlink(npmrc).catch(() => undefined) : writeFile(npmrc, before))
  }
}

/**
 * The real programs, each leading a process group of its own, with a hard limit: at the limit the whole group is
 * killed (a package manager's children too). A program that isn't there is exit code 127.
 */
export const bunExec: Exec = async (argv, { cwd, env, timeoutMs = 120_000 } = {}) => {
  let child: ReturnType<typeof Bun.spawn<'ignore', 'pipe', 'pipe'>>
  try {
    child = Bun.spawn(argv, {
      ...(cwd ? { cwd } : {}),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      detached: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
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
  let timedOut = false
  const limit = setTimeout(() => {
    timedOut = true
    group('SIGTERM')
    setTimeout(() => group('SIGKILL'), 5000).unref()
  }, timeoutMs)
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return timedOut ? { code: 124, stdout, stderr: `${stderr}\n(stopped after ${Math.round(timeoutMs / 1000)} s)` } : { code, stdout, stderr }
  } finally {
    clearTimeout(limit)
  }
}
