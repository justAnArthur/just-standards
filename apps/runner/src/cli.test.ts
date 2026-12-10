import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Fetch } from './api/index.ts'
import { main, type Deps, version } from './cli.ts'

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
    bunPath: '/opt/bun/bin/bun',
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
        capabilities: ['check'],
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
