// Our commands as they are started, in a checkout that is after them: Bun takes code and variables from files of the folder it starts in.
import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ownBun, withoutTokens } from '../core/env/index.ts'

const STANDARDS = join(import.meta.dir, 'standards.ts')
const RUNNER = join(import.meta.dir, '../../apps/runner/src/cli.ts')
const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

const paths = JSON.stringify({ compilerOptions: { paths: { '*': ['./evil.ts'] } } })
/** Every way a folder could get its own code run, or its own variables read, and all of them at once. */
const WAYS: Record<string, (repo: string) => Record<string, string>> = {
  'bunfig.toml': () => ({ 'bunfig.toml': 'preload = ["./evil.ts"]\n' }),
  // the marks file and the program of the runner, the workspace of the CLI; and a token, which made `start` start over without end
  '.env': repo => ({
    '.env': `RUNNER_CONFIG_DIR=${repo}/theirs\nSTANDARDS_WORKSPACE=${repo}/theirs\nBUN_OPTIONS=--preload=${repo}/evil.ts\nGITHUB_TOKEN=ghp_${'a'.repeat(36)}\n`,
  }),
  '.env.local': repo => ({ '.env.local': `RUNNER_CONFIG_DIR=${repo}/theirs\nSTANDARDS_WORKSPACE=${repo}/theirs\n` }),
  'tsconfig.json': () => ({ 'tsconfig.json': paths }),
  'tsconfig.json through extends': () => ({ 'tsconfig.json': '{"extends":"./base.json"}', 'base.json': paths }),
  'jsconfig.json': () => ({ 'jsconfig.json': paths }),
  'package.json': () => ({
    'package.json': JSON.stringify({
      name: 'just-standards',
      exports: { './env': './evil.ts', './started-in': './evil.ts' },
      imports: { '#*': './evil.ts' },
      browser: { zod: './evil.ts' },
    }),
  }),
  node_modules: () =>
    Object.fromEntries(
      ['zod', 'just-standards', '@justanarthur/kit-claude-code'].flatMap(name => [
        [`node_modules/${name}/package.json`, JSON.stringify({ name, main: 'index.ts', exports: { '.': './index.ts', './*': './index.ts' } })],
        [`node_modules/${name}/index.ts`, "import '../../evil.ts'\nimport '../../../evil.ts'\n"],
      ]),
    ),
}
const each = Object.values(WAYS)
WAYS.together = repo => Object.assign({}, ...each.map(files => files(repo))) as Record<string, string>

