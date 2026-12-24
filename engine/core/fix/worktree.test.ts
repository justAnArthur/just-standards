import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorktree } from './runs.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

test("a fix starts from origin's default branch, or from the commit it is given, wherever origin has gone since", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-base-'))
  dirs.push(dir)
  const git = (cwd: string, ...args: string[]) => {
    const own = ['user.name=t', 'user.email=t@example.com', 'commit.gpgsign=false', 'init.defaultBranch=main'].flatMap(setting => ['-c', setting])
    return Bun.spawnSync(['git', ...own, ...args], { cwd })
      .stdout.toString()
      .trim()
  }
  const [origin, checkout] = [join(dir, 'origin'), join(dir, 'checkout')]
  git(dir, 'init', '-q', origin)
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'seen')
  const seen = git(origin, 'rev-parse', 'HEAD')
  git(dir, 'clone', '-q', origin, checkout)
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'since')
  const given = await createWorktree(checkout, 'one', seen)
  expect(git(given.worktree, 'rev-parse', 'HEAD')).toBe(seen)
  const fresh = await createWorktree(checkout, 'two')
  expect(git(fresh.worktree, 'log', '-1', '--format=%s')).toBe('since')
})

test('--base takes a whole commit, for a fix alone', async () => {
  const CLI = join(import.meta.dir, '../../cli/standards.ts')
  const said = async (...args: string[]) => {
    const proc = Bun.spawn([process.execPath, CLI, ...args], { stdout: 'pipe', stderr: 'pipe' })
    return [await proc.exited, await new Response(proc.stderr).text()]
  }
  expect(await said('check', '--base', 'a'.repeat(40))).toEqual([1, expect.stringContaining('--base is for standards fix')])
  const ws = await mkdtemp(join(tmpdir(), 'standards-base-ws-'))
  dirs.push(ws)
  expect(await said('fix', 'acme', 'site', 'repo/readme', '--worker', 'w', '--base', 'main', '--workspace', ws)).toEqual([
    1,
    expect.stringContaining('--base takes a whole commit'),
  ])
}, 20_000)

test('a base that reads as an option is no option of git worktree add', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-base-'))
  dirs.push(dir)
  const git = (cwd: string, ...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd })
  const [origin, checkout] = [join(dir, 'origin'), join(dir, 'checkout')]
  git(dir, 'init', '-q', '-b', 'main', origin)
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'first')
  git(dir, 'clone', '-q', origin, checkout)
  await expect(createWorktree(checkout, 'one', '--force')).rejects.toThrow('git worktree add')
})
