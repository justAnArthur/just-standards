import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Fetch } from './api/index.ts'
import { main, type Deps, version } from './cli.ts'
import { bunGit } from './jobs/index.ts'
import { type FakeRepo, fakeGithub, marks, sha } from './testing/fixtures.ts'
import type { Trusted } from './trust/index.ts'

const homes: string[] = []
afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

interface Harness {
  home: string
  configDir: string
  out: string[]
  err: string[]
  requests: Array<{ url: string; body: unknown; authorization?: string }>
  sleeps: number[]
  commands: string[]
  claims: number
  checkClaims: number
  deps: Partial<Deps>
}

/** A temp HOME, a fake clock that moves on sleep, a fetch answering from a list, and a recording command runner. */
async function harness(responses: Array<[number, unknown]>, platform: NodeJS.Platform = 'darwin'): Promise<Harness> {
  const home = await mkdtemp(join(tmpdir(), 'runner-cli-'))
  homes.push(home)
  let clock = Date.parse('2026-12-06T10:00:00.000Z')
  const h: Harness = {
    home,
    configDir: join(home, '.config', 'just-standards-runner'),
    out: [],
    err: [],
    requests: [],
    sleeps: [],
    commands: [],
    claims: 0,
    checkClaims: 0,
    deps: {},
  }
  const fetchFake: Fetch = async (url, init) => {
    const headers = init.headers as Record<string, string>
    // Between heartbeats the runner asks for fix runs: none waits, unless a test says otherwise.
    if (url.endsWith('/api/v1/runner/jobs/claim')) {
      h.claims += 1
      return new Response(null, { status: 204 })
    }
    // And for check runs: none waits either.
    if (url.endsWith('/api/v1/runner/checks/claim')) {
      h.checkClaims += 1
      return new Response(null, { status: 204 })
    }
    h.requests.push({ url, body: JSON.parse(String(init.body)), ...(headers.authorization ? { authorization: headers.authorization } : {}) })
    const next = responses.shift()
    if (!next) throw new Error('no more responses')
    return Response.json(next[1], { status: next[0] })
  }
  h.deps = {
    env: { HOME: home, JUST_STANDARDS_URL: 'https://app.test' },
    fetch: fetchFake,
    run: async argv => (h.commands.push(argv.join(' ')), { code: 0, stdout: '', stderr: '' }),
    out: line => h.out.push(line),
    err: line => h.err.push(line),
    sleep: async ms => {
      h.sleeps.push(ms)
      clock += ms
    },
    now: () => new Date(clock),
    platform,
    hostname: 'laptop.local',
    uid: 501,
    command: script => ['/bin/sh', '/opt/engine/cli/start.sh', '/opt/bun/bin/bun', script],
    cliPath: '/opt/runner/src/cli.ts',
  }
  return h
}

const started = {
  deviceCode: 'd'.repeat(43),
  userCode: 'ABCD-2345',
  verificationUri: 'https://app.test/machines/pair',
  verificationUriComplete: 'https://app.test/machines/pair?code=ABCD-2345',
  interval: 5,
  expiresIn: 600,
}
const approved = { status: 'approved', token: 'jsr_secret', machineId: 'm-1', owner: 'octo' }
const workers = [{ id: 'default', label: 'Default', profile: '~/.claude', model: 'sonnet', effort: 'medium', permissionMode: 'acceptEdits', allow: [] }]

