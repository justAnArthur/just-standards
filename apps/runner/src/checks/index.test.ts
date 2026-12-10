import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Api, ApiError, type CheckJob, type CheckOutcome, ReportOutOfStep } from '../api/index.ts'
import type { Proc, Spawn } from '../jobs/index.ts'
import {
  assetsInOrder,
  bunExec,
  businessFile,
  checkRunDir,
  cleanLeftovers,
  type Exec,
  gitAuthEnv,
  installCommand,
  NO_PSI_KEY,
  npmLatestScript,
  runCheckJob,
} from './index.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const result = (asset: string, item: string) => JSON.stringify({ type: 'result', asset, item, state: 'pass', evidence: 'ok' })

const job = (over: Partial<CheckJob['request']> = {}, checkouts: CheckJob['checkouts'] = [], ownCredentials = false): CheckJob => ({
  id: 'run-1234-5678',
  ownCredentials,
  request: {
    business: { id: 'acme', name: 'Acme', packs: ['seo', 'code-quality'] },
    sources: [{ id: 'src-1', repo: 'acme/packs', sha: 'abc1234', token: 'ghs_source_token_1' }],
    expected: [
      { asset: 'www', item: 'seo/title', version: 1 },
      { asset: 'site', item: 'code-quality/lint', version: 1 },
      { asset: 'idle', item: 'seo/title', version: 1 },
    ],
    assets: [
      { id: 'site', kind: 'repo', repo: 'acme/site', appDir: 'apps/web' },
      { id: 'www', kind: 'website', url: 'https://acme.sk', checkBypass: 'bypass-secret-0123456789' },
    ],
    githubToken: 'ghs_repo_token_123',
    packagesToken: 'ghs_packages_token_123',
    ...over,
  },
  checkouts,
})

/**
 * A process whose stdout is the given lines; `hold` keeps it running until it is killed. `gone` is when all it started
 * has exited too: at once unless given.
 */
function fakeProc(lines: string[], { code = 0, stderr = '', hold = false, gone = Promise.resolve() } = {}): Proc & { killed: boolean } {
  let release!: () => void
  const killed = new Promise<void>(resolve => (release = resolve))
  const proc = {
    killed: false,
    lines: (async function* () {
      yield* lines
      if (hold) await killed
    })(),
    write: () => undefined,
    kill: () => {
      proc.killed = true
      release()
    },
    exited: hold ? killed.then(() => null) : Promise.resolve(code),
    stderr: Promise.resolve(stderr),
    gone: (ms: number) => Promise.race([gone.then(() => true), Bun.sleep(ms).then(() => false)]),
  }
  return proc
}

interface Spawned {
  argv: string[]
  env: Record<string, string>
  business: { assets: Record<string, unknown>[] }
}

