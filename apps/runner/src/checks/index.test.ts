import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Api, CheckJob, CheckOutcome } from '../api/index.ts'
import type { Proc, Spawn } from '../jobs/index.ts'
import { assetsInOrder, businessFile, checkRunDir, type Exec, gitAuthEnv, installCommand, npmLatestScript, runCheckJob } from './index.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const result = (asset: string, item: string) => JSON.stringify({ type: 'result', asset, item, state: 'pass', evidence: 'ok' })

const job = (over: Partial<CheckJob['request']> = {}, checkouts: CheckJob['checkouts'] = []): CheckJob => ({
  id: 'run-1234-5678',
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
  psiKey: 'psi-key-0123456789',
  checkouts,
})

/** A process whose stdout is the given lines; `hold` keeps it running until it is killed. */
function fakeProc(lines: string[], { code = 0, stderr = '', hold = false } = {}): Proc & { killed: boolean } {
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
  }
  return proc
}

interface Spawned {
  argv: string[]
  env: Record<string, string>
  business: { assets: Record<string, unknown>[] }
}

async function harness(procs: Proc[], { local = true, replies = [] as ({ stop: boolean } | Error)[], failing = [] as string[] } = {}) {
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
  const spawn: Spawn = (argv, { env = {} }) => {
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
  expect(h.exec[0]!.env).toEqual(gitAuthEnv('ghs_source_token_1'))
  expect(JSON.stringify(h.exec.map(e => e.argv))).not.toContain('ghs_')

  // the website: checked first, with its bypass secret and nothing of a repo set up yet
  const [website, repo] = h.spawned
  expect(website!.argv).toEqual(['/opt/bun', '/opt/just-standards/engine/cli/standards.ts', 'check', 'acme', '--json', '--workspace', ws, '--asset', 'www'])
  expect(website!.env).toEqual({ GH_TOKEN: 'ghs_repo_token_123', PSI_KEY: 'psi-key-0123456789', STANDARDS_SECRET_CHECK_BYPASS: 'bypass-secret-0123456789' })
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
  expect(repo!.env).toEqual({ GH_TOKEN: 'ghs_repo_token_123', PSI_KEY: 'psi-key-0123456789' })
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