describe('connect', () => {
  test('prints the code and URL, polls (backing off on slow_down) until approved, saves the config mode 600', async () => {
    const h = await harness([
      [200, started],
      [202, { status: 'pending' }],
      [429, { status: 'slow_down' }],
      [200, approved],
    ])
    expect(await main(['connect'], h.deps)).toBe(0)

    const printed = h.out.join('\n')
    expect(printed).toContain('https://app.test/machines/pair?code=ABCD-2345')
    expect(printed).toContain('code: ABCD-2345')
    expect(printed).toContain('just-standards-runner start')
    expect(printed).toContain('just-standards-runner service install')
    expect(printed).not.toContain('jsr_secret')

    expect(h.requests[0]).toEqual({ url: 'https://app.test/api/v1/pair/start', body: { name: 'laptop', platform: 'darwin' } })
    expect(h.requests.slice(1).map(r => r.url)).toEqual(Array(3).fill('https://app.test/api/v1/pair/poll'))
    expect(h.sleeps).toEqual([5000, 5000, 10000])

    const file = join(h.configDir, 'config.json')
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ url: 'https://app.test', machineId: 'm-1', token: 'jsr_secret', owner: 'octo', name: 'laptop' })
  })

  test('--name names the machine; a denied pairing saves nothing and exits 1', async () => {
    const h = await harness(
      [
        [200, started],
        [403, { status: 'denied' }],
      ],
      'linux',
    )
    expect(await main(['connect', '--name', 'build box'], h.deps)).toBe(1)
    expect(h.requests[0]?.body).toEqual({ name: 'build box', platform: 'linux' })
    expect(h.err.join('\n')).toContain('denied')
    await expect(stat(join(h.configDir, 'config.json'))).rejects.toThrow()
  })

  test('an expired code exits 1, saying to connect again', async () => {
    const h = await harness([
      [200, started],
      [410, { status: 'expired' }],
    ])
    expect(await main(['connect'], h.deps)).toBe(1)
    expect(h.err.join('\n')).toContain('connect` again')
  })

  test('a server error while polling is retried; the local deadline still ends it', async () => {
    const h = await harness([
      [200, { ...started, expiresIn: 12 }],
      [503, { error: 'Try again.' }],
      [202, { status: 'pending' }],
    ])
    expect(await main(['connect'], h.deps)).toBe(1)
    expect(h.err).toEqual(['Try again.; still waiting', 'The code expired before it was approved; run `just-standards-runner connect` again.'])
  })
})

/** A connected machine: connect against the fake, then reset what was recorded. */
async function connected(responses: Array<[number, unknown]>, platform: NodeJS.Platform = 'darwin'): Promise<Harness> {
  const h = await harness([[200, started], [200, approved], ...responses], platform)
  expect(await main(['connect'], h.deps)).toBe(0)
  h.out.length = 0
  h.requests.length = 0
  h.sleeps.length = 0
  return h
}