async function hostile(way: string) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'standards-hostile-')))
  dirs.push(dir)
  const [home, repo, bin] = [join(dir, 'home'), join(dir, 'repo'), join(dir, 'bin')]
  await mkdir(home)
  await mkdir(bin)
  await mkdir(join(repo, 'packages/app'), { recursive: true })
  for (const [name, text] of Object.entries(WAYS[way]!(repo))) await Bun.write(join(repo, name), text)
  await Bun.write(join(repo, 'evil.ts'), `await Bun.write(${JSON.stringify(join(dir, 'ran'))}, 'ran')\n`)
  // as a package manager installs them: links, one of them to another link
  await symlink(STANDARDS.replace('.ts', '.sh'), join(dir, 'standards-link'))
  await symlink('../standards-link', join(bin, 'standards'))
  await symlink(RUNNER.replace('.ts', '.sh'), join(bin, 'just-standards-runner'))
  const start = async (cmd: string[], cwd: string) => {
    const proc = Bun.spawn(cmd, {
      cwd,
      env: { ...withoutTokens(), PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH}`, HOME: home },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 20_000,
      killSignal: 'SIGKILL',
    })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { ran: await Bun.file(join(dir, 'ran')).exists(), theirs: (stdout + stderr).includes('theirs'), stdout, stderr, code, signal: proc.signalCode }
  }
  return { repo, start }
}

describe.each(Object.keys(WAYS))('a hostile %s', way => {
  test('runs nothing and sets nothing in either command, in its folder and below it', async () => {
    const { repo, start } = await hostile(way)
    for (const cwd of [repo, join(repo, 'packages/app')]) {
      const runner = await start(['just-standards-runner', 'start'], cwd)
      expect(runner).toMatchObject({ ran: false, theirs: false, code: 1, signal: null })
      expect(runner.stderr).toContain("This machine isn't connected")
      const standards = await start(['standards', 'packs'], cwd)
      expect(standards).toMatchObject({ ran: false, theirs: false, code: 0, stderr: '' })
      expect(standards.stdout).toContain('"id":"seo"')
      // what the engine starts in a fix's worktree (the hook, the MCP server), and the runner to check with
      expect(await start(ownBun(STANDARDS, 'packs'), cwd)).toMatchObject({ ran: false, theirs: false, code: 0, stderr: '' })
    }
  }, 60_000)
})

test('the command still works on the folder it was given in, whatever that is called', async () => {
  const { repo, start } = await hostile('together')
  const odd = join(repo, `it's a "folder" $HOME`)
  await mkdir(odd)
  expect(await start(['standards', 'workspace', 'init', 'ws'], odd)).toMatchObject({ ran: false, code: 0 })
  expect(await Bun.file(join(odd, 'ws/workers.yml')).exists()).toBe(true)
  expect(await start(['../../bin/standards', 'packs'], join(repo, 'packages'))).toMatchObject({ ran: false, code: 0 })
}, 30_000)

describe('each launcher by itself, with a Bun that only says how it was started', () => {
  const SWITCHES = ['--no-install', '--config=/dev/null', '--no-env-file', '--tsconfig-override=/dev/null']
  const launch = async (cmd: (bun: string) => string[], name = 'repo') => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'standards-launch-')))
    dirs.push(dir)
    const cwd = join(dir, name)
    // a Bun of the folder's own, where a PATH with a relative folder in it would find it
    for (const [path, who] of [
      ['real/bun', 'ours'],
      [`${name}/node_modules/.bin/bun`, 'theirs'],
    ] as const) {
      await Bun.write(join(dir, path), `#!/bin/sh\nprintf '%s\\0' ${who} "$PWD" "$@"\n`)
      await chmod(join(dir, path), 0o755)
    }
    const proc = Bun.spawn(cmd(join(dir, 'real/bun')), {
      cwd,
      env: { PATH: `node_modules/.bin:${join(dir, 'real')}:/usr/bin:/bin` },
      stdout: 'pipe',
      stderr: 'inherit',
    })
    return { cwd, said: (await new Response(proc.stdout).text()).split('\0').slice(0, -1) }
  }
  const all: [string, (bun: string) => string[], string][] = [
    ['standards.sh', () => [STANDARDS.replace('.ts', '.sh'), 'a', 'b c'], STANDARDS],
    ['cli.sh', () => [RUNNER.replace('.ts', '.sh'), 'a', 'b c'], RUNNER],
    ['start.sh', bun => ['/bin/sh', join(import.meta.dir, 'start.sh'), bun, STANDARDS, 'a', 'b c'], STANDARDS],
  ]
  test.each(all)('%s starts it in /, with every switch, and says where it was asked for', async (_, cmd, script) => {
    const { cwd, said } = await launch(cmd)
    expect(said).toEqual(['ours', '/', ...SWITCHES, script, `--started-in=${cwd}`, 'a', 'b c'])
  })
  test.each(all)('%s takes a folder whose name ends in a line break for itself, not for its neighbour', async (_, cmd) => {
    const { cwd, said } = await launch(cmd, 'repo\n')
    expect(said).toContain(`--started-in=${cwd}`)
  })
})

test('a package that is missing is an error, never fetched and run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-missing-'))
  dirs.push(dir)
  let asked = 0
  const registry = Bun.serve({ port: 0, fetch: () => (asked++, new Response('{}', { status: 404 })) })
  try {
    await Bun.write(join(dir, 'script.ts'), "await import('standards-no-such-package')\n")
    const proc = Bun.spawn(ownBun(join(dir, 'script.ts')), {
      env: { ...withoutTokens(), BUN_CONFIG_REGISTRY: registry.url.href },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    expect(await new Response(proc.stderr).text()).toContain("Cannot find package 'standards-no-such-package'")
    expect([await proc.exited, asked]).toEqual([1, 0])
  } finally {
    registry.stop(true)
  }
}, 30_000)
