import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { createWorktree } from '../fix/index.ts'
import { exec, fetchLfs, run } from './index.ts'
import { readSources, syncSources } from '../workspace/index.ts'

// A private repository's LFS files with only GH_TOKEN: git-lfs and the repo's filter are stand-ins that note what they
// were given. ssh is one that serves the repository from a folder, so nothing leaves this machine. git reads no system
// config, as its filter.lfs.process (`git lfs install --system`) would run the stand-in, which speaks no filter protocol.

const TOKEN = `ghp_${'x'.repeat(36)}`
const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 6\n`

let dir = ''
let log = ''
let restore = () => {}

async function script(name: string, body: string) {
  const path = join(dir, name)
  await mkdir(join(path, '..'), { recursive: true })
  await Bun.write(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
  return path
}

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'standards-lfs-fetch-')))
  log = join(dir, 'log')
  const source = join(dir, 'source')
  const git = (...args: string[]) =>
    Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
      cwd: source,
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
    })
  await mkdir(source)
  git('init', '-q', '-b', 'main')
  await Bun.write(join(source, '.gitattributes'), '*.bin filter=lfs -text\n')
  await Bun.write(join(source, 'a.bin'), pointer)
  git('add', '.')
  git('commit', '-qm', 'one')

  const ssh = await script('ssh.sh', `exec git upload-pack ${source}`)
  // what `git lfs` runs: it asks git for the credentials of GitHub and of another host, as git-lfs would
  const ask = (host: string) => `printf 'protocol=https\\nhost=${host}\\n\\n' | GIT_TERMINAL_PROMPT=0 git credential fill 2>/dev/null | grep password=`
  await script('bin/git-lfs', `{ echo "lfs $*"; ${ask('github.com')}; echo "other $(${ask('other.example')})"; } >> ${log}`)
  const smudge = await script('smudge.sh', `echo "smudge \${GH_TOKEN:-without a token} $(env | grep -c ghp_)" >> ${log}; cat`)
  const config = join(dir, 'gitconfig')
  await Bun.write(config, `[credential]\n\thelper =\n[filter "lfs"]\n\tsmudge = ${smudge}\n`)
  restore = setEnv({
    GH_TOKEN: TOKEN,
    GIT_SSH_COMMAND: ssh,
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: '1',
    PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}`,
  })
})
afterAll(async () => {
  restore()
  await rm(dir, { recursive: true, force: true })
})

test("a pack source's LFS files are fetched with the token, which the checkout and its filters don't get", async () => {
  const ws = join(dir, 'ws')
  await Bun.write(join(ws, 'packs.yml'), '- { id: house, git: "git@github.com:acme/house.git" }\n')
  await syncSources(ws, await readSources(ws))
  const seen = (await Bun.file(log).text()).trim().split('\n')
  expect(seen).toEqual([expect.stringMatching(/^lfs fetch origin [0-9a-f]{40}$/), `password=${TOKEN}`, 'other ', 'smudge without a token 0'])
})

test("a fix run's worktree gets its LFS files the same way", async () => {
  const checkout = join(dir, 'checkout')
  const cloned = Bun.spawnSync(['git', 'clone', '-q', '--no-checkout', join(dir, 'source'), checkout])
  expect(cloned.exitCode).toBe(0)
  Bun.spawnSync(['git', 'remote', 'set-url', 'origin', 'git@github.com:acme/house.git'], { cwd: checkout })
  await Bun.write(log, '')
  await createWorktree(checkout, 'item', 'origin/main')
  const seen = (await Bun.file(log).text()).trim().split('\n')
  expect(seen).toEqual([expect.stringMatching(/^lfs fetch origin [0-9a-f]{40}$/), `password=${TOKEN}`, 'other ', 'smudge without a token 0'])
})

async function checkedOut() {
  const checkout = await mkdtemp(join(dir, 'worktrees-'))
  expect(Bun.spawnSync(['git', 'clone', '-q', '--no-checkout', join(dir, 'source'), checkout]).exitCode).toBe(0)
  Bun.spawnSync(['git', 'remote', 'set-url', 'origin', 'git@github.com:acme/house.git'], { cwd: checkout })
  await Bun.write(log, '')
  return checkout
}