describe('start', () => {
  test('heartbeats with profiles and checkouts, logs changes, backs off on errors, stops on 401', async () => {
    const h = await connected([
      [200, { machineId: 'm-1', workers: [], pollAfter: 30 }],
      [200, { machineId: 'm-1', workers, pollAfter: 30 }],
      [200, { machineId: 'm-1', workers, pollAfter: 30 }],
      [500, { error: 'Database down.' }],
      [500, { error: 'Database down.' }],
      [200, { machineId: 'm-1', workers, pollAfter: 30 }],
      [401, { error: 'Unknown token.' }],
    ])
    await mkdir(join(h.home, '.claude'), { recursive: true })
    await mkdir(join(h.home, 'Projects', 'me', 'site', '.git'), { recursive: true })
    await writeFile(join(h.home, 'Projects', 'me', 'site', '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:me/site.git\n')

    expect(await main(['start'], h.deps)).toBe(0)
    expect(h.requests[0]).toEqual({
      url: 'https://app.test/api/v1/runner/heartbeat',
      authorization: 'Bearer jsr_secret',
      body: {
        version,
        platform: 'darwin',
        profiles: [{ configDir: '~/.claude', label: 'default', signedIn: false }],
        checkouts: [{ repo: 'me/site', path: '~/Projects/me/site' }],
        capabilities: ['check', 'trust'],
        trusted: { repos: [], packs: [] },
      },
    })
    // Each 30 s between heartbeats is six asks for a fix run, 5 s apart; a failed heartbeat backs off without asking.
    const between = Array(6).fill(5000)
    expect(h.sleeps).toEqual([...between, ...between, ...between, 30000, 60000, ...between])
    expect(h.claims).toBe(24)
    expect(h.checkClaims).toBe(24)
    const lines = h.out.map(line => line.replace(/^\S+ /, ''))
    expect(lines).toEqual([
      `just-standards-runner ${version}: "laptop" heartbeats to https://app.test`,
      'online: 1 Claude Code profile, 1 checkout, a heartbeat every 30s',
      'presets updated: 1 worker (Default)',
      'heartbeat failed: Database down.; retrying, next in 30s and backing off',
      'online again',
      'stopped: this machine was disconnected; run `just-standards-runner connect` again',
    ])
    expect(JSON.parse(await readFile(join(h.configDir, 'state.json'), 'utf8'))).toMatchObject({ ok: false, disconnected: true })
  })

  test('not connected: exits 1 saying to connect', async () => {
    const h = await harness([])
    expect(await main(['start'], h.deps)).toBe(1)
    expect(h.err.join('\n')).toContain('connect` first')
  })
})

describe('trust, untrust', () => {
  const SITE: FakeRepo = { id: 1, owner: 10, repo: 'acme/site', main: [sha('a')] }
  const PACKS: FakeRepo = { id: 2, owner: 10, repo: 'acme/packs', main: [sha('b')], others: [sha('c')], token: 'mine' }
  const setup = async (cwd = '/', yes = true) => {
    const h = await harness([])
    const github = fakeGithub([SITE, PACKS])
    const deps: Partial<Deps> = {
      ...h.deps,
      fetch: github.fetch,
      cwd: () => cwd,
      confirm: async () => yes,
      exec: async () => ({ code: 0, stdout: 'mine\n', stderr: '' }),
    }
    const trusted = async () => JSON.parse(await readFile(join(h.configDir, 'trusted.json'), 'utf8')) as Trusted
    return { h, github, trusted, run: (...argv: string[]) => main(argv, { ...deps, ...(h.deps.git ? { git: h.deps.git } : {}) }) }
  }

  test('a repo is marked by its name, listed, and unmarked, with what it means said; the connection has no part in it', async () => {
    const { h, run, trusted } = await setup()
    expect(await run('trust', 'list')).toBe(0)
    expect(h.out.join('\n')).toContain('Nothing is marked')
    expect(await run('trust', 'Acme/Site')).toBe(0)
    expect(h.out.join('\n')).toContain('Marked acme/site (GitHub repo 1) as trusted on this computer.')
    // all of what it lets happen
    for (const said of [
      'This one mark covers its checks and its fixes',
      'whatever is merged there later',
      'its dependencies',
      'it can push to any repo you can push to',
      'whoever controls the web app can make Claude run commands on this computer while it fixes this repo',
      'This holds even if you never start a fix yourself: the app can start one',
      'could mark other repos',
      'a copy of it stays on disk',
    ])
      expect(h.out.join('\n')).toContain(said)
    expect(await trusted()).toMatchObject({ repos: [{ id: 1, owner: 10, repo: 'acme/site' }], packs: [] })
    h.out.length = 0
    await run('trust', 'list')
    expect(h.out).toEqual(['acme/site  (GitHub repo 1, marked 2026-12-06)'])
    expect(await run('untrust', 'acme/site')).toBe(0)
    expect((await trusted()).repos).toEqual([])
    expect(await run('untrust', 'acme/site')).toBe(1)
  })

  test("a pack source is marked at a commit, which is shown; one that isn't in its default branch isn't marked", async () => {
    const { h, run, trusted } = await setup()
    expect(await run('trust', 'pack', 'acme/packs@bbbbbbbb')).toBe(0)
    expect(h.out[0]).toBe(`The packs of acme/packs at ${sha('b')}: "Commit b", by Ada, 2026-12-01.`)
    expect((await trusted()).packs).toMatchObject([{ id: 2, commit: sha('b') }])
    expect(await run('trust', 'pack', 'acme/packs@cccccccc')).toBe(1)
    expect(h.err.join('\n')).toContain("it may come from anybody's pull request, so it wasn't marked")
    expect((await trusted()).packs).toMatchObject([{ commit: sha('b') }])
    expect(await run('trust', 'pack', 'acme/packs')).toBe(2)
    expect(await run('untrust', 'pack', 'acme/packs')).toBe(0)
    expect((await trusted()).packs).toEqual([])
  })

  test('a pack source is marked only when the person says yes to the commit shown', async () => {
    const { h, run } = await setup('/', false)
    expect(await run('trust', 'pack', 'acme/packs@bbbbbbbb')).toBe(1)
    expect(h.out[0]).toContain('"Commit b", by Ada')
    expect(h.err).toEqual(['Nothing was marked.'])
    expect(await Bun.file(join(h.configDir, 'trusted.json')).exists()).toBe(false)
  })

  test('without a name it is the repo of this folder, never of one inside it; an unknown one is not marked', async () => {
    const home = await mkdtemp(join(tmpdir(), 'runner-cwd-'))
    homes.push(home)
    await mkdir(join(home, 'acme', 'site', '.git'), { recursive: true })
    await writeFile(join(home, 'acme', 'site', '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/acme/site.git\n')
    const above = await setup(join(home, 'acme'))
    expect(await above.run('trust')).toBe(2)
    const inside = await setup(join(home, 'acme', 'site'))
    expect(await inside.run('trust')).toBe(0)
    expect((await inside.trusted()).repos).toMatchObject([{ id: 1 }])
    expect(await inside.run('trust', 'acme/nothing')).toBe(1)
    expect(inside.h.err.join('\n')).toContain('Nothing was marked')
  })

  test('taking a mark off offers to delete the copy, naming what only it holds; without a yes, or with a run under way, it stays', async () => {
    const cases: [boolean, boolean, boolean][] = [
      [false, false, true],
      [true, true, true],
      [true, false, false],
    ]
    for (const [yes, running, stays] of cases) {
      const { h, run } = await setup('/', yes)
      const data = join(h.home, '.local/share/just-standards-runner')
      const copy = join(data, 'repos/1')
      await mkdir(copy, { recursive: true })
      const git = (...args: string[]) =>
        Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: copy })
      git('init', '-q')
      git('commit', '-q', '--allow-empty', '-m', 'one')
      git('worktree', 'add', '-q', '-b', 'standards/x', '.worktrees/std-x')
      if (running) await mkdir(join(data, 'checks/run-1'), { recursive: true })
      h.deps.git = bunGit
      await marks(h.configDir, [SITE])
      expect(await run('untrust', 'acme/site')).toBe(0)
      const said = h.out.join('\n')
      expect(said).toContain('~/.local/share/just-standards-runner/repos/1')
      expect(said.includes('- 1 commit on standards/x, in ~/.local/share/just-standards-runner/repos/1/.worktrees/std-x')).toBe(!running)
      expect([
        yes,
        running,
        (await Bun.file(join(copy, '.git')).exists()) ||
          (await stat(copy).then(
            () => true,
            () => false,
          )),
      ]).toEqual([yes, running, stays])
    }
  })

  test('a copy that was kept is asked about again, with its list; names in it that hide or rewrite a line are shown plain', async () => {
    const { h, run } = await setup('/', false)
    const data = join(h.home, '.local/share/just-standards-runner')
    const copy = join(data, 'repos/1')
    await mkdir(copy, { recursive: true })
    const git = (...args: string[]) =>
      Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: copy })
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'one')
    await writeFile(join(copy, 'a\u001b[2K\r\u202e\nb'), 'mine')
    h.deps.git = bunGit
    await marks(h.configDir, [SITE])
    const list = '- a file or folder of its own, in ~/.local/share/just-standards-runner/repos/1/a[2Kb'
    // a run is under way; then "no"; then asked again, by name and by number
    await mkdir(join(data, 'checks/run-1'), { recursive: true })
    git('remote', 'add', 'origin', 'https://github.com/acme/site.git')
    expect(await run('untrust', 'acme/site')).toBe(0)
    expect(h.out.join('\n')).toContain('A run is under way, so it stays. `just-standards-runner untrust acme/site` asks about it again.')
    await rm(join(data, 'checks/run-1'), { recursive: true })
    for (const name of ['Acme/Site', '1', 'acme/site']) {
      h.out.length = 0
      expect(await run('untrust', name)).toBe(0)
      expect(h.out).toContain(list)
      expect(h.out.at(-1)).toBe('The copy was kept. `just-standards-runner untrust acme/site` asks about it again.')
    }
    // never the copy of one that is marked, nor another's
    expect(await run('untrust', 'acme/other')).toBe(1)
    h.deps.confirm = async () => true
    await marks(h.configDir, [{ ...SITE, repo: 'acme/renamed' }])
    expect(await run('untrust', 'acme/site')).toBe(1)
    expect((await stat(copy)).isDirectory()).toBe(true)
  })

  test('disconnecting keeps the marks: they are of this computer, not of the app', async () => {
    const h = await connected([[200, { status: 'disconnected' }]])
    await marks(h.configDir, [SITE])
    expect(await main(['disconnect'], h.deps)).toBe(0)
    expect(JSON.parse(await readFile(join(h.configDir, 'trusted.json'), 'utf8')).repos).toHaveLength(1)
  })
})