async function harness(
  procs: Proc[],
  { local = true, replies = [] as ({ stop: boolean } | Error)[], failing = [] as string[], gh = { code: 1, stdout: '', stderr: 'not logged in' } } = {},
) {
  const home = await mkdtemp(join(tmpdir(), 'runner-checks-'))
  dirs.push(home)
  const repoDir = join(home, 'Projects', 'acme', 'site')
  const h = {
    spawned: [] as Spawned[],
    exec: [] as { argv: string[]; cwd?: string; env?: Record<string, string> }[],
    npmrcDuringInstall: undefined as string | undefined,
    reports: [] as { from: number; lines: string[] }[],
    finished: [] as CheckOutcome[][],
    logs: [] as string[],
    /** What happened, in order: `check <asset>` and git's subcommands. */
    events: [] as string[],
    signals: new EventEmitter() as EventEmitter & { on(signal: 'SIGTERM' | 'SIGINT', listener: () => void): unknown },
    exits: [] as number[],
    spawnOptions: [] as { onlyEnv?: boolean; group?: boolean }[],
  }
  const client = {
    reportCheck: async (_token: string, _run: string, report: { from: number; lines: string[] }) => {
      h.reports.push(report)
      const next = replies.shift() ?? { stop: false }
      if (next instanceof Error) throw next
      return next
    },
    finishCheck: async (_token: string, _run: string, outcomes: CheckOutcome[]) => {
      h.finished.push(outcomes)
    },
  } as unknown as Api
  const exec: Exec = async (argv, options = {}) => {
    h.exec.push({ argv, ...options })
    if (argv[0] === 'git') h.events.push(`git ${argv.find(arg => ['clone', 'ls-remote', 'fetch', 'worktree', 'checkout'].includes(arg))}`)
    const line = argv.join(' ')
    if (failing.some(word => line.includes(word))) return { code: 128, stdout: '', stderr: `fatal: ${failing.join(' ')} said no` }
    // no gh sign-in on this machine, unless a test gives one
    if (argv[0] === 'gh') return gh
    if (argv.includes('ls-remote')) return { code: 0, stdout: 'ref: refs/heads/main\tHEAD\nabc\tHEAD\n', stderr: '' }
    const target =
      argv.includes('worktree') && argv.includes('add') ? argv.at(-2) : argv[1] === 'clone' && !argv.includes('--no-checkout') ? argv.at(-1) : undefined
    if (target) {
      // the repo's files: a monorepo with its lockfile at the root
      await mkdir(join(target, 'apps', 'web'), { recursive: true })
      await writeFile(join(target, 'bun.lock'), '{}')
      await writeFile(join(target, '.npmrc'), '@acme:registry=https://npm.pkg.github.com\n')
    }
    if (argv[1] === 'install') {
      h.npmrcDuringInstall = await readFile(join(options.cwd!, '.npmrc'), 'utf8')
      await mkdir(join(options.cwd!, 'node_modules', 'x'), { recursive: true })
    }
    return { code: 0, stdout: '', stderr: '' }
  }
  const spawn: Spawn = (argv, { env = {}, onlyEnv, group }) => {
    h.spawnOptions.push({ ...(onlyEnv ? { onlyEnv } : {}), ...(group ? { group } : {}) })
    const ws = argv[argv.indexOf('--workspace') + 1]!
    // the workspace as this invocation saw it (it is gone once the run ends)
    const business = JSON.parse(readFileSync(join(ws, 'businesses', 'acme.yml'), 'utf8')) as Spawned['business']
    h.spawned.push({ argv, env, business })
    h.events.push(`check ${argv.at(-1)}`)
    return procs.shift()!
  }
  const ctx = {
    client,
    token: 'jsr_x',
    home,
    dataDir: join(home, 'data'),
    standards: ['/opt/bun', '/opt/just-standards/engine/cli/standards.ts'],
    checkouts: local ? [{ repo: 'Acme/Site', path: '~/Projects/acme/site' }] : [],
    spawn,
    exec,
    which: () => null,
    psiKey: 'psi-key-0123456789',
    // the runner's environment: only the allowlisted part reaches a check
    environment: {
      PATH: '/usr/bin',
      HOME: home,
      CLAUDE_CONFIG_DIR: join(home, '.claude'),
      RUNNER_SECRET: 'not-for-checks',
      GITHUB_TOKEN: 'ghp_personal',
      ANTHROPIC_API_KEY: 'sk-ant-runner',
      CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-runner',
    },
    signals: h.signals,
    exit: (code: number) => h.exits.push(code),
    log: (line: string) => h.logs.push(line),
    flushMs: 1,
    sleep: (ms: number) => Bun.sleep(Math.min(ms, 5)),
  }
  return { h, ctx, home, repoDir }
}

const gone = (path: string) =>
  stat(path).then(
    () => false,
    () => true,
  )

