import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env, setEnv } from '../env/index.ts'
import { lfsEndpoint, lfsGuard } from './lfs.ts'
import { exec, run } from './index.ts'

// Every LFS address a repo names here is this server, which notes what reaches it; the GitHub one leads nowhere (the tests'
// proxy).
const requests: string[] = []
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    requests.push(`${request.method} ${new URL(request.url).pathname}`)
    return new Response('', { status: 404 })
  },
})
const NAMED = `http://127.0.0.1:${server.port}/named`
const GITHUB_LFS = 'https://github.com/acme/site.git/info/lfs'
const installed = !!Bun.which('git-lfs')

const dirs: string[] = []
let restore = () => {}
let sshLog = ''
beforeAll(async () => {
  const home = await temp()
  const config = join(home, 'gitconfig')
  await Bun.write(config, '[credential]\n\thelper =\n')
  for (const args of [
    ['filter.lfs.smudge', 'git-lfs smudge -- %f'],
    ['filter.lfs.process', 'git-lfs filter-process'],
    ['filter.lfs.clean', 'git-lfs clean -- %f'],
    ['filter.lfs.required', 'true'],
  ])
    Bun.spawnSync(['git', 'config', '--file', config, ...args], { cwd: home })
  sshLog = join(home, 'ssh.log')
  const ssh = join(home, 'ssh.sh')
  await Bun.write(ssh, `#!/bin/sh\necho "$*" >> ${sshLog}\nexit 1\n`)
  await chmod(ssh, 0o755)
  restore = setEnv({ HOME: home, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_SSH_COMMAND: ssh })
})
afterAll(async () => {
  restore()
  server.stop(true)
  await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true })))
})

async function temp() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'standards-lfs-')))
  dirs.push(dir)
  return dir
}

function git(cwd: string, ...args: string[]) {
  const settings = [
    'user.name=t',
    'user.email=t@example.com',
    'commit.gpgsign=false',
    'filter.lfs.smudge=cat',
    'filter.lfs.process=',
    'filter.lfs.required=false',
  ]
  // setup only: nothing is downloaded or cleaned here
  const ran = Bun.spawnSync(['git', ...settings.flatMap(setting => ['-c', setting]), ...args], {
    cwd,
    env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' },
  })
  if (ran.exitCode) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`)
  return ran.stdout.toString().trim()
}

const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 6\n`

/** A repo of `origin` with one LFS file, and `lfsconfig` committed when given. */
async function repo(lfsconfig?: string, origin = 'https://github.com/acme/site.git') {
  const dir = await temp()
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'remote', 'add', 'origin', origin)
  await Bun.write(join(dir, '.gitattributes'), '*.bin filter=lfs -text\n')
  await Bun.write(join(dir, 'a.bin'), pointer)
  if (lfsconfig !== undefined) await Bun.write(join(dir, '.lfsconfig'), lfsconfig)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'first')
  return dir
}

const config = (key: string, value: string) => `[${key.slice(0, key.lastIndexOf('.'))}]\n\t${key.slice(key.lastIndexOf('.') + 1)} = ${value}\n`
const seen = async () => ({ requests: requests.splice(0), ssh: (await Bun.file(sshLog).exists()) ? await Bun.file(sshLog).text() : '' })

test('the LFS endpoint of a GitHub origin, and none for another', () => {
  for (const origin of ['https://github.com/acme/site.git', 'https://github.com/acme/site', 'git@github.com:acme/site.git', 'ssh://git@github.com/acme/site'])
    expect(lfsEndpoint(origin)).toBe(GITHUB_LFS)
  expect(lfsEndpoint('https://git.example/acme/site.git')).toBeUndefined()
  expect(lfsEndpoint('/a/folder')).toBeUndefined()
})

const NO_LFS = 'git-lfs is not installed, so what a checkout with LFS files reaches is not tested'
if (!installed) console.warn(`NOT TESTED: ${NO_LFS}`)
// on CI, a missing git-lfs is a failure, not a skip
test.skipIf(installed || !env().CI)('git-lfs is installed', () => {
  throw new Error(NO_LFS)
})