test('an app that offers refused jobs again and again is asked less and less often, until the marks change', async () => {
  const beats = Array.from({ length: 60 }, (): [number, unknown] => [200, { machineId: 'm-1', workers: [], pollAfter: 30 }])
  const h = await connected([...beats, [401, { error: 'Unknown token.' }]])
  const github = fakeGithub([{ id: 1, owner: 10, repo: 'acme/site', main: [sha('a')] }])
  const claims: number[] = []
  let refused = 0
  const job = {
    id: 'run-1',
    business: { id: 'acme', name: 'Acme', packs: ['seo'], assets: [{ id: 'www', kind: 'website', repo: 'acme/site' }] },
    asset: 'www',
    repo: 'acme/site',
    items: ['seo/title'],
    worker: {},
    sources: [],
  }
  const real = h.deps.fetch!
  h.deps.fetch = async (url, init) => {
    if (url.startsWith('https://api.github.com')) return github.fetch(url, init)
    if (url.endsWith('/refuse')) return (refused++, Response.json({ ok: true }))
    if (!url.endsWith('/jobs/claim')) return real(url, init)
    claims.push(h.deps.now!().getTime())
    return Response.json({ job })
  }
  h.deps.exec = async () => ({ code: 1, stdout: '', stderr: '' })
  // somebody marks a repo while it waits
  const sleep = h.deps.sleep!
  let marked = false
  h.deps.sleep = async ms => {
    if (claims.length === 8 && !marked) {
      marked = true
      await marks(h.configDir, [{ id: 99, owner: 1, repo: 'acme/else' }])
    }
    return sleep(ms)
  }
  expect(await main(['start'], h.deps)).toBe(0)
  const gaps = claims.slice(1).map((at, i) => (at - claims[i]!) / 1000)
  expect(refused).toBe(claims.length)
  expect(gaps.slice(1, 5).every((gap, i) => gap >= 5 * 2 ** (i + 1))).toBe(true)
  expect(gaps.slice(8, 10).every(gap => gap >= 300)).toBe(true)
  // then at once
  expect(gaps[7]).toBeLessThanOrEqual(10)
  // 30 minutes of asking every 5 s would have been 360 jobs
  expect(claims.length).toBeLessThan(20)
})

