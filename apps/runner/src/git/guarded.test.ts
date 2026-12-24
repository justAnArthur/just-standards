import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { bunGit } from '../jobs/index.ts'
import { ghSignInEnv } from './clone.ts'

// The sign-in a fix gives git for one command reaches the download of the repo's LFS files. git-lfs is a stand-in that
// notes what git would sign it in with, and gh one that answers as its credential helper.

const URL = 'https://github.com/acme/site.git/info/lfs'
let dir = ''
let log = ''

async function script(name: string, body: string) {
  const path = join(dir, name)
  await mkdir(join(path, '..'), { recursive: true })
  await Bun.write(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
}

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'runner-lfs-')))
  log = join(dir, 'log')
  await script('bin/gh', `[ "$1 $2 $3" = "auth git-credential get" ] && printf 'username=x\\npassword=fake-gh-sign-in\\n'`)
  const credential = `printf 'url=${URL}\\n\\n' | GIT_TERMINAL_PROMPT=0 git credential fill 2>/dev/null | grep password=`
  await script('bin/git-lfs', `{ echo "lfs $1"; ${credential}; git config --get-urlmatch http.extraheader ${URL}; true; } >> ${log}`)
  await Bun.write(join(dir, 'gitconfig'), '[credential]\n\thelper =\n[filter "lfs"]\n\tsmudge = cat\n')
})
afterAll(() => rm(dir, { recursive: true, force: true }))

/** A worktree of a copy with one LFS file, added as a fix adds it, with `token` where there is one; what git-lfs noted. */
async function added(token?: string) {
  const env = { GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` }
  const git = (cwd: string, ...args: string[]) => {
    const settings = ['user.name=t', 'user.email=t@example.com', 'commit.gpgsign=false', 'filter.lfs.smudge=cat']
    const ran = Bun.spawnSync(['git', ...settings.flatMap(setting => ['-c', setting]), ...args], { cwd, env: { ...process.env, ...env } })
    if (ran.exitCode) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`)
  }
  const copy = await mkdtemp(join(dir, 'copy-'))
  git(copy, 'init', '-q', '-b', 'main')
  git(copy, 'remote', 'add', 'origin', 'https://github.com/acme/site.git')
  await Bun.write(join(copy, '.gitattributes'), '*.bin filter=lfs -text\n')
  await Bun.write(join(copy, 'a.bin'), `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 6\n`)
  git(copy, 'add', '-A')
  git(copy, 'commit', '-qm', 'one')
  await Bun.write(log, '')
  const ran = await bunGit(['-C', copy, 'worktree', 'add', '--detach', '--quiet', join(copy, 'wt'), 'HEAD'], { ...ghSignInEnv(token), ...env })
  expect(ran.stderr).toBe('')
  expect(ran.code).toBe(0)
  return (await Bun.file(log).text()).trim().split('\n')
}

describe('the LFS download of a worktree a fix adds', () => {
  test('signs in with your gh sign-in', async () => {
    expect(await added()).toEqual(['lfs fetch', 'password=fake-gh-sign-in'])
  })

  test('is given the run’s token', async () => {
    const header = `AUTHORIZATION: basic ${Buffer.from('x-access-token:fake-run-token').toString('base64')}`
    expect(await added('fake-run-token')).toEqual(['lfs fetch', 'password=fake-gh-sign-in', header])
  })
})