const fetchedBeforeSmudge = [expect.stringMatching(/^lfs fetch origin [0-9a-f]{40}$/), `password=${TOKEN}`, 'other ', 'smudge without a token 0']
const logged = async () => (await Bun.file(log).text()).trim().split('\n')

test("a review's base worktree, made by `run`, gets its LFS files first", async () => {
  const checkout = await checkedOut()
  const added = await run(['git', 'worktree', 'add', '--detach', '--end-of-options', join(checkout, 'base'), 'origin/main'], checkout)
  expect(added.ok).toBe(true)
  expect(await logged()).toEqual(fetchedBeforeSmudge)
})

test("a lint worktree, made by `exec` without the host's tokens, gets its LFS files first", async () => {
  const checkout = await checkedOut()
  const added = await exec(['git', 'worktree', 'add', '--detach', '--quiet', '--end-of-options', join(checkout, 'lint'), 'origin/main'], {
    cwd: checkout,
    timeoutMs: 60_000,
    env: { GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' },
  })
  expect(added).toMatchObject({ code: 0 })
  expect(await logged()).toEqual(fetchedBeforeSmudge)
})

test("a tree git can't read is an error, not one with no LFS files", async () => {
  const checkout = await checkedOut()
  await expect(fetchLfs(checkout, 'no-such-commit')).rejects.toThrow(/can't tell whether no-such-commit .* has LFS files: .*no-such-commit/)
})

/** A worktree of a fresh checkout whose git-lfs never answers, added by `exec` with `limits`. */
async function hungAdd(limits: { timeoutMs: number; signal?: AbortSignal }) {
  const checkout = await checkedOut()
  await script('hung/git-lfs', 'sleep 30')
  return exec(['git', 'worktree', 'add', '--detach', join(checkout, 'hung'), 'origin/main'], {
    cwd: checkout,
    env: { GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', PATH: `${join(dir, 'hung')}${delimiter}${process.env.PATH}` },
    ...limits,
  })
}

test("a hung LFS download ends at the calling command's deadline", async () => {
  await expect(hungAdd({ timeoutMs: 2000 })).rejects.toThrow(/git lfs fetch in .*: stopped after 2 s/)
}, 10_000)

test('a hung LFS download ends when the calling command is stopped', async () => {
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 1000)
  await expect(hungAdd({ timeoutMs: 60_000, signal: stop.signal })).rejects.toThrow(/git lfs fetch in .*: stopped$/)
}, 10_000)

test('a checkout from GitHub leaves no pointers, whatever the environment or a --skip-smudge install says', async () => {
  const checkout = await checkedOut()
  const smudge = await script('skipping.sh', `echo "smudge \${GIT_LFS_SKIP_SMUDGE:-unset} $*" >> ${log}; cat`)
  const config = join(dir, 'gitconfig-skip')
  await Bun.write(config, `[credential]\n\thelper =\n[filter "lfs"]\n\tsmudge = ${smudge} --skip\n`)
  const added = await exec(['git', 'worktree', 'add', '--detach', '--quiet', join(checkout, 'full'), 'origin/main'], {
    cwd: checkout,
    timeoutMs: 60_000,
    env: { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_LFS_SKIP_SMUDGE: '1' },
  })
  expect(added).toMatchObject({ code: 0 })
  expect((await logged()).at(-1)).toBe('smudge unset')
})

test("every step draws on the calling command's one deadline", async () => {
  const checkout = await checkedOut()
  // two commits to check out, so two downloads: the branch named like the worktree's folder is fetched for too
  const git = (...args: string[]) =>
    Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: checkout, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
      .stdout.toString()
      .trim()
  git('branch', 'twice', git('commit-tree', 'origin/main^{tree}', '-m', 'two'))
  await script('slow/git-lfs', 'sleep 2')
  const added = exec(['git', 'worktree', 'add', '--detach', join(checkout, 'twice'), 'origin/main'], {
    cwd: checkout,
    timeoutMs: 3000,
    env: { GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', PATH: `${join(dir, 'slow')}${delimiter}${process.env.PATH}` },
  })
  await expect(added).rejects.toThrow(/git lfs fetch in .*: stopped after 3 s/)
}, 15_000)
