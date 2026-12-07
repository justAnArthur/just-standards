import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CheckRequest } from './executor.ts'
import { checkCommands, ENGINE_DIR, engineSyncScript, lineSplitter, sourceCommands, workspaceFiles } from './sandbox.ts'

const STANDARDS = join(import.meta.dir, '../../../../engine/cli/standards.ts')

const request = (patch: Partial<CheckRequest> = {}): CheckRequest => ({
  runId: 'run-1',
  business: {
    id: 'acme',
    name: 'Acme, Inc.: "the" shop',
    packs: ['website', 'repo@1'],
    waivers: [{ item: 'website/icons', asset: 'site', reason: 'Switched off for this asset' }],
  },
  assets: [
    { id: 'site', kind: 'website', url: 'https://acme.example.com' },
    { id: 'code', kind: 'repo', repo: 'acme/www' },
  ],
  ...patch,
})

describe('workspace files', () => {
  test('the business file loads with the engine, its packs and assets as asked', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'standards-ws-'))
    try {
      for (const file of workspaceFiles(request())) {
        await mkdir(join(dir, file.path, '..'), { recursive: true })
        await writeFile(join(dir, file.path), file.content)
      }
      // The engine's own CLI reads it: its schema, and that every pack exists.
      const cli = Bun.spawn(['bun', STANDARDS, 'workspace', '--workspace', dir, '--json'], { stdout: 'pipe', stderr: 'pipe' })
      const [out, err, code] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
      expect(err).toBe('')
      expect(code).toBe(0)
      const { businesses } = JSON.parse(out) as { businesses: { id: string; name: string; packs: string[]; assets: unknown[]; waivers: unknown[] }[] }
      expect(businesses).toHaveLength(1)
      const [business] = businesses
      expect(business?.id).toBe('acme')
      expect(business?.name).toBe('Acme, Inc.: "the" shop')
      expect(business?.packs).toEqual(['website', 'repo@1'])
      expect(business?.waivers).toEqual([{ item: 'website/icons', asset: 'site', reason: 'Switched off for this asset' }])
      expect(business?.assets).toEqual([
        { id: 'site', kind: 'website', url: 'https://acme.example.com' },
        { id: 'code', kind: 'repo', repo: 'acme/www' },
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('one file, under businesses/, named by the business', () => {
    expect(workspaceFiles(request()).map(file => file.path)).toEqual(['businesses/acme.yml'])
  })

  test('pack sources: packs.yml points at each clone, made at its commit before the checks', () => {
    const withSources = request({
      sources: [
        { id: 'acme-standards', repo: 'acme/standards', sha: 'abc123', token: 'ghs_secret' },
        { id: 'pub-packs', repo: 'pub/packs', sha: 'def456' },
      ],
    })
    const packsYml = workspaceFiles(withSources).find(file => file.path === 'packs.yml')
    expect(JSON.parse(packsYml!.content)).toEqual([
      { id: 'acme-standards', path: '.state/pack-sources/acme-standards' },
      { id: 'pub-packs', path: '.state/pack-sources/pub-packs' },
    ])
    const commands = sourceCommands(withSources, '/ws')
    expect(commands.map(command => command.args.filter(arg => !arg.startsWith('http.extraHeader')))).toEqual([
      ['-c', 'clone', '--quiet', '--no-checkout', 'https://github.com/acme/standards.git', '/ws/.state/pack-sources/acme-standards'],
      ['-C', '/ws/.state/pack-sources/acme-standards', 'checkout', '--quiet', '--detach', 'abc123'],
      ['clone', '--quiet', '--no-checkout', 'https://github.com/pub/packs.git', '/ws/.state/pack-sources/pub-packs'],
      ['-C', '/ws/.state/pack-sources/pub-packs', 'checkout', '--quiet', '--detach', 'def456'],
    ])
    // The token rides in a header of the clone alone: never in the URL, so never in the clone's config.
    expect(commands[0]!.args.some(arg => arg.includes(Buffer.from('x-access-token:ghs_secret').toString('base64')))).toBe(true)
    expect(commands.flatMap(command => command.args).some(arg => arg.includes('ghs_secret'))).toBe(false)
    expect(commands[0]!.secret).toBe('ghs_secret')
  })
})

describe('check commands', () => {
  test('every item in one run when none are named', () => {
    expect(checkCommands(request())).toEqual([[`${ENGINE_DIR}/engine/cli/standards.ts`, 'check', 'acme', '--json']])
  })

  test('one run per named item and asset: a re-check of one cell', () => {
    expect(checkCommands(request({ items: ['website/robots'], onlyAssets: ['site'] })).map(args => args.slice(-4))).toEqual([
      ['--item', 'website/robots', '--asset', 'site'],
    ])
  })

  test('one run per named item: the CLI takes a single --item', () => {
    const commands = checkCommands(request({ items: ['website/robots', 'repo/readme'] }))
    expect(commands.map(args => args.slice(-2))).toEqual([
      ['--item', 'website/robots'],
      ['--item', 'repo/readme'],
    ])
  })
})

describe('line splitter', () => {
  test('lines across chunk boundaries come out whole and in order', () => {
    const lines = lineSplitter()
    expect(lines.push('{"a":')).toEqual([])
    expect(lines.push('1}\n{"b"')).toEqual(['{"a":1}'])
    expect(lines.push(':2}\n{"c":3}\n')).toEqual(['{"b":2}', '{"c":3}'])
    expect(lines.end()).toEqual([])
  })

  test('a last line without a newline comes out at the end; CRLF and blank lines are dropped', () => {
    const lines = lineSplitter()
    expect(lines.push('one\r\n\n')).toEqual(['one'])
    expect(lines.push('two')).toEqual([])
    expect(lines.end()).toEqual(['two'])
    expect(lines.end()).toEqual([])
  })
})

describe('engine sync', () => {
  const git = (cwd: string, ...args: string[]) => {
    const done = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
    if (done.exitCode !== 0) throw new Error(done.stderr.toString())
    return done.stdout.toString().trim()
  }
  const bash = (script: string) => Bun.spawnSync(['bash', '-euo', 'pipefail', '-c', script])

  test('moves a snapshot engine at an older commit to the deployment commit, and leaves a current one alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'engine-sync-'))
    try {
      const origin = join(root, 'origin')
      await mkdir(join(origin, 'apps'), { recursive: true })
      await writeFile(join(origin, 'package.json'), '{"name":"engine","private":true}\n')
      await writeFile(join(origin, 'apps', 'web.txt'), 'the web app\n')
      git(root, 'init', '-q', '-b', 'main', origin)
      git(origin, 'add', '.')
      git(origin, 'commit', '-qm', 'old')
      git(origin, 'config', 'uploadpack.allowReachableSHA1InWant', 'true')
      const engine = join(root, 'engine')
      git(root, 'clone', '-q', origin, engine)
      await rm(join(engine, 'apps'), { recursive: true })
      await writeFile(join(origin, 'pack.txt'), 'a new pack\n')
      git(origin, 'add', '.')
      git(origin, 'commit', '-qm', 'new')
      const head = git(origin, 'rev-parse', 'HEAD')

      const moved = bash(engineSyncScript(head, engine))
      expect(moved.stderr.toString()).not.toContain('error')
      expect(moved.exitCode).toBe(0)
      expect(git(engine, 'rev-parse', 'HEAD')).toBe(head)
      expect(await Bun.file(join(engine, 'pack.txt')).exists()).toBe(true)
      expect(await Bun.file(join(engine, 'apps', 'web.txt')).exists()).toBe(false)

      // Already there: nothing fetched, so an unreachable origin doesn't matter.
      git(engine, 'remote', 'set-url', 'origin', join(root, 'gone'))
      expect(bash(engineSyncScript(head, engine)).exitCode).toBe(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('refuses anything but a commit, so nothing else reaches the script', () => {
    expect(() => engineSyncScript('main; rm -rf /')).toThrow('not a commit')
  })
})
