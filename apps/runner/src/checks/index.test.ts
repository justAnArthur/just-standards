import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Api, ApiError, type CheckJob, type CheckOutcome, ReportOutOfStep, type Refusal } from '../api/index.ts'
import type { Proc, Spawn } from '../jobs/index.ts'
import { gitAuthEnv } from '../git/index.ts'
import { type FakeRepo, fakeGithub, hungLfs, lfsFiles, listener, localOrigin, marks, sha } from '../testing/fixtures.ts'
import { gate } from '../trust/index.ts'
import { env } from 'just-standards/env'
import { installCommand } from 'just-standards/install'
import { assetsInOrder, bunExec, businessFile, checkRunDir, cleanLeftovers, type Exec, NO_PSI_KEY, npmLatestScript, runCheckJob } from './index.ts'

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

const SITE: FakeRepo = { id: 1, owner: 10, repo: 'acme/site', main: [sha('a')] }
const PACKS: FakeRepo = { id: 2, owner: 10, repo: 'acme/packs', main: [`abc1234${'0'.repeat(33)}`] }

interface Spawned {
  argv: string[]
  env: Record<string, string>
  business: { assets: Record<string, unknown>[] }
}

async function harness(
  procs: Proc[],
  { replies = [] as ({ stop: boolean } | Error)[], failing = [] as string[], gh = { code: 1, stdout: '', stderr: 'not logged in' }, own = [] as Proc[] } = {},
) {
  const home = await mkdtemp(join(tmpdir(), 'runner-checks-'))
  dirs.push(home)
  const repoDir = join(home, 'Projects', 'acme', 'site')
  const h = {
    spawned: [] as Spawned[],
    /** The checks that run a repo's own programs, kept apart from the others. */
    programs: [] as Spawned[],
    exec: [] as { argv: string[]; cwd?: string; env?: Record<string, string> }[],
    npmrcDuringInstall: undefined as string | undefined,
    reports: [] as { from: number; lines: string[] }[],
    finished: [] as CheckOutcome[][],
    refused: [] as Refusal[],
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
    refuse: async (_token: string, _kind: string, _run: string, refusal: Refusal) => {
      h.refused.push(refusal)
      return true
    },
  } as unknown as Api
  const exec: Exec = async (given, options = {}) => {
    // git in a checkout runs none of its programs: told apart from the command itself
    const quiet = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']
    const argv = given[0] === 'git' && given.slice(1, 5).join() === quiet.join() ? ['git', ...given.slice(5)] : given
    if (given.includes(repoDir)) throw new Error(`git in a checkout of the person's: ${given.join(' ')}`)
    h.exec.push({ argv, ...options })
    const did = argv[0] === 'git' && argv.find(arg => ['clone', 'ls-remote', 'fetch', 'worktree', 'checkout'].includes(arg))
    if (did) h.events.push(`git ${did}`)
    const line = argv.join(' ')
    if (failing.some(word => line.includes(word))) return { code: 128, stdout: '', stderr: `fatal: ${failing.join(' ')} said no` }
    // no gh sign-in on this machine, unless a test gives one
    if (argv[0] === 'gh') return gh
    if (argv.includes('rev-parse')) return { code: 0, stdout: `${sha('a')}\n`, stderr: '' }
    if (argv.includes('ls-remote')) return { code: 0, stdout: 'ref: refs/heads/main\tHEAD\nabc\tHEAD\n', stderr: '' }
    const target =
      argv.includes('worktree') && argv.includes('add') ? argv.at(-2) : argv[1] === 'clone' && argv.at(-1)!.includes('.worktrees') ? argv.at(-1) : undefined
    if (target) {
      // the repo's files: a monorepo with its lockfile at the root
      await mkdir(join(target, 'apps', 'web'), { recursive: true })
      await writeFile(join(target, 'bun.lock'), '{}')
      await writeFile(join(target, '.npmrc'), '@acme:registry=https://npm.pkg.github.com\n')
    }
    if (argv[1] === 'install') {
      h.events.push('install')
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
    if (argv.includes('only')) {
      h.programs.push({ argv, env, business })
      h.events.push(`programs ${argv.at(-1)}`)
      return own.shift() ?? fakeProc([])
    }
    h.spawned.push({ argv, env, business })
    h.events.push(`check ${argv.at(-1)}`)
    return procs.shift()!
  }
  const config = join(home, 'config')
  await marks(config, [SITE], [PACKS])
  const github = fakeGithub([SITE, PACKS])
  const ctx = {
    gate: gate(config, github.fetch),
    client,
    token: 'jsr_x',
    home,
    dataDir: join(home, 'data'),
    standards: ['/opt/bun', '/opt/just-standards/engine/cli/standards.ts'],
    spawn,
    exec,
    which: () => null,
    psiKey: 'psi-key-0123456789',
    // the runner's environment: only the allowlisted part reaches a check
    environment: {
      PATH: '/usr/bin',
      HOME: home,
      CLAUDE_CONFIG_DIR: join(home, '.claude'),
      // how its checks start Chromium, on a machine whose container is the boundary
      STANDARDS_CHROMIUM: '/opt/chromium',
      STANDARDS_CHROMIUM_NO_SANDBOX: '1',
      CHROME_DEVEL_SANDBOX: '/opt/chrome-sandbox',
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
  return { h, ctx, home, repoDir, github, config }
}

const gone = (path: string) =>
  stat(path).then(
    () => false,
    () => true,
  )

test('websites first and alone with their bypass secret, then each repo in a fresh clone, installed', async () => {
  const { h, ctx, home } = await harness([fakeProc([result('www', 'seo/title')]), fakeProc([result('site', 'code-quality/gitignore'), 'a log line'])], {
    own: [fakeProc([result('site', 'code-quality/lint')], { stderr: 'eslint warned' })],
  })
  const run = job({}, [{ asset: 'site', history: true, install: true, npmLatest: true }])
  // a data folder made earlier, open to others
  await mkdir(ctx.dataDir)
  await chmod(ctx.dataDir, 0o755)
  await runCheckJob(run, ctx)
  expect((await stat(ctx.dataDir)).mode & 0o777).toBe(0o700)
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
  const base = {
    PATH: '/usr/bin',
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    STANDARDS_CHROMIUM: '/opt/chromium',
    STANDARDS_CHROMIUM_NO_SANDBOX: '1',
    CHROME_DEVEL_SANDBOX: '/opt/chrome-sandbox',
  }
  expect(website!.env).toEqual({
    ...base,
    GH_TOKEN: 'ghs_repo_token_123',
    PSI_KEY: 'psi-key-0123456789',
    STANDARDS_SECRET_CHECK_BYPASS: 'bypass-secret-0123456789',
  })
  expect(h.spawnOptions).toEqual(Array.from({ length: 3 }, () => ({ onlyEnv: true, group: true })))
  expect(website!.business.assets).toEqual([
    { id: 'site', kind: 'repo', repo: 'acme/site' },
    { id: 'www', kind: 'website', url: 'https://acme.sk', check_bypass: 'check-bypass' },
  ])
  expect(h.events.slice(0, 4)).toEqual(['git clone', 'git checkout', 'check www', 'git clone'])

  // the repo: from GitHub's address, with its history
  expect(h.exec.filter(e => e.argv[1] === 'clone')[1]!.argv).toEqual([
    'git',
    'clone',
    '--quiet',
    '--no-checkout',
    '--no-single-branch',
    'https://github.com/acme/site.git',
    worktree,
  ])
  // private packages read before the install, the install at the lockfile with its scripts off, after all that holds a token
  const npm = h.exec.find(e => e.argv.includes('/opt/just-standards/engine/cli/npm-latest.ts'))!
  // Bun starts away from the folder it is given in
  expect(npm.argv.slice(0, 2)).toEqual(['/bin/sh', expect.stringMatching(/\/engine\/cli\/start\.sh$/)])
  expect(npm.argv.slice(4)).toEqual([worktree, join(ws, '.state', 'npm-latest.json')])
  expect(npm.env).toEqual({ NODE_AUTH_TOKEN: 'ghs_packages_token_123' })
  const install = h.exec.find(e => e.argv[1] === 'install')!
  expect(install.argv).toEqual([process.execPath, 'install', '--frozen-lockfile', '--ignore-scripts'])
  expect(install.cwd).toBe(worktree)
  expect(h.events.slice(-3)).toEqual(['check site', 'install', 'programs site'])
  // it gets no token, nor any of the runner's variables: its packages come from this machine's own address
  expect(install).toMatchObject({ onlyEnv: true })
  expect(JSON.stringify(install.env)).not.toMatch(/ghs_|ghp_|TOKEN|RUNNER_SECRET/)
  expect(h.npmrcDuringInstall).toMatch(/^@acme:registry=http:\/\/127\.0\.0\.1:\d+\/[\w-]{36}\n$/)
  // then the repo's own linter and tsc, with no token and no key
  expect(h.programs[0]!.argv.slice(2)).toEqual(['check', 'acme', '--json', '--workspace', ws, '--repo-code', 'only', '--asset', 'site'])
  expect(h.programs[0]!.env).toEqual(base)
  expect(h.programs[0]!.business.assets).toEqual(repo!.business.assets)
  expect(repo!.argv.slice(-4)).toEqual(['--repo-code', 'skip', '--asset', 'site'])
  expect(repo!.env).toEqual({ ...base, GH_TOKEN: 'ghs_repo_token_123', PSI_KEY: 'psi-key-0123456789' })
  expect(repo!.business.assets[0]).toEqual({ id: 'site', kind: 'repo', repo: 'acme/site', path: join(worktree, 'apps/web') })
  expect(repo!.business.assets[1]).not.toHaveProperty('check_bypass')

  // every line reported in order, from where the app is
  const lines = h.reports.flatMap(r => r.lines)
  expect(lines).toEqual([result('www', 'seo/title'), result('site', 'code-quality/gitignore'), 'a log line', result('site', 'code-quality/lint')])
  for (const [i, r] of h.reports.entries()) expect(r.from).toBe(h.reports.slice(0, i).reduce((n, p) => n + p.lines.length, 0))
  expect(h.finished).toEqual([
    [
      { asset: 'www', exitCode: 0, stderr: '' },
      { asset: 'site', exitCode: 0, stderr: 'site: installed with `bun install --frozen-lockfile --ignore-scripts` in the repo root\neslint warned' },
    ],
  ])

  // nothing left behind
  expect(await gone(dir)).toBe(true)
  expect(h.logs.join('\n')).not.toMatch(/ghs_|bypass-secret|psi-key/)
})

test('a repo is cloned with the run’s token, with its history when an item reads it', async () => {
  const { h, ctx, home } = await harness([fakeProc([])])
  const run = job({ onlyAssets: ['site'] }, [{ asset: 'site', history: true, install: false, npmLatest: false }])
  await runCheckJob(run, ctx)
  const into = join(checkRunDir(join(home, 'data'), run.id), '.worktrees', 'std-site')
  const clone = h.exec.find(e => e.argv[1] === 'clone' && e.argv.includes('https://github.com/acme/site.git'))!
  expect(clone.argv).toEqual(['git', 'clone', '--quiet', '--no-checkout', '--no-single-branch', 'https://github.com/acme/site.git', into])
  expect(clone.env).toMatchObject(gitAuthEnv('ghs_repo_token_123'))
  expect(h.exec.some(e => e.argv[1] === 'install')).toBe(false)
  expect(h.spawned.map(s => s.argv.at(-1))).toEqual(['site'])
  expect(await gone(into)).toBe(true)
})

test('a clone that fails is said in the log, and the asset is still checked, on GitHub', async () => {
  const { h, ctx } = await harness([fakeProc([])], { failing: ['acme/site.git'] })
  await runCheckJob(job({ onlyAssets: ['site'] }, [{ asset: 'site', history: false, install: true, npmLatest: false }]), ctx)
  expect(h.spawned[0]!.business.assets[0]).toEqual({ id: 'site', kind: 'repo', repo: 'acme/site' })
  expect(h.finished[0]![0]!.stderr).toContain("couldn't clone acme/site, so its checks read it on GitHub")
})

test('a pack source that won’t clone ends the run with why, its token redacted, and leaves nothing behind', async () => {
  const { h, ctx, home } = await harness([], { failing: ['acme/packs.git'] })
  const run = job()
  await runCheckJob(run, ctx)
  expect(h.spawned).toEqual([])
  expect(h.finished).toEqual([[{ asset: 'setup', exitCode: 1, error: expect.stringContaining("couldn't get the pack source acme/packs"), stderr: '' }]])
  expect(await gone(checkRunDir(join(home, 'data'), run.id))).toBe(true)
})

test('a missing CLI ends the run saying so, and its folder is removed', async () => {
  const { h, ctx, home } = await harness([])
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
  expect(await gone(checkRunDir(join(home, 'data'), run.id))).toBe(true)
})

test('when the app says the run ended, its checks are stopped, the rest skipped, and no finish is sent', async () => {
  const held = fakeProc([result('www', 'seo/title')], { hold: true })
  const { h, ctx, home } = await harness([held])
  // the app says so while the first check runs; before one runs, see the next test
  ctx.client.reportCheck = async () => ({ stop: h.spawned.length > 0 })
  const run = job()
  await runCheckJob(run, ctx)
  expect(held.killed).toBe(true)
  expect(h.spawned).toHaveLength(1)
  expect(h.finished).toEqual([])
  expect(await gone(checkRunDir(join(home, 'data'), run.id))).toBe(true)
})

test('a run that is over by the time a program would start starts none: no check, no git, no install', async () => {
  // stopped by the app, refused by it, out of time, or the runner leaving: each while the repo is set up, after everything else was asked
  const ends = ['app', 'refused', 'time', 'signal'] as const
  for (const how of ends) {
    for (const at of ['clone', 'before the check'] as const) {
      const { h, ctx } = await harness([fakeProc([]), fakeProc([], { hold: true })])
      let over = false
      ctx.client.reportCheck = async () => {
        if (over && how === 'refused') throw new ApiError('no', 400)
        return { stop: over && how === 'app' }
      }
      const end = async () => {
        over = true
        if (how === 'signal') h.signals.emit('SIGTERM')
        await Bun.sleep(how === 'time' ? 400 : 100)
      }
      const [exec, stands] = [ctx.exec, ctx.gate.stands]
      ctx.exec = async (argv, options) => {
        const done = await exec(argv, options)
        if (at === 'clone' && argv.includes('clone') && argv.some(arg => arg.includes('acme/site'))) await end()
        return done
      }
      ctx.gate.stands = async (...asked) => {
        if (at === 'before the check') await end()
        return stands(...asked)
      }
      await runCheckJob(job({}, [{ asset: 'site', history: false, install: true, npmLatest: true }]), {
        ...ctx,
        // a quiet run reports every 30 ms by this clock
        now: () => Date.now() * 100,
        ...(how === 'time' ? { maxMs: 300 } : {}),
      })
      const after = h.exec.slice(h.exec.findLastIndex(({ argv }) => argv.includes('clone')) + 1).map(({ argv }) => argv.join(' '))
      expect([how, at, h.spawned.length, h.programs.length, after.filter(line => !line.includes('rev-parse') || at === 'clone')]).toEqual([how, at, 1, 0, []])
      if (how === 'time') expect(h.finished[0]!.at(-1)!.error).toContain('ran out of time')
      if (how === 'signal') expect(h.finished[0]!.at(-1)!.error).toBeDefined()
    }
  }
}, 30_000)

test("a run that ends while a member's repo or packs are cloned says why it ended, not that their GitHub account can't read them", async () => {
  for (const [what, reads] of [
    ['acme/site', 'site'],
    ['acme/packs', 'setup'],
  ] as const) {
    for (const how of ['signal', 'refused'] as const) {
      const { h, ctx } = await harness([fakeProc([])], { gh: { code: 0, stdout: 'gho_own_token_1', stderr: '' } })
      let over = false
      ctx.client.reportCheck = async () => {
        if (over && how === 'refused') throw new ApiError('no such run', 400)
        return { stop: false }
      }
      const exec = ctx.exec
      ctx.exec = async (argv, options) => {
        if (!argv.includes('clone') || !argv.some(arg => arg.includes(what))) return exec(argv, options)
        over = true
        if (how === 'signal') h.signals.emit('SIGTERM')
        await Bun.sleep(100)
        return { code: 128, stdout: '', stderr: 'fatal: cut off' }
      }
      const run = job({ sources: [{ id: 'src-1', repo: 'acme/packs', sha: 'abc1234' }], githubToken: undefined, packagesToken: undefined }, [], true)
      await runCheckJob(run, { ...ctx, now: () => Date.now() * 100 })
      const said = h.finished[0]!.find(({ asset }) => asset === reads)!.error
      expect([what, how, said]).toEqual([
        what,
        how,
        expect.stringContaining(how === 'signal' ? 'the runner was stopped on this machine' : 'the app refused a report of this run'),
      ])
    }
  }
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
    argv: ['corepack', 'yarn', 'install', '--immutable', '--mode=skip-build'],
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
  const { h, ctx, home } = await harness([held])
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
  expect(h.exec.find(e => e.argv.some(arg => arg.endsWith('npm-latest.ts')))?.env).toEqual({ NODE_AUTH_TOKEN: 'gho_machine_token_1' })
  // the install reads with the machine's own npm config: nothing added to the repo's .npmrc, no token in its env
  expect(h.npmrcDuringInstall).toBe('@acme:registry=https://npm.pkg.github.com\n')
  expect(h.exec.find(e => e.argv[1] === 'install')?.env).not.toHaveProperty('NODE_AUTH_TOKEN')
  expect(JSON.stringify(h.finished)).not.toContain('gho_machine_token_1')
})

test('at start, what an interrupted run left is removed, and the runner’s own clones forget its worktrees', async () => {
  const home = await mkdtemp(join(tmpdir(), 'runner-leftovers-'))
  dirs.push(home)
  const dataDir = join(home, 'data')
  await mkdir(join(checkRunDir(dataDir, 'old-run'), '.worktrees', 'std-site', 'node_modules'), { recursive: true })
  await mkdir(join(dataDir, 'repos', '1'), { recursive: true })
  const calls: string[] = []
  const exec: Exec = async argv => (calls.push(argv.join(' ')), { code: 0, stdout: '', stderr: '' })
  expect(await cleanLeftovers(dataDir, [], exec)).toEqual({ runs: 1, checkouts: 0 })
  expect(await gone(checkRunDir(dataDir, 'old-run'))).toBe(true)
  expect(calls).toEqual([`git -c core.hooksPath=/dev/null -c core.fsmonitor=false -C ${join(dataDir, 'repos/1')} worktree prune`])
})

test('at start, the data folder is made private, one made open earlier too', async () => {
  const home = await mkdtemp(join(tmpdir(), 'runner-private-'))
  dirs.push(home)
  const dataDir = join(home, 'data')
  await mkdir(dataDir)
  await chmod(dataDir, 0o755)
  await cleanLeftovers(dataDir, [], async () => ({ code: 0, stdout: '', stderr: '' }))
  expect((await stat(dataDir)).mode & 0o777).toBe(0o700)
})

test('at start, the entries an older runner left in your checkout go; your own worktrees’ entries stay', async () => {
  const home = await mkdtemp(join(tmpdir(), 'runner-entries-'))
  dirs.push(home)
  const dataDir = join(home, 'data')
  const checkout = join(home, 'site')
  const git = (...args: string[]) => {
    const done = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-C', checkout, ...args])
    if (!done.success) throw new Error(done.stderr.toString())
    return done.stdout.toString()
  }
  await mkdir(checkout)
  git('init', '--quiet')
  git('commit', '--quiet', '--allow-empty', '-m', 'one')
  // as a runner before 0.8 placed them
  git('worktree', 'add', '--quiet', '--detach', join(checkRunDir(dataDir, 'old-run'), '.worktrees', 'std-site'))
  git('worktree', 'add', '--quiet', '--detach', join(home, 'mine'))
  // yours is stale too, and `git worktree prune` would forget it
  await rm(join(home, 'mine'), { recursive: true })
  const exec: Exec = async () => ({ code: 0, stdout: '', stderr: '' })
  expect(await cleanLeftovers(dataDir, [checkout], exec)).toEqual({ runs: 1, checkouts: 1 })
  const listed = git('worktree', 'list', '--porcelain')
  expect(listed).not.toContain('std-site')
  expect(listed).toContain('/mine\n')
  expect(await cleanLeftovers(dataDir, [checkout], exec)).toEqual({ runs: 0, checkouts: 0 })
})

test('a run’s folder is one folder directly in checks, whatever the app calls the run', async () => {
  for (const id of ['../../victim', '..', '.', 'a/b', '', 'a\0b', '/etc']) expect(() => checkRunDir('/data', id)).toThrow('can’t be called')
  expect(checkRunDir('/data', 'run-1')).toBe('/data/checks/run-1')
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
  const { h, ctx } = await harness([fakeProc([]), fakeProc([])], { gh: signedIn })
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
  const { h, ctx } = await harness([fakeProc([])], { gh: signedIn, failing: ['acme/site.git'] })
  await runCheckJob(membersJob(), ctx)
  expect(h.events).not.toContain('check site')
  expect(h.events).toContain('check www')
  const site = h.finished[0]!.find(o => o.asset === 'site')!
  expect(site).toMatchObject({ exitCode: 1, error: expect.stringMatching(/^your GitHub account can't read acme\/site: fatal: /) })
})

test('a private pack source the member can’t read fails the run with why, naming a missing gh sign-in', async () => {
  const { h, ctx } = await harness([], { failing: ['acme/packs.git'] })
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

describe('a run of code nobody marked as trusted here', () => {
  const OTHER: FakeRepo = { id: 5, owner: 50, repo: 'acme/other', main: [sha('b')] }
  const both = () =>
    job({
      expected: ['site', 'other', 'www'].map(asset => ({ asset, item: 'code-quality/lint', version: 1 })),
      assets: [
        { id: 'site', kind: 'repo', repo: 'acme/site' },
        { id: 'other', kind: 'repo', repo: 'acme/other' },
        { id: 'www', kind: 'website', url: 'https://acme.sk' },
      ],
    })

  test('is refused whole, before anything is cloned, installed or started, naming every repo and how to mark it', async () => {
    const { h, ctx, home, config, github } = await harness([])
    github.repos.push(OTHER)
    await marks(config, [])
    const run = both()
    await runCheckJob(run, ctx)
    expect(h.exec).toEqual([])
    expect(h.spawned).toEqual([])
    expect(h.finished).toEqual([])
    expect(await gone(checkRunDir(join(home, 'data'), run.id))).toBe(true)
    expect(h.refused).toEqual([
      {
        reason: 'untrusted',
        repos: [
          { kind: 'repo', repo: 'acme/site', why: 'not-marked' },
          { kind: 'repo', repo: 'acme/other', why: 'not-marked' },
          { kind: 'pack', repo: 'acme/packs', commit: 'abc1234', why: 'not-marked' },
        ],
        message: expect.stringContaining(
          '`just-standards-runner trust acme/site`, `just-standards-runner trust acme/other`, `just-standards-runner trust pack acme/packs@abc1234`',
        ),
      },
    ])
    expect(h.logs.join('\n')).toContain("acme/other isn't marked as trusted on this computer")
  })

  test('one of them unmarked is enough; a website alone needs no mark', async () => {
    const { h, ctx, github } = await harness([])
    github.repos.push(OTHER)
    await runCheckJob(both(), ctx)
    expect(h.refused[0]!.repos).toEqual([{ kind: 'repo', repo: 'acme/other', why: 'not-marked' }])
    expect([h.exec, h.spawned]).toEqual([[], []])

    const alone = await harness([fakeProc([])])
    await marks(alone.config, [])
    await runCheckJob(job({ sources: [], onlyAssets: ['www'] }), alone.ctx)
    expect(alone.h.refused).toEqual([])
    expect(alone.h.spawned).toHaveLength(1)
  })

  test('an app that knows no refusals hears the same as how the run ended', async () => {
    const { h, ctx, config } = await harness([])
    await marks(config, [])
    ctx.client.refuse = async () => false
    await runCheckJob(job(), ctx)
    expect(h.finished).toEqual([[{ asset: 'setup', exitCode: 1, error: expect.stringContaining('just-standards-runner trust acme/site'), stderr: '' }]])
    expect(h.exec).toEqual([])
  })
})

describe("code that isn't the marked repo's own", () => {
  const only = job({ sources: [], onlyAssets: ['site'] })

  test('your checkouts are never asked: a folder can claim any origin, and its git settings can name programs', async () => {
    const { h, ctx } = await harness([fakeProc([])])
    await runCheckJob(only, ctx)
    expect(
      h.exec.filter(e => e.argv[0] === 'git').map(e => e.argv.find(arg => ['clone', 'rev-parse', 'ls-remote', 'fetch', 'checkout'].includes(arg))),
    ).toEqual(['clone', 'rev-parse', 'checkout', 'rev-parse'])
    expect(h.exec.find(e => e.argv[1] === 'clone')!.argv.at(-2)).toBe('https://github.com/acme/site.git')
  })

  test('a mark taken off, a transfer or another commit between the two steps: its own programs are not run', async () => {
    const changes: ((github: ReturnType<typeof fakeGithub>, config: string) => unknown)[] = [
      (_github, config) => marks(config, []),
      github => (github.repos[0] = { ...SITE, owner: 66, repo: 'buyer/site', was: ['acme/site'] }),
      github => (github.repos[0] = { ...SITE, main: [sha('b')] }),
    ]
    for (const change of changes) {
      const { h, ctx, github, config } = await harness([fakeProc([])])
      const spawn = ctx.spawn
      ctx.spawn = (argv, options) => ({ ...spawn(argv, options), exited: Promise.resolve(change(github, config)).then(() => 0) })
      await runCheckJob(job({ sources: [], onlyAssets: ['site'] }, [{ asset: 'site', history: false, install: true, npmLatest: false }]), ctx)
      expect(h.spawned).toHaveLength(1)
      expect([h.programs, h.events.includes('install')]).toEqual([[], false])
      expect(h.finished[0]![0]).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("its own linter and tsc weren't run") })
    }
  })

  test('a pack source whose mark is gone by the time it is there runs nothing', async () => {
    const { h, ctx, github } = await harness([])
    const real = ctx.exec
    ctx.exec = (argv, options) => {
      if (argv.includes('checkout')) github.repos[1] = { ...PACKS, owner: 66 }
      return real(argv, options)
    }
    await runCheckJob(job(), ctx)
    expect(h.spawned).toEqual([])
    expect(h.finished[0]).toEqual([{ asset: 'setup', exitCode: 1, error: expect.stringContaining('has another owner than when you marked it'), stderr: '' }])
  })

  test("a commit of a fork's pull request, which GitHub serves under the repo's name, isn't checked", async () => {
    const { h, ctx, github } = await harness([])
    github.repos[0] = { ...SITE, main: [sha('b')], others: [sha('a')] }
    await runCheckJob(only, ctx)
    expect(h.spawned).toEqual([])
    expect(h.finished[0]).toEqual([
      {
        asset: 'site',
        exitCode: 1,
        error: "acme/site wasn't checked: its commit aaaaaaaaaaaa isn't in the main branch of acme/site, as GitHub has it",
        stderr: '',
      },
    ])
  })
})

test('a refusal nobody answered is sent again, and never turned into a failed run: the app may have given it away', async () => {
  const { h, ctx, config } = await harness([])
  await marks(config, [])
  let asked = 0
  ctx.client.refuse = async () => {
    asked++
    throw new ApiError('could not reach https://app.test: socket hang up', 0)
  }
  await runCheckJob(job(), { ...ctx, sleep: async () => undefined })
  expect(asked).toBeGreaterThan(5)
  expect([h.finished, h.exec]).toEqual([[], []])
})

const gitLfs = Bun.which('git-lfs')
const NO_LFS = 'git-lfs is not installed, so that no LFS server outside GitHub is reached is not tested'
if (!gitLfs) console.warn(`NOT TESTED: ${NO_LFS}`)

test.skipIf(!gitLfs && !env().CI)('a repo whose .lfsconfig names a server outside GitHub is not checked out, and nothing reaches the server', async () => {
  if (!gitLfs) throw new Error(NO_LFS)
  const server = listener()
  const { h, ctx, home, github } = await harness([])
  const origin = await localOrigin(home, 'acme/site', lfsFiles(server.url))
  github.repos[0] = { ...SITE, main: [origin.head] }
  const mocked = ctx.exec
  const exec: Exec = (argv, options) => (argv[0] === 'git' && argv.join(' ').match(/acme\/site\.git|std-site/) ? bunExec(argv, options) : mocked(argv, options))
  try {
    await runCheckJob(job({ onlyAssets: ['site'], sources: [] }, [{ asset: 'site', history: false, install: false, npmLatest: false }]), { ...ctx, exec })
    expect(server.requests).toEqual([])
    expect(h.spawned).toEqual([])
    expect(h.finished).toEqual([[expect.objectContaining({ asset: 'site', error: expect.stringContaining('no checkout of') })]])
  } finally {
    origin.restore()
    server.stop()
  }
})

test('a check run stopped while git downloads LFS files ends the download', async () => {
  const { h, ctx, home } = await harness([fakeProc([]), fakeProc([])])
  const hung = await hungLfs(home)
  const download = hung.started().then(pid => (h.signals.emit('SIGTERM'), pid))
  const exec = ctx.exec
  // the repo is checked out by the runner's real programs, where its LFS download hangs
  ctx.exec = (argv, options) =>
    argv.includes('checkout') && argv.some(arg => arg.includes('std-site'))
      ? bunExec(['git', ...hung.add], { ...options, env: { ...options?.env, ...hung.env } })
      : exec(argv, options)
  await runCheckJob(job(), ctx)
  const pid = await download
  await Bun.sleep(200)
  expect(() => process.kill(pid, 0)).toThrow()
  expect(h.exits).toEqual([143])
}, 10_000)
