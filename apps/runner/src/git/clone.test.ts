import { afterAll, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bunGit } from '../jobs/index.ts'
import { makePipe, withoutWaiting } from '../testing/fixtures.ts'
import { committer, freshClone } from './clone.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const folder = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runner-clone-'))
  dirs.push(dir)
  return dir
}

test('who commits is read from your checkout as text, a worktree of it too, and nothing that could be more than a name', async () => {
  const dir = await folder()
  await mkdir(join(dir, 'main/.git/worktrees/x'), { recursive: true })
  await mkdir(join(dir, 'x'))
  await writeFile(join(dir, 'main/.git/config'), '[core]\n\tname = no\n[user]\n\tname = Ada L.\n\temail = "ada@example.com"\n[alias]\n\tx = !evil\n')
  await writeFile(join(dir, 'x/.git'), `gitdir: ${join(dir, 'main/.git/worktrees/x')}\n`)
  expect(await committer(join(dir, 'main'))).toEqual({ name: 'Ada L.', email: 'ada@example.com' })
  expect(await committer(join(dir, 'x'))).toEqual({ name: 'Ada L.', email: 'ada@example.com' })
  await writeFile(join(dir, 'main/.git/config'), '[user]\n\tname = a"b\n\temail = x\\\n[core]\n')
  expect(await committer(join(dir, 'main'))).toEqual({})
  expect(await committer(join(dir, 'nothing'))).toEqual({})
})

test('a pipe where a checkout’s settings are read is not waited on', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runner-committer-'))
  try {
    await mkdir(join(dir, '.git'))
    const pipe = makePipe(join(dir, '.git/config'))
    expect(await withoutWaiting(pipe, committer(dir))).toEqual({})
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the data folder and the copies are readable by you alone, ones made open earlier too', async () => {
  const data = join(await folder(), 'data')
  const open = [data, join(data, 'repos'), join(data, 'repos/7')]
  await mkdir(join(data, 'repos/7/.git'), { recursive: true })
  for (const made of open) await chmod(made, 0o755)
  const git = async () => ({ code: 0, stdout: '', stderr: '' })
  await freshClone(data, { id: 7, owner: 1, repo: 'acme/site', defaultBranch: 'main', fork: false }, {}, undefined, git)
  for (const made of open) expect((await stat(made)).mode & 0o777).toBe(0o700)
})

test('the copy is fetched from GitHub by name, its settings written anew each time, the token in no file', async () => {
  const dir = await folder()
  const git = (cwd: string, ...args: string[]) =>
    Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], {
      cwd,
    })
      .stdout.toString()
      .trim()
  const origin = join(dir, 'origin')
  git(dir, 'init', '-q', origin)
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'one')
  const local = (argv: string[], env = {}) => bunGit(['-c', `url.file://${origin}.insteadOf=https://github.com/acme/site.git`, ...argv], env)
  const repo = { id: 7, owner: 1, repo: 'acme/site', defaultBranch: 'main', fork: false }
  const data = join(dir, 'data')
  const first = await freshClone(data, repo, {}, 'gho_fake_token', local)
  expect(first).toEqual({ dir: join(data, 'repos/7'), commit: git(origin, 'rev-parse', 'HEAD') })
  // what a run left there: a program for git to start, another address
  git(first.dir, 'config', 'core.sshCommand', `touch ${join(dir, 'ran')}`)
  git(first.dir, 'config', 'remote.origin.url', 'ext::sh -c evil')
  await mkdir(join(first.dir, '.git/hooks'), { recursive: true })
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'two')
  expect((await freshClone(data, repo, {}, 'gho_fake_token', local)).commit).toBe(git(origin, 'rev-parse', 'HEAD'))
  const config = await readFile(join(first.dir, '.git/config'), 'utf8')
  expect(config).toContain('url = https://github.com/acme/site.git')
  // nor a credential helper: the engine runs no git in a checkout whose config names one
  expect(config).not.toMatch(/sshCommand|ext::|gho_fake|credential/)
  // one that isn't there is an error, not an empty repo
  await expect(
    freshClone(data, { ...repo, id: 8, repo: 'acme/nothing' }, {}, undefined, argv =>
      bunGit(['-c', `url.file://${dir}/none.insteadOf=https://github.com/acme/nothing.git`, ...argv]),
    ),
  ).rejects.toThrow('couldn’t fetch acme/nothing')
})