test('an old refusal, or GitHub not answering, is no reason to ask less often', async () => {
  const beats = Array.from({ length: 4 }, (): [number, unknown] => [200, { machineId: 'm-1', workers: [], pollAfter: 30 }])
  const job = {
    id: 'run-1',
    business: { id: 'acme', name: 'Acme', packs: ['seo'], assets: [{ id: 'www', kind: 'website', repo: 'acme/site' }] },
    asset: 'www',
    repo: 'acme/site',
    items: ['seo/title'],
    worker: {},
    sources: [],
  }
  const cases: [string, FakeRepo[], number, number][] = [
    ['an hour between them', [{ id: 1, owner: 10, repo: 'acme/site' }], 61 * 60_000, 10],
    ['GitHub does not show it', [], 0, 10],
  ]
  for (const [name, repos, apart, most] of cases) {
    const h = await connected([...beats, [401, { error: 'Unknown token.' }]])
    const github = fakeGithub(repos)
    const claims: number[] = []
    let ahead = 0
    const [real, now] = [h.deps.fetch!, h.deps.now!]
    h.deps.now = () => new Date(now().getTime() + ahead)
    h.deps.exec = async () => ({ code: 1, stdout: '', stderr: '' })
    h.deps.fetch = async (url, init) => {
      if (url.startsWith('https://api.github.com')) return github.fetch(url, init)
      if (url.endsWith('/refuse')) return Response.json({ ok: true })
      if (!url.endsWith('/jobs/claim')) return real(url, init)
      claims.push(now().getTime())
      ahead += apart
      return Response.json({ job })
    }
    expect(await main(['start'], h.deps)).toBe(0)
    const gaps = claims.slice(1).map((at, i) => (at - claims[i]!) / 1000)
    expect([name, claims.length >= 4, gaps.every(gap => gap <= most)]).toEqual([name, true, true])
  }
})