test('websites first and alone with their bypass secret, then each repo on a fresh worktree of your checkout, installed', async () => {
  const { h, ctx, home, repoDir } = await harness([
    fakeProc([result('www', 'seo/title')]),
    fakeProc([result('site', 'code-quality/lint'), 'a log line'], { stderr: 'eslint warned' }),
  ])
  const run = job({}, [{ asset: 'site', history: true, install: true, npmLatest: true }])
  await runCheckJob(run, ctx)
  const dir = checkRunDir(join(home, 'data'), run.id)
  const ws = join(dir, 'workspace')
  const worktree = join(dir, '.worktrees', 'std-site')

  // the pack source, with its own token in git's environment, never in its arguments
  expect(h.exec[0]!.argv).toEqual(['git', 'clone', '--quiet', '--no-checkout', 'https://github.com/acme/packs.git', join(ws, '.state/pack-sources/src-1')])
  expect(h.exec[0]!.env).toEqual({ GIT_TERMINAL_PROMPT: '0', ...gitAuthEnv('ghs_source_token_1') })
  expect(JSON.stringify(h.exec.map(e => e.argv))).not.toContain('ghs_')

  // the website: checked first, with its bypass secret and nothing of a repo set up yet
  const [website, repo] = h.spawned
  expect(website!.argv).toEqual(['/opt/bun', '/opt/just-standards/engine/cli/standards.ts', 'check', 'acme', '--json', '--workspace', ws, '--asset', 'www'])
  // an allowlisted environment (no RUNNER_SECRET, no personal GITHUB_TOKEN, no Anthropic key or token), in a process group of its own
  const base = { PATH: '/usr/bin', HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude') }
  expect(website!.env).toEqual({
    ...base,
    GH_TOKEN: 'ghs_repo_token_123',
    PSI_KEY: 'psi-key-0123456789',
    STANDARDS_SECRET_CHECK_BYPASS: 'bypass-secret-0123456789',
  })
  expect(h.spawnOptions).toEqual([
    { onlyEnv: true, group: true },
    { onlyEnv: true, group: true },
  ])
  expect(website!.business.assets).toEqual([
    { id: 'site', kind: 'repo', repo: 'acme/site' },
    { id: 'www', kind: 'website', url: 'https://acme.sk', check_bypass: 'check-bypass' },
  ])
  expect(h.events.slice(0, 4)).toEqual(['git clone', 'git checkout', 'check www', 'git ls-remote'])

  // the repo: a worktree of the default branch, fetched first; never the working tree
  expect(h.exec.map(e => e.argv.slice(1).join(' '))).toEqual(
    expect.arrayContaining([
      `-C ${repoDir} ls-remote --symref origin HEAD`,
      `-C ${repoDir} fetch --quiet --no-tags origin +refs/heads/main:refs/remotes/origin/main`,
      `-C ${repoDir} worktree add --detach --quiet ${worktree} refs/remotes/origin/main`,
    ]),
  )
  // private packages read before the install, the install at the lockfile, with the packages token and its scripts off
  const npm = h.exec.find(e => e.argv[1] === '/opt/just-standards/engine/cli/npm-latest.ts')!
  expect(npm.argv.slice(2)).toEqual([worktree, join(ws, '.state', 'npm-latest.json')])
  expect(npm.env).toEqual({ NODE_AUTH_TOKEN: 'ghs_packages_token_123' })
  const install = h.exec.find(e => e.argv[1] === 'install')!
  expect(install.argv).toEqual([process.execPath, 'install', '--frozen-lockfile', '--ignore-scripts'])
  expect(install.cwd).toBe(worktree)
  expect(install.env?.NODE_AUTH_TOKEN).toBe('ghs_packages_token_123')
  // the install's .npmrc names the variable, not the token, after the repo's own lines
  expect(h.npmrcDuringInstall).toBe('@acme:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n')
  expect(repo!.env).toEqual({ ...base, GH_TOKEN: 'ghs_repo_token_123', PSI_KEY: 'psi-key-0123456789' })
  expect(repo!.business.assets[0]).toEqual({ id: 'site', kind: 'repo', repo: 'acme/site', path: join(worktree, 'apps/web') })
  expect(repo!.business.assets[1]).not.toHaveProperty('check_bypass')

  // every line reported in order, from where the app is
  const lines = h.reports.flatMap(r => r.lines)
  expect(lines).toEqual([result('www', 'seo/title'), result('site', 'code-quality/lint'), 'a log line'])
  for (const [i, r] of h.reports.entries()) expect(r.from).toBe(h.reports.slice(0, i).reduce((n, p) => n + p.lines.length, 0))
  expect(h.finished).toEqual([
    [
      { asset: 'www', exitCode: 0, stderr: '' },
      { asset: 'site', exitCode: 0, stderr: 'site: installed with `bun install --frozen-lockfile --ignore-scripts` in the repo root\neslint warned' },
    ],
  ])

  // nothing left behind: the worktree is removed from your checkout, and the run's folder is gone
  expect(h.exec.map(e => e.argv.slice(1).join(' '))).toEqual(
    expect.arrayContaining([`-C ${repoDir} worktree remove --force ${worktree}`, `-C ${repoDir} worktree prune`]),
  )
  expect(await gone(dir)).toBe(true)
  expect(h.logs.join('\n')).not.toMatch(/ghs_|bypass-secret|psi-key/)
})

test('a repo not checked out here is cloned with the run’s token, with its history when an item reads it', async () => {
  const { h, ctx, home } = await harness([fakeProc([])], { local: false })
  const run = job({ onlyAssets: ['site'] }, [{ asset: 'site', history: true, install: false, npmLatest: false }])
  await runCheckJob(run, ctx)
  const into = join(checkRunDir(join(home, 'data'), run.id), '.worktrees', 'std-site')
  const clone = h.exec.find(e => e.argv[1] === 'clone' && e.argv.includes('https://github.com/acme/site.git'))!
  expect(clone.argv).toEqual(['git', 'clone', '--quiet', '--no-single-branch', 'https://github.com/acme/site.git', into])
  expect(clone.env).toMatchObject(gitAuthEnv('ghs_repo_token_123'))
  expect(h.exec.some(e => e.argv[1] === 'install')).toBe(false)
  expect(h.spawned.map(s => s.argv.at(-1))).toEqual(['site'])
  expect(await gone(into)).toBe(true)
})

test('a checkout that fails is said in the log, and the asset is still checked, on GitHub', async () => {
  const { h, ctx } = await harness([fakeProc([])], { failing: ['worktree add', 'acme/site.git'] })
  await runCheckJob(job({ onlyAssets: ['site'] }, [{ asset: 'site', history: false, install: true, npmLatest: false }]), ctx)
  expect(h.spawned[0]!.business.assets[0]).toEqual({ id: 'site', kind: 'repo', repo: 'acme/site' })
  const [outcome] = h.finished[0]!
  expect(outcome!.stderr).toContain("couldn't make a worktree of your checkout at ~/Projects/acme/site")
  expect(outcome!.stderr).toContain("couldn't clone acme/site, so its checks read it on GitHub")
})

test('a pack source that won’t clone ends the run with why, its token redacted, and leaves nothing behind', async () => {
  const { h, ctx, home } = await harness([], { failing: ['acme/packs.git'] })
  const run = job()
  await runCheckJob(run, ctx)
  expect(h.spawned).toEqual([])
  expect(h.finished).toEqual([[{ asset: 'setup', exitCode: 1, error: expect.stringContaining("couldn't get the pack source acme/packs"), stderr: '' }]])
  expect(await gone(checkRunDir(join(home, 'data'), run.id))).toBe(true)
})

test('a missing CLI ends the run saying so, and the worktree made for it is removed', async () => {
  const { h, ctx, home, repoDir } = await harness([])
  ctx.spawn = argv => {
    if (argv.at(-1) === 'site') throw new Error('ENOENT: no such file or directory, posix_spawn /opt/bun')
    return fakeProc([])
  }
  const run = job({}, [{ asset: 'site', history: false, install: false, npmLatest: false }])
  await runCheckJob(run, ctx)
  expect(h.finished[0]).toEqual([
    { asset: 'www', exitCode: 0, stderr: '' },
    { asset: 'setup', exitCode: 1, error: expect.stringContaining('isn’t installed here'), stderr: '' },
  ])
  const worktree = join(checkRunDir(join(home, 'data'), run.id), '.worktrees', 'std-site')
  expect(h.exec.map(e => e.argv.slice(1).join(' '))).toContain(`-C ${repoDir} worktree remove --force ${worktree}`)
  expect(await gone(checkRunDir(join(home, 'data'), run.id))).toBe(true)
})

test('when the app says the run ended, its checks are stopped, the rest skipped, and no finish is sent', async () => {
  const held = fakeProc([result('www', 'seo/title')], { hold: true })
  const { h, ctx, home } = await harness([held], { replies: [{ stop: true }] })
  const run = job()
  await runCheckJob(run, ctx)
  expect(held.killed).toBe(true)
  expect(h.spawned).toHaveLength(1)
  expect(h.finished).toEqual([])
  expect(await gone(checkRunDir(join(home, 'data'), run.id))).toBe(true)
})

test('a run that outlasts its limit is stopped and says so', async () => {
  const held = fakeProc([], { hold: true })
  const { h, ctx } = await harness([held])
  await runCheckJob(job(), { ...ctx, maxMs: 30 })
  expect(held.killed).toBe(true)
  expect(h.finished[0]).toEqual([
    { asset: 'www', exitCode: 1, error: expect.stringContaining('ran out of time'), stderr: '' },
    { asset: 'site', exitCode: 1, error: expect.stringContaining('ran out of time'), stderr: '' },
  ])
})

test('the pieces: the order of assets, the business file, install commands, the npm-latest step', () => {
  const { request } = job()
  // `idle` has a cell but isn't an asset; only named assets with cells are checked, websites first
  expect(assetsInOrder(request).map(a => a.id)).toEqual(['www', 'site'])
  expect(assetsInOrder({ ...request, items: ['seo/title'] }).map(a => a.id)).toEqual(['www'])
  expect(
    JSON.parse(businessFile({ ...request, business: { ...request.business, waivers: [{ item: 'seo/title', reason: 'later' }] } }, new Map())),
  ).toMatchObject({
    waivers: [{ item: 'seo/title', reason: 'later' }],
  })
  expect(installCommand('pnpm-lock.yaml', '', () => null).argv).toEqual(['npx', '--yes', 'pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'])
  expect(installCommand('pnpm-lock.yaml', '', p => (p === 'pnpm' ? '/bin/pnpm' : null)).argv).toEqual([
    'pnpm',
    'install',
    '--frozen-lockfile',
    '--ignore-scripts',
  ])
  expect(installCommand('yarn.lock', '__metadata:\n', p => (p === 'corepack' ? '/bin/corepack' : null))).toEqual({
    argv: ['corepack', 'yarn', 'install', '--immutable'],
    env: { YARN_ENABLE_SCRIPTS: 'false' },
  })
  expect(installCommand('package-lock.json', '', () => null).argv).toEqual(['npm', 'ci', '--ignore-scripts'])
  expect(npmLatestScript(['/bun', '/x/engine/cli/standards.ts'])).toBe('/x/engine/cli/npm-latest.ts')
  expect(npmLatestScript(['standards'])).toBeUndefined()
})

/**
 * The app's side of reports: it takes lines only from where it is (ReportOutOfStep otherwise). `faults` play out on
 * reports that carry lines: `lost` stores them and loses the answer, `refuse` refuses them with a status.
 */
function fakeApp(faults: ({ lost: true } | { refuse: number; above?: number })[]) {
  const stored: string[] = []
  const froms: number[] = []
  const reportCheck = async (_token: string, _run: string, { from, lines }: { from: number; lines: string[] }) => {
    if (lines.length) froms.push(from)
    if (from !== stored.length) throw new ReportOutOfStep(stored.length)
    const fault = lines.length ? faults[0] : undefined
    if (fault && 'refuse' in fault && lines.length > (fault.above ?? 0)) {
      faults.shift()
      throw new ApiError('the report is too large: send it in parts', fault.refuse)
    }
    stored.push(...lines)
    if (fault && 'lost' in fault) {
      faults.shift()
      throw new ApiError('could not reach https://app.test: socket hang up', 0)
    }
    return { stop: false }
  }
  return { stored, froms, reportCheck }
}

test('a report whose answer was lost is sent again from where the app is: no line stored twice or skipped', async () => {
  const lines = [result('www', 'seo/title'), 'one', 'two']
  const { h, ctx } = await harness([fakeProc(lines)])
  const app = fakeApp([{ lost: true }])
  ctx.client.reportCheck = app.reportCheck
  await runCheckJob(job({ onlyAssets: ['www'] }), ctx)
  expect(app.stored).toEqual(lines)
  // sent from 0, answer lost; sent again from 0, told the app is at 3: nothing left to send
  expect(app.froms).toEqual([0, 0])
  expect(h.finished[0]).toEqual([{ asset: 'www', exitCode: 0, stderr: '' }])
})

test('a batch the app finds too large is split, and sent from the same line', async () => {
  const lines = ['a', 'b', 'c', 'd']
  const { h, ctx } = await harness([fakeProc(lines)])
  const app = fakeApp([{ refuse: 413, above: 2 }])
  ctx.client.reportCheck = app.reportCheck
  await runCheckJob(job({ onlyAssets: ['www'] }), ctx)
  expect(app.stored).toEqual(lines)
  expect(app.froms[0]).toBe(0)
  expect(app.froms[1]).toBe(0)
  expect(h.finished[0]?.[0]).toMatchObject({ asset: 'www', exitCode: 0 })
})

test('a line the app refuses on its own stops the checks, and the finish says why', async () => {
  const held = fakeProc(['a'], { hold: true })
  const { h, ctx } = await harness([held])
  ctx.client.reportCheck = fakeApp([{ refuse: 400 }]).reportCheck
  await runCheckJob(job({ onlyAssets: ['www'] }), ctx)
  expect(held.killed).toBe(true)
  expect(h.finished[0]).toEqual([{ asset: 'www', exitCode: 1, error: expect.stringContaining('the app refused a report'), stderr: '' }])
})

test('SIGTERM mid-run kills the checks, removes what the run made, then exits', async () => {
  const held = fakeProc([], { hold: true })
  const { h, ctx, home, repoDir } = await harness([held])
  ctx.spawn = (argv, options) => {
    h.events.push(`check ${argv.at(-1)}`)
    void options
    setTimeout(() => h.signals.emit('SIGTERM'), 5)
    return held
  }
  const run = job({ onlyAssets: ['site'] }, [{ asset: 'site', history: false, install: false, npmLatest: false }])
  const done = runCheckJob(run, ctx)
  while (!h.exits.length) await Bun.sleep(2)
  expect(held.killed).toBe(true)
  expect(h.exits).toEqual([143])
  const dir = checkRunDir(join(home, 'data'), run.id)
  expect(await gone(dir)).toBe(true)
  expect(h.exec.map(e => e.argv.slice(1).join(' '))).toContain(`-C ${repoDir} worktree remove --force ${join(dir, '.worktrees', 'std-site')}`)
  await done
  expect(h.signals.listenerCount('SIGTERM')).toBe(0)
})

test('on a signal, the run’s folder is removed only once its checks have exited, all they started too', async () => {
  let allGone!: () => void
  const held = fakeProc([], { hold: true, gone: new Promise<void>(resolve => (allGone = resolve)) })
  const { h, ctx, home } = await harness([held])
  ctx.spawn = () => {
    setTimeout(() => h.signals.emit('SIGTERM'), 5)
    return held
  }
  const run = job({ onlyAssets: ['www'] })
  const dir = checkRunDir(join(home, 'data'), run.id)
  const done = runCheckJob(run, { ...ctx, killWaitMs: 5000 })
  while (!held.killed) await Bun.sleep(2)
  // killed, but a browser it started is still exiting: the folder stays
  await Bun.sleep(50)
  expect(await gone(dir)).toBe(false)
  expect(h.exits).toEqual([])
  allGone()
  while (!h.exits.length) await Bun.sleep(2)
  expect(await gone(dir)).toBe(true)
  await done
})

test('a check that won’t exit holds up the cleanup only a few seconds', async () => {
  const held = fakeProc([], { hold: true, gone: new Promise<void>(() => undefined) })
  const { h, ctx, home } = await harness([held])
  ctx.spawn = () => {
    setTimeout(() => h.signals.emit('SIGINT'), 5)
    return held
  }
  const run = job({ onlyAssets: ['www'] })
  const done = runCheckJob(run, { ...ctx, killWaitMs: 100 })
  while (!h.exits.length) await Bun.sleep(2)
  expect(h.exits).toEqual([130])
  expect(await gone(checkRunDir(join(home, 'data'), run.id))).toBe(true)
  expect(h.logs.join('\n')).toContain('still exiting')
  await done
})

test('an app that keeps answering 5xx doesn’t keep the run alive: after 2 minutes unheard it is stopped', async () => {
  const held = fakeProc(['a line'], { hold: true })
  const { h, ctx } = await harness([held])
  let clock = 0
  ctx.client.reportCheck = async () => {
    clock += 30_000
    throw new ApiError('/api/v1/runner/checks/run/report answered 503 Service Unavailable', 503)
  }
  await runCheckJob(job({ onlyAssets: ['www'] }), { ...ctx, now: () => clock })
  expect(held.killed).toBe(true)
  expect(h.logs.join('\n')).toContain('hasn’t heard from this run in 2 minutes')
  // stopped as lost: no finish
  expect(h.finished).toEqual([])
})

test('without a PSI key of its own, a website’s log says so; private packages are read with the machine’s gh sign-in', async () => {
  const { h, ctx } = await harness([fakeProc([]), fakeProc([])], { gh: { code: 0, stdout: 'gho_machine_token_1\n', stderr: '' } })
  const run = job({ packagesToken: undefined }, [{ asset: 'site', history: false, install: true, npmLatest: true }])
  await runCheckJob(run, { ...ctx, psiKey: undefined })
  expect(h.finished[0]?.[0]).toMatchObject({ asset: 'www', stderr: NO_PSI_KEY })
  expect(h.spawned[0]!.env).not.toHaveProperty('PSI_KEY')
  expect(h.exec.find(e => e.argv[1]?.endsWith('npm-latest.ts'))?.env).toEqual({ NODE_AUTH_TOKEN: 'gho_machine_token_1' })
  // the install reads with the machine's own npm config: nothing added to the repo's .npmrc, no token in its env
  expect(h.npmrcDuringInstall).toBe('@acme:registry=https://npm.pkg.github.com\n')
  expect(h.exec.find(e => e.argv[1] === 'install')?.env).not.toHaveProperty('NODE_AUTH_TOKEN')
  expect(JSON.stringify(h.finished)).not.toContain('gho_machine_token_1')
})

test('at start, what an interrupted run left is removed: its folders, and the worktrees of checkouts that pointed there', async () => {
  const home = await mkdtemp(join(tmpdir(), 'runner-leftovers-'))
  dirs.push(home)
  const dataDir = join(home, 'data')
  await mkdir(join(checkRunDir(dataDir, 'old-run'), '.worktrees', 'std-site', 'node_modules'), { recursive: true })
  const calls: string[] = []
  const exec: Exec = async argv => {
    calls.push(argv.join(' '))
    const repo = argv[2]!
    const ours = repo.endsWith('/site') ? `worktree ${join(dataDir, 'checks', 'old-run', '.worktrees', 'std-site')}\n` : ''
    return { code: 0, stdout: `worktree ${repo}\nbranch refs/heads/main\n\n${ours}worktree ${repo}/.worktrees/std-fix\n`, stderr: '' }
  }
  const pruned = await cleanLeftovers(
    dataDir,
    [
      { repo: 'acme/site', path: '~/Projects/acme/site' },
      { repo: 'acme/other', path: '~/Projects/acme/other' },
    ],
    home,
    exec,
  )
  expect(pruned).toBe(1)
  expect(await gone(checkRunDir(dataDir, 'old-run'))).toBe(true)
  // only the checkout with a worktree of ours is pruned; a fix run's worktree is never removed
  expect(calls.filter(c => c.endsWith('worktree prune'))).toEqual([`git -C ${join(home, 'Projects/acme/site')} worktree prune`])
  expect(calls.some(c => c.includes('remove'))).toBe(false)
})

test('a program past its limit is killed with everything it started', async () => {
  const home = await mkdtemp(join(tmpdir(), 'runner-exec-'))
  dirs.push(home)
  const pidFile = join(home, 'child.pid')
  const started = Date.now()
  const done = await bunExec(['sh', '-c', `sleep 30 & echo $! > ${pidFile}; wait`], { timeoutMs: 300 })
  expect(done.code).toBe(124)
  expect(Date.now() - started).toBeLessThan(10_000)
  const child = Number((await readFile(pidFile, 'utf8')).trim())
  await Bun.sleep(50)
  expect(() => process.kill(child, 0)).toThrow()
})

/** A member's run: no App token of any kind, no bypass secret; the machine reads with its own sign-in. */
const membersJob = (checkouts: CheckJob['checkouts'] = [{ asset: 'site', history: false, install: false, npmLatest: false }]) =>
  job(
    {
      sources: [{ id: 'src-1', repo: 'acme/packs', sha: 'abc1234' }],
      githubToken: undefined,
      packagesToken: undefined,
      assets: [
        { id: 'site', kind: 'repo', repo: 'acme/site', appDir: 'apps/web' },
        { id: 'www', kind: 'website', url: 'https://acme.sk' },
      ],
    },
    checkouts,
    true,
  )

const signedIn = { code: 0, stdout: 'gho_member_token_1\n', stderr: '' }
const authOf = (env: Record<string, string> | undefined) =>
  env?.GIT_CONFIG_VALUE_0 ? Buffer.from(env.GIT_CONFIG_VALUE_0.split(' ').at(-1)!, 'base64').toString() : undefined

test('a member’s run clones the repo and private pack source with the machine’s own gh sign-in, and checks get no GH_TOKEN', async () => {
  const { h, ctx } = await harness([fakeProc([]), fakeProc([])], { local: false, gh: signedIn })
  await runCheckJob(membersJob(), ctx)
  const clones = h.exec.filter(e => e.argv[1] === 'clone')
  expect(clones.map(e => e.argv.find(a => a.endsWith('.git')))).toEqual(['https://github.com/acme/packs.git', 'https://github.com/acme/site.git'])
  expect(clones.map(e => authOf(e.env))).toEqual(['x-access-token:gho_member_token_1', 'x-access-token:gho_member_token_1'])
  // gh in the checks reads with the person's own login: no token is put in their environment
  for (const spawned of h.spawned) expect(spawned.env).not.toHaveProperty('GH_TOKEN')
  expect(h.finished[0]?.map(o => [o.asset, o.exitCode, o.error])).toEqual([
    ['www', 0, undefined],
    ['site', 0, undefined],
  ])
  expect(JSON.stringify([h.finished, h.logs])).not.toContain('gho_member_token_1')
})

test('a repo the member’s own GitHub access can’t read isn’t checked, and its outcome says so; the rest go on', async () => {
  const { h, ctx } = await harness([fakeProc([])], { local: false, gh: signedIn, failing: ['acme/site.git'] })
  await runCheckJob(membersJob(), ctx)
  expect(h.events).not.toContain('check site')
  expect(h.events).toContain('check www')
  const site = h.finished[0]!.find(o => o.asset === 'site')!
  expect(site).toMatchObject({ exitCode: 1, error: expect.stringMatching(/^your GitHub account can't read acme\/site: fatal: /) })
})

test('a private pack source the member can’t read fails the run with why, naming a missing gh sign-in', async () => {
  const { h, ctx } = await harness([], { local: false, failing: ['acme/packs.git'] })
  await runCheckJob(membersJob(), ctx)
  expect(h.spawned).toEqual([])
  expect(h.finished[0]).toEqual([
    {
      asset: 'setup',
      exitCode: 1,
      error: expect.stringContaining("your GitHub account can't read the pack source acme/packs (this machine has no gh sign-in: run `gh auth login`)"),
      stderr: '',
    },
  ])
})