describe.skipIf(!installed)('a checkout with git-lfs', () => {
  /** What git-lfs resolves its address to under the environment a checkout in `dir` gets. */
  async function endpoint(dir: string) {
    const answered = await lfsGuard({ args: ['checkout', '--', '.'], cwd: dir, env: process.env as Record<string, string> })
    if ('refused' in answered) throw new Error(answered.refused)
    const told = Bun.spawnSync(['git', 'lfs', 'env'], { cwd: dir, env: answered.env }).stdout.toString()
    return told.split('\n').filter(line => line.startsWith('Endpoint'))
  }

  test('goes to the GitHub origin, whatever .lfsconfig on disk says, and nothing is refused', async () => {
    const dir = await repo()
    await Bun.write(join(dir, '.lfsconfig'), config('lfs.url', NAMED) + config('lfs.pushurl', NAMED) + config('remote.origin.lfsurl', NAMED))
    for (const line of await endpoint(dir)) expect(line).toContain(GITHUB_LFS)
    await rm(join(dir, 'a.bin'))
    // the file can't be had from GitHub here: that is the failure, not a request to the named address
    expect((await run(['git', 'checkout', '--', 'a.bin'], dir)).ok).toBe(false)
    expect(await seen()).toEqual({ requests: [], ssh: '' })
  })

  test('an ordinary GitHub checkout resolves to GitHub, over ssh too', async () => {
    for (const origin of ['https://github.com/acme/site.git', 'git@github.com:acme/site.git']) {
      const lines = await endpoint(await repo(undefined, origin))
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) expect(line).toContain(GITHUB_LFS)
    }
  })

  test("a commit that changes .lfsconfig is not checked out by the engine's worktree, nor by checkout", async () => {
    const dir = await repo()
    git(dir, 'checkout', '-q', '-b', 'pr')
    await Bun.write(join(dir, '.lfsconfig'), config('lfs.url', NAMED))
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'name another server')
    const changed = git(dir, 'rev-parse', 'HEAD')
    git(dir, 'checkout', '-q', 'main')
    const tree = join(dir, '.worktrees', 'w')
    const added = [
      () => run(['git', 'worktree', 'add', '--detach', tree, changed], dir),
      () => run(['git', 'worktree', 'add', '--no-track', '-b', 'fix', tree, 'pr'], dir),
      () => exec(['git', 'worktree', 'add', '--detach', '--quiet', tree, changed], { cwd: dir, timeoutMs: 30_000 }),
      () => run(['git', 'checkout', '-q', 'pr'], dir),
    ]
    for (const attempt of added) await expect(attempt()).rejects.toThrow(`its .lfsconfig sets lfs.url to ${NAMED}, which is not on github.com`)
    expect(await Bun.file(join(tree, 'a.bin')).exists()).toBe(false)
    // reading it is no checkout
    expect((await run(['git', 'show', `${changed}:.lfsconfig`], dir)).ok).toBe(true)
    expect(await seen()).toEqual({ requests: [], ssh: '' })
  })

  test.each([
    ['lfs.pushurl', NAMED],
    ['remote.origin.lfsurl', NAMED],
    ['lfs.url', 'ssh://git@lfs.example/acme/site'],
    ['lfs.url', 'git@lfs.example:acme/site.git'],
  ])('a committed %s of %s is refused', async (key, address) => {
    const dir = await repo(config(key, address))
    await expect(run(['git', 'worktree', 'add', '--detach', join(dir, '.worktrees', 'w'), 'HEAD'], dir)).rejects.toThrow(`its .lfsconfig sets ${key} to `)
    expect(await seen()).toEqual({ requests: [], ssh: '' })
  })

  test('an ssh address on disk starts no ssh', async () => {
    const dir = await repo()
    await Bun.write(join(dir, '.lfsconfig'), config('lfs.url', 'ssh://git@lfs.example/acme/site'))
    await rm(join(dir, 'a.bin'))
    await run(['git', 'checkout', '--', 'a.bin'], dir)
    expect(await seen()).toEqual({ requests: [], ssh: '' })
  })

  test.each([
    [
      'git@github.com-work:acme/site.git',
      "origin's host github.com-work is an ssh alias: give origin the repository's https address on github.com, and sign in to the account the alias is for with gh (gh auth login)",
    ],
    [
      'ssh://git@github-work/acme/site.git',
      "origin's host github-work is an ssh alias: give origin the repository's https address on github.com, and sign in to the account the alias is for with gh (gh auth login)",
    ],
    ['https://git.example/acme/site.git', 'Point origin at the repository on github.com'],
  ])('LFS files with origin %s: the refusal gives the next step', async (origin, step) => {
    const dir = await repo(undefined, origin)
    await expect(run(['git', 'checkout', '--', '.'], dir)).rejects.toThrow(`they would be left as pointers. ${step}`)
  })

  test('a GitHub address in .lfsconfig is no reason to refuse', async () => {
    const dir = await repo(config('lfs.url', 'https://github.com/acme/other.git/info/lfs'))
    await expect(endpoint(dir)).resolves.toBeDefined()
    for (const line of await endpoint(dir)) expect(line).toContain(GITHUB_LFS)
  })

  test('an origin that is not on GitHub: a tree with LFS files is not checked out, rather than left as pointers, and nobody is asked', async () => {
    const dir = await repo(undefined, 'https://git.example/acme/site.git')
    await Bun.write(join(dir, '.lfsconfig'), config('lfs.url', NAMED))
    const tree = join(dir, '.worktrees', 'w')
    const attempts = [
      () => run(['git', 'worktree', 'add', '--detach', tree, 'HEAD'], dir),
      () => exec(['git', 'worktree', 'add', '--detach', '--quiet', tree, 'HEAD'], { cwd: dir, timeoutMs: 30_000 }),
      () => run(['git', 'checkout', '--', 'a.bin'], dir),
    ]
    for (const attempt of attempts) await expect(attempt()).rejects.toThrow('it has LFS files (a.bin)')
    expect(await Bun.file(join(tree, 'a.bin')).exists()).toBe(false)
    expect(await seen()).toEqual({ requests: [], ssh: '' })
  })

  test('an origin that is not on GitHub: a tree with no pointer file is checked out as before, a long quote of one included', async () => {
    const dir = await repo(undefined, 'https://git.example/acme/site.git')
    await Bun.write(join(dir, 'a.bin'), 'not a pointer')
    await Bun.write(join(dir, 'notes.md'), `${pointer}${'x'.repeat(2000)}\n`)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'no pointer')
    expect((await run(['git', 'worktree', 'add', '--detach', join(dir, '.worktrees', 'w'), 'HEAD'], dir)).ok).toBe(true)
  })
})