test('the installed service starts through the launcher, which starts Bun away from any folder', async () => {
  for (const platform of ['darwin', 'linux'] as const) {
    const h = await harness([], platform)
    await mkdir(h.configDir, { recursive: true })
    await writeFile(join(h.configDir, 'config.json'), JSON.stringify({ url: 'https://app.test', token: 'jsr_x', name: 'x', owner: 'x', machineId: 'm' }))
    // the command as it is outside tests
    delete h.deps.command
    expect(await main(['service', 'install'], h.deps)).toBe(0)
    const file = platform === 'darwin' ? 'Library/LaunchAgents/dev.justanarthur.standards-runner.plist' : '.config/systemd/user/just-standards-runner.service'
    const args = (await readFile(join(h.home, file), 'utf8')).match(platform === 'darwin' ? /(?<=<array>)[\s\S]*?(?=<\/array>)/ : /(?<=ExecStart=).*/)![0]
    const words = [...args.matchAll(platform === 'darwin' ? /<string>(.*)<\/string>/g : /"([^"]*)"/g)].map(word => word[1])
    expect(words).toEqual(['/bin/sh', expect.stringMatching(/\/engine\/cli\/start\.sh$/), process.execPath, '/opt/runner/src/cli.ts', 'start'])
  }
})

describe("tokens in the shell's environment", () => {
  const TOKEN = `ghp_fake${crypto.randomUUID().replaceAll('-', '')}`

  test('where the runner can not start over without them, it says which and does not start', async () => {
    const h = await connected([])
    expect(await main(['start'], { ...h.deps, env: { ...h.deps.env, GITHUB_TOKEN: TOKEN, MY_PAT: TOKEN }, restart: () => undefined })).toBe(1)
    expect(h.requests).toEqual([])
    expect(h.err.join('\n')).toContain("where GITHUB_TOKEN, MY_PAT isn't set")
    expect(h.err.join('\n')).not.toContain(TOKEN)
  })

  test('a started runner holds none, where any program of the user could read it', async () => {
    const home = await mkdtemp(join(tmpdir(), 'runner-start-'))
    homes.push(home)
    const heard = Promise.withResolvers<void>()
    const app = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => {
        heard.resolve()
        return Response.json({ machineId: 'm-1', workers: [], pollAfter: 30 })
      },
    })
    const configDir = join(home, 'config')
    await mkdir(configDir)
    await writeFile(
      join(configDir, 'config.json'),
      JSON.stringify({ url: app.url.origin, token: 'jsr_secret', name: 'laptop', owner: 'someone', machineId: 'm-1' }),
    )
    const runner = Bun.spawn([process.execPath, join(import.meta.dir, 'cli.ts'), 'start'], {
      env: {
        PATH: process.env.PATH,
        HOME: home,
        RUNNER_CONFIG_DIR: configDir,
        RUNNER_SCAN_ROOTS: home,
        RUNNER_DATA_DIR: join(home, 'data'),
        GH_TOKEN: TOKEN,
        NPM_TOKEN: TOKEN,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const environment = () =>
      process.platform === 'linux'
        ? Bun.file(`/proc/${runner.pid}/environ`).text()
        : new Response(Bun.spawn(['ps', 'eww', '-p', String(runner.pid), '-o', 'command='], { stdout: 'pipe' }).stdout).text()
    try {
      await Promise.race([heard.promise, runner.exited.then(async () => Promise.reject(new Error(await new Response(runner.stderr).text())))])
      const read = await environment()
      // yes or no: on a failure the test prints what it compares, and this is a whole environment
      expect([read.includes(configDir), read.includes(TOKEN)]).toEqual([true, false])
    } finally {
      runner.kill('SIGKILL')
      await runner.exited
      await app.stop(true)
    }
  }, 20_000)
})

describe('status, service, disconnect', () => {
  test('status shows the connection, never the token', async () => {
    const h = await connected([])
    expect(await main(['status'], h.deps)).toBe(0)
    const printed = h.out.join('\n')
    expect(printed).toContain('Connected as "laptop" to https://app.test (owner octo, machine m-1)')
    expect(printed).toContain('Last heartbeat: none yet')
    expect(printed).toContain('Service: not installed')
    expect(printed).not.toContain('jsr_secret')
  })

  test('service install writes the LaunchAgent and bootstraps it; disconnect removes it and the config', async () => {
    const h = await connected([])
    expect(await main(['service', 'install'], h.deps)).toBe(0)
    const plist = join(h.home, 'Library/LaunchAgents/dev.justanarthur.standards-runner.plist')
    expect(await readFile(plist, 'utf8')).toContain('<string>/opt/runner/src/cli.ts</string>')
    expect(h.commands).toEqual([`launchctl bootout gui/501 ${plist}`, `launchctl bootstrap gui/501 ${plist}`])

    expect(await main(['disconnect'], h.deps)).toBe(0)
    expect(h.commands.at(-1)).toBe(`launchctl bootout gui/501 ${plist}`)
    await expect(stat(plist)).rejects.toThrow()
    await expect(stat(join(h.configDir, 'config.json'))).rejects.toThrow()
    expect(await main(['status'], h.deps)).toBe(1)
  })

  test('service install keeps how its checks start Chromium: a remedy set in the shell works for the service too', async () => {
    const h = await connected([])
    const plist = join(h.home, 'Library/LaunchAgents/dev.justanarthur.standards-runner.plist')
    const settings = {
      STANDARDS_CHROMIUM: '/opt/chromium/chrome',
      STANDARDS_CHROMIUM_NO_SANDBOX: '1',
      CHROME_DEVEL_SANDBOX: '/opt/chrome-sandbox',
      PLAYWRIGHT_BROWSERS_PATH: '/opt/ms-playwright',
    }
    expect(await main(['service', 'install'], { ...h.deps, env: { ...h.deps.env, ...settings } })).toBe(0)
    const written = await readFile(plist, 'utf8')
    for (const [name, value] of Object.entries(settings)) expect(written).toContain(`<key>${name}</key>\n      <string>${value}</string>`)
    // unset in the shell: no entry
    expect(await main(['service', 'install'], h.deps)).toBe(0)
    expect(await readFile(plist, 'utf8')).not.toContain('STANDARDS_CHROMIUM')
    expect(await readFile(plist, 'utf8')).not.toContain('CHROME_DEVEL_SANDBOX')
  })

  test('service install keeps PSI_KEY: an existing key is kept, a key in the shell wins, none gives no entry; the file is 0600', async () => {
    const h = await connected([])
    const plist = join(h.home, 'Library/LaunchAgents/dev.justanarthur.standards-runner.plist')
    // no key anywhere: no entry
    expect(await main(['service', 'install'], h.deps)).toBe(0)
    expect(await readFile(plist, 'utf8')).not.toContain('PSI_KEY')
    expect((await stat(plist)).mode & 0o777).toBe(0o600)

    const key = 'AIzaSy_old-Key1'
    expect(await main(['service', 'install'], { ...h.deps, env: { ...h.deps.env, PSI_KEY: key } })).toBe(0)
    expect(await readFile(plist, 'utf8')).toContain(`<key>PSI_KEY</key>\n      <string>${key}</string>`)
    expect(h.out.join('\n')).toContain('PSI_KEY is in its environment (from this shell)')
    expect(h.out.join('\n')).not.toContain(key)

    // reinstalled from a shell without it: kept
    h.out.length = 0
    expect(await main(['service', 'install'], h.deps)).toBe(0)
    expect(await readFile(plist, 'utf8')).toContain(`<string>${key}</string>`)
    expect(h.out.join('\n')).toContain('kept from the service installed before')

    // a key in the shell wins over the kept one
    expect(await main(['service', 'install'], { ...h.deps, env: { ...h.deps.env, PSI_KEY: 'AIza-new' } })).toBe(0)
    const written = await readFile(plist, 'utf8')
    expect(written).toContain('<string>AIza-new</string>')
    expect(written).not.toContain(key)

    // dropped as the README says: uninstall, then install from a shell without it
    expect(await main(['service', 'uninstall'], h.deps)).toBe(0)
    expect(await main(['service', 'install'], h.deps)).toBe(0)
    expect(await readFile(plist, 'utf8')).not.toContain('PSI_KEY')
  })

  test('a malformed PSI_KEY, in the shell or in the installed file, is refused and nothing is installed', async () => {
    const h = await connected([], 'linux')
    const unitFile = join(h.home, '.config/systemd/user/just-standards-runner.service')
    const bad = 'AIza\nExecStartPre=/bin/sh -c evil'
    expect(await main(['service', 'install'], { ...h.deps, env: { ...h.deps.env, PSI_KEY: bad } })).toBe(1)
    expect(h.err.join('\n')).toContain("PSI_KEY in this shell isn't a PageSpeed Insights key")
    expect(h.err.join('\n')).not.toContain('evil')
    await expect(stat(unitFile)).rejects.toThrow()
    expect(h.commands).toEqual([])

    // a hand-edited unit with a key of another form
    expect(await main(['service', 'install'], h.deps)).toBe(0)
    await writeFile(unitFile, `${await readFile(unitFile, 'utf8')}Environment="PSI_KEY=has space"\n`)
    h.commands.length = 0
    expect(await main(['service', 'install'], h.deps)).toBe(1)
    expect(h.err.join('\n')).toContain("PSI_KEY in ~/.config/systemd/user/just-standards-runner.service isn't a PageSpeed Insights key")
    expect(h.commands).toEqual([])
  })

  test('service install refuses a script bunx unpacked into a temp folder', async () => {
    const h = await connected([])
    expect(await main(['service', 'install'], { ...h.deps, cliPath: join(tmpdir(), 'bunx-501-just-standards-runner/src/cli.ts') })).toBe(1)
    expect(h.err.join('\n')).toContain('bun add -g just-standards-runner')
    expect(h.commands).toEqual([])
  })

  test('bypass is off until this machine turns it on, and stays in its config', async () => {
    const h = await connected([])
    const config = async () => JSON.parse(await readFile(join(h.configDir, 'config.json'), 'utf8'))
    expect(await main(['bypass', 'status'], h.deps)).toBe(0)
    expect(h.out.at(-1)).toContain('Bypass is off')
    expect(await main(['bypass', 'on'], h.deps)).toBe(0)
    expect((await config()).allowBypass).toBe(true)
    expect((await config()).token).toBe('jsr_secret')
    expect(await main(['bypass', 'off'], h.deps)).toBe(0)
    expect((await config()).allowBypass).toBe(false)
    expect(await main(['bypass', 'maybe'], h.deps)).toBe(2)
  })

  test('bypass needs a connection', async () => {
    const h = await harness([])
    expect(await main(['bypass', 'on'], h.deps)).toBe(1)
  })

  test('service install needs a connection; Windows has no service', async () => {
    const h = await harness([])
    expect(await main(['service', 'install'], h.deps)).toBe(1)
    expect(await main(['service', 'install'], { ...h.deps, platform: 'win32' })).toBe(1)
    expect(h.err.at(-1)).toContain("isn't supported on win32")
  })
})

describe('usage', () => {
  test('--help exits 0; no command or an unknown one exits 2', async () => {
    const h = await harness([])
    expect(await main(['--help'], h.deps)).toBe(0)
    expect(h.out[0]).toContain('just-standards-runner connect')
    expect(await main([], h.deps)).toBe(2)
    expect(await main(['launch'], h.deps)).toBe(2)
    expect(await main(['service', 'restart'], h.deps)).toBe(2)
    expect(await main(['start', '--bogus'], h.deps)).toBe(2)
    expect(await main(['--version'], h.deps)).toBe(0)
    expect(h.out.at(-1)).toBe(version)
  })
})
