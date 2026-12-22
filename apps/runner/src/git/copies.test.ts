import { afterAll, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bunGit } from '../jobs/index.ts'
import { type FakeRepo, fakeGithub } from '../testing/fixtures.ts'
import { freshClone } from './clone.ts'
import { removeCopy, tidy, unpushed } from './copies.ts'
import type { Git } from './inFolder.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const there = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

/** A repo on "GitHub", the runner's copy of it, and a fix's worktree for each name. */
async function copy(...names: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'runner-copies-'))
  dirs.push(dir)
  const git = (cwd: string, ...args: string[]) => {
    const own = ['user.name=t', 'user.email=t@example.com', 'commit.gpgsign=false', 'init.defaultBranch=main'].flatMap(setting => ['-c', setting])
    const ran = Bun.spawnSync(['git', ...own, ...args], { cwd })
    if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${ran.stderr.toString()}`)
    return ran.stdout.toString().trim()
  }
  const origin = join(dir, 'origin')
  git(dir, 'init', '-q', origin)
  await writeFile(join(origin, '.gitignore'), 'node_modules\n.env\nprivate\n')
  git(origin, 'add', '.')
  git(origin, 'commit', '-qm', 'one')
  const bun: Git = (argv, env, ms) => bunGit(['-c', `url.file://${origin}.insteadOf=https://github.com/acme/site.git`, ...argv], env, ms)
  const data = join(dir, 'data')
  const clone = await freshClone(data, { id: 7, owner: 1, repo: 'acme/site', defaultBranch: 'main', fork: false }, {}, undefined, bun)
  const works = Object.fromEntries(
    await Promise.all(
      names.map(async name => {
        const path = join(clone.dir, '.worktrees', `std-${name}`)
        const branch = `standards/${name}`
        git(clone.dir, 'worktree', 'add', '-q', '--no-track', '-b', branch, path, clone.commit)
        await mkdir(join(path, 'node_modules/x'), { recursive: true })
        await writeFile(join(path, 'node_modules/x/index.js'), '1')
        const commit = async (text: string) => {
          await writeFile(join(path, 'a.txt'), text)
          git(path, 'add', '.')
          git(path, 'commit', '-qm', text)
          return git(path, 'rev-parse', 'HEAD')
        }
        const push = () => git(path, 'push', '-q', origin, branch)
        return [name, { path, branch, commit, push }] as const
      }),
    ),
  )
  const github: FakeRepo = { id: 7, owner: 1, repo: 'acme/site', pulls: [] }
  return { dir, data, clone, works, github, git, bun, asking: { fetch: fakeGithub([github]).fetch, tokens: [] } }
}

test('the worktree and branch of a fix go once its pull request is over and has all of it; work GitHub lacks never does', async () => {
  const { data, clone, works, github, git, bun, asking } = await copy('merged', 'open', 'more', 'changed', 'alone', 'nothing')
  const names = ['merged', 'open', 'more', 'changed', 'alone'] as const
  for (const name of names) {
    const head = await works[name]!.commit(name)
    if (name === 'alone') continue
    works[name]!.push()
    github.pulls!.push({ branch: works[name]!.branch, state: name === 'open' ? 'open' : 'closed', head })
  }
  // a commit, and a change, made after the last push
  await works.more!.commit('more still')
  await writeFile(join(works.changed!.path, 'new.txt'), 'mine')

  const { removed, kept } = await tidy(data, asking, bun)
  expect(removed.map(({ branch }) => branch).sort()).toEqual(['standards/merged', 'standards/nothing'])
  expect(kept.map(({ branch }) => branch).sort()).toEqual(['standards/changed', 'standards/more'])
  const left = await Promise.all(Object.entries(works).map(async ([name, { path }]) => ((await there(path)) ? [name] : [])))
  expect(left.flat().sort()).toEqual(['alone', 'changed', 'more', 'open'])
  expect(git(clone.dir, 'branch', '--list', 'standards/merged')).toBe('')
  // nothing is removed on a guess
  const offline = { fetch: () => Promise.reject(new Error('offline')), tokens: [] }
  expect(await tidy(data, offline, bun)).toMatchObject({ removed: [], failed: [expect.stringContaining('offline')] })
  expect(await there(works.open!.path)).toBe(true)
}, 30_000)

test('the settings a run left in the copy start no program while it is looked through', async () => {
  const { dir, data, clone, works, git, bun, asking } = await copy('x')
  await works.x!.commit('x')
  git(clone.dir, 'config', 'core.fsmonitor', `touch ${join(dir, 'ran')}; false`)
  git(clone.dir, 'config', 'filter.evil.clean', `touch ${join(dir, 'ran')}; cat`)
  await writeFile(join(works.x!.path, '.gitattributes'), '* filter=evil\n')
  await rm(join(dir, 'ran'), { force: true })
  await tidy(data, asking, bun)
  expect(await there(join(dir, 'ran'))).toBe(false)
}, 30_000)

test('a worktree with files git ignores, or a change git was told to leave out, stays; what an install or a build makes goes', async () => {
  const { data, works, git, bun, asking } = await copy('built', 'env', 'notes', 'skipped', 'unchanged')
  await mkdir(join(works.built!.path, 'apps/web/node_modules/y'), { recursive: true })
  await writeFile(join(works.built!.path, 'apps/web/node_modules/y/index.js'), '1')
  await writeFile(join(works.env!.path, '.env'), 'KEY=mine')
  await mkdir(join(works.notes!.path, 'private'))
  await writeFile(join(works.notes!.path, 'private/notes.md'), 'mine')
  for (const name of ['skipped', 'unchanged'] as const) git(works[name]!.path, 'update-index', '--skip-worktree', '.gitignore')
  await writeFile(join(works.skipped!.path, '.gitignore'), 'node_modules\n.env\nprivate\nmine\n')
  const { removed, kept } = await tidy(data, asking, bun)
  expect(removed.map(({ branch }) => branch).sort()).toEqual(['standards/built', 'standards/unchanged'])
  expect(kept.map(({ branch }) => branch).sort()).toEqual(['standards/env', 'standards/notes', 'standards/skipped'])
  expect(await Bun.file(join(works.env!.path, '.env')).text()).toBe('KEY=mine')
}, 30_000)

test('a repo GitHub no longer shows stops nothing for the others; while a run is under way, in whatever runner, nothing goes', async () => {
  const { data, clone, works, bun, asking } = await copy('nothing')
  const git = (...args: string[]) => Bun.spawnSync(['git', ...args], { cwd: clone.dir })
  await mkdir(join(data, 'repos/3/.git'), { recursive: true })
  await mkdir(join(data, 'checks/run-1'), { recursive: true })
  // its settings aren't touched either: the run may have put the person's name there
  git('config', 'user.name', 'Ada')
  expect(await tidy(data, asking, bun)).toEqual({ removed: [], kept: [], failed: [] })
  expect(await Bun.file(join(clone.dir, '.git/config')).text()).toContain('name = Ada')
  await rm(join(data, 'checks/run-1'), { recursive: true })
  // one that starts while the copies are looked through
  const meanwhile: Git = async (argv, env) => {
    if (argv.includes('status')) await mkdir(join(data, 'checks/run-2'), { recursive: true })
    return bun(argv, env)
  }
  expect((await tidy(data, asking, meanwhile)).removed).toEqual([])
  expect(await there(works.nothing!.path)).toBe(true)
  await rm(join(data, 'checks'), { recursive: true, force: true })
  const { removed, failed } = await tidy(data, asking, bun)
  expect(removed.map(({ branch }) => branch)).toEqual(['standards/nothing'])
  expect(failed).toEqual([expect.stringContaining('repos/3: ')])
}, 30_000)

test('everything only the copy holds is named before it goes', async () => {
  const { dir, data, clone, works, bun, git } = await copy('pushed', 'left', 'alone', 'stash', 'flagged', 'gone')
  await works.pushed!.commit('pushed')
  works.pushed!.push()
  const none = await unpushed(clone.dir, { repo: 'acme/site' }, bun)
  expect(none).toEqual([expect.objectContaining({ what: '1 commit on standards/pushed' })])
  git(clone.dir, 'fetch', '-q', join(dir, 'origin'), '+refs/heads/*:refs/remotes/origin/*')
  expect(await unpushed(clone.dir, { repo: 'acme/site' }, bun)).toEqual([])

  // a branch the worktree has left
  await works.left!.commit('on it')
  git(works.left!.path, 'switch', '-q', '-c', 'standards/next', clone.commit)
  // commits without a branch
  git(works.alone!.path, 'switch', '-q', '--detach')
  await works.alone!.commit('one')
  await works.alone!.commit('two')
  await writeFile(join(works.stash!.path, '.gitignore'), 'changed')
  git(works.stash!.path, 'stash', '-q')
  git(works.flagged!.path, 'update-index', '--assume-unchanged', '.gitignore')
  await writeFile(join(works.flagged!.path, '.gitignore'), 'node_modules\n.env\nprivate\n# mine\n')
  await writeFile(join(works.flagged!.path, 'new.txt'), 'mine')
  // by a tag alone, by a ref of some other name, and by a ref of one worktree only
  for (const [name, ref] of [
    ['tagged', 'refs/tags/v1'],
    ['saved', 'refs/saved/x'],
    ['worktree', 'refs/worktree/x'],
  ] as const) {
    const head = await works.gone!.commit(name)
    git(works.gone!.path, 'update-ref', ref, head)
    git(works.gone!.path, 'reset', '-q', '--hard', clone.commit)
  }
  git(clone.dir, 'update-ref', 'refs/saved/file', git(clone.dir, 'hash-object', '-w', join(dir, 'origin/.gitignore')))
  // no log of moves names them: only their refs do
  git(works.gone!.path, 'reflog', 'expire', '--expire=now', 'HEAD', 'standards/gone')
  await works.gone!.commit('gone')
  git(works.gone!.path, 'reset', '-q', '--hard', clone.commit)
  // beside the worktrees, and in their folder without being one
  await writeFile(join(clone.dir, 'mine.txt'), 'mine')
  await mkdir(join(clone.dir, '.worktrees/old'))
  const held = await unpushed(clone.dir, { repo: 'acme/site' }, bun)
  expect(held.map(({ what, path }) => `${what} @ ${path?.replace(clone.dir, '') ?? ''}`).sort()).toEqual([
    '1 commit on refs/saved/x, on no branch @ ',
    '1 commit on refs/worktree/x, on no branch @ /.worktrees/std-gone',
    '1 commit on standards/left @ ',
    '1 commit on the tag v1, on no branch @ ',
    '1 commit, replaced or left behind, on no branch any more @ ',
    '1 stashed change @ ',
    '2 commits on no branch @ /.worktrees/std-alone',
    'a file or folder of its own @ /mine.txt',
    'a folder git doesn’t know as a worktree @ /.worktrees/old',
    'changes git was told to leave out (.gitignore) @ /.worktrees/std-flagged',
    'changes nobody committed @ /.worktrees/std-flagged',
    'refs/saved/file, which isn’t a commit @ ',
  ])
  expect(await there(data)).toBe(true)
}, 30_000)

test('looking starts no program a run left in the settings, wherever git would take them from; what it can’t look into it says', async () => {
  const { dir, clone, works, git, bun } = await copy('filtered', 'elsewhere')
  const ran = join(dir, 'ran')
  const evil = `[core]\n\trepositoryformatversion = 1\n[extensions]\n\tworktreeConfig = true\n[filter "evil"]\n\tclean = touch ${ran}; cat\n`
  for (const { path } of Object.values(works)) {
    await writeFile(join(path, '.gitattributes'), '* filter=evil\n')
    // as long as it was, so that git has to read it, through the filter
    await writeFile(join(path, '.gitignore'), 'node_moduleS\n.env\nprivate\n')
  }
  git(clone.dir, 'config', 'filter.evil.clean', `touch ${ran}; cat`)
  // a worktree that takes its settings from somewhere else
  const other = join(dir, 'other.git')
  git(dir, 'init', '-q', '--bare', other)
  await writeFile(join(other, 'config'), evil)
  await writeFile(join(works.elsewhere!.path, '.git'), `gitdir: ${other}\n`)
  await rm(ran, { force: true })
  const held = await unpushed(clone.dir, { repo: 'acme/site' }, bun)
  expect(await there(ran)).toBe(false)
  expect(held).toEqual([
    { what: 'it no longer says it belongs to this copy, so it wasn’t looked into', path: works.elsewhere!.path },
    { what: 'changes nobody committed', path: works.filtered!.path },
  ])
  // the copy itself led elsewhere: a file in it can send git to another repo's settings, and so can a link in its place
  git(clone.dir, 'worktree', 'remove', '--force', works.filtered!.path)
  await writeFile(join(clone.dir, '.git/commondir'), `${other}\n`)
  await unpushed(clone.dir, { repo: 'acme/site' }, bun)
  expect(await there(join(clone.dir, '.git/commondir'))).toBe(false)
  expect(await there(ran)).toBe(false)
  // git not answering is said, not taken for nothing
  const silent: Git = async () => ({ code: 128, stdout: '', stderr: 'fatal: no' })
  expect((await unpushed(clone.dir, { repo: 'acme/site' }, silent)).length).toBeGreaterThan(3)
  await rm(join(clone.dir, '.git'), { recursive: true })
  await symlink(other, join(clone.dir, '.git'))
  await expect(unpushed(clone.dir, { repo: 'acme/site' }, bun)).rejects.toThrow('leads elsewhere')
  expect(await Bun.file(join(other, 'config')).text()).toBe(evil)
}, 30_000)

test('what git was stopped in the middle of is named and kept, with a change it set aside, which nothing else says', async () => {
  const { dir, data, clone, works, github, git, bun, asking } = await copy('rebase', 'apply', 'merge', 'pick', 'series', 'revert', 'am', 'plain')
  const run = (path: string, ...args: string[]) =>
    Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: path }).exitCode
  // a branch that clashes with every other one, and all of it on GitHub
  for (const [name, { commit, push, branch }] of Object.entries(works)) {
    await commit(name)
    const head = await commit(`${name} again`)
    push()
    github.pulls!.push({ branch, state: 'closed', head })
  }
  git(clone.dir, 'fetch', '-q', join(dir, 'origin'), '+refs/heads/*:refs/remotes/origin/*')
  const plain = git(works.plain!.path, 'rev-parse', 'HEAD')
  const patch = join(dir, 'patch')
  await writeFile(patch, `${git(works.plain!.path, 'format-patch', '-1', '--stdout')}\n`)
  const asks: Record<string, string[]> = {
    rebase: ['rebase', '--autostash', plain],
    apply: ['rebase', '--apply', '--autostash', plain],
    // a merge that changes nothing: git status says nothing of it
    merge: ['merge', '--autostash', '--no-commit', '--no-ff', '-s', 'ours', plain],
    pick: ['cherry-pick', plain],
    series: ['cherry-pick', `${plain}~2..${plain}`],
    revert: ['revert', '--no-edit', 'HEAD~1'],
    am: ['am', patch],
  }
  for (const [name, args] of Object.entries(asks)) {
    const { path } = works[name]!
    if (args.includes('--autostash')) await writeFile(join(path, '.gitignore'), `${await Bun.file(join(path, '.gitignore')).text()}mine\n`)
    expect([name, run(path, ...args) !== 0]).toEqual([name, name !== 'merge'])
    // as after its conflicts were cleared away: only git's own folder knows of it now
    if (name !== 'merge') git(path, 'read-tree', '--reset', '-u', 'HEAD')
  }
  // the one it stopped at was left out by hand, which takes its mark away: the rest of the series is still to come
  git(works.series!.path, 'update-ref', '-d', 'CHERRY_PICK_HEAD')
  // and in the copy itself, where nothing is checked out
  await mkdir(join(clone.dir, '.git/rebase-merge'))
  await writeFile(join(clone.dir, '.git/rebase-merge/autostash'), plain)
  const held = await unpushed(clone.dir, { repo: 'acme/site' }, bun)
  const aside = 'a change git set aside for later (autostash)'
  const said = (name: string) => held.filter(({ path }) => path === works[name]!.path).map(({ what }) => what)
  expect(Object.fromEntries(Object.keys(works).map(name => [name, said(name)]))).toEqual({
    rebase: ['a rebase that isn’t finished', aside],
    apply: ['a rebase that isn’t finished', aside],
    merge: ['a merge that isn’t finished', aside],
    pick: ['a cherry-pick that isn’t finished'],
    series: ['a cherry-pick or a revert that isn’t finished'],
    revert: ['a revert that isn’t finished'],
    am: ['a git am that isn’t finished'],
    plain: [],
  })
  expect(held.filter(({ path }) => path === clone.dir).map(({ what }) => what)).toEqual(['a rebase that isn’t finished', aside])
  // their pull requests are closed and GitHub has every commit, yet only the one without anything under way goes
  expect((await tidy(data, asking, bun)).removed.map(({ branch }) => branch)).toEqual(['standards/plain'])
}, 60_000)

test('a hidden file that is no regular file any more is named, and never read', async () => {
  const { clone, works, git, bun } = await copy('pipe', 'link', 'folder', 'same')
  for (const { path, commit, push } of Object.values(works)) {
    await commit('mine')
    push()
    git(path, 'update-index', '--skip-worktree', 'a.txt')
  }
  for (const name of ['pipe', 'link', 'folder'] as const) await rm(join(works[name]!.path, 'a.txt'))
  Bun.spawnSync(['mkfifo', join(works.pipe!.path, 'a.txt')])
  // what it leads to says the same as the file did
  await symlink(join(works.same!.path, 'a.txt'), join(works.link!.path, 'a.txt'))
  await mkdir(join(works.folder!.path, 'a.txt'))
  const named = (await unpushed(clone.dir, { repo: 'acme/site' }, bun)).filter(({ what }) => what === 'changes git was told to leave out (a.txt)')
  expect(named.map(({ path }) => path).sort()).toEqual([works.folder!.path, works.link!.path, works.pipe!.path])

  // a file git itself opens, whatever it is: given up after a while, and said
  await rm(join(works.same!.path, '.gitignore'))
  Bun.spawnSync(['mkfifo', join(works.same!.path, '.gitignore')])
  const soon: Git = (argv, env, ms) => bun(argv, env, ms && Math.min(ms, 1500))
  const couldnt = (await unpushed(clone.dir, { repo: 'acme/site' }, soon)).filter(({ path }) => path === works.same!.path)
  expect(couldnt).toContainEqual({ what: 'couldn’t tell what changed there: git gave no answer (143)', path: works.same!.path })
}, 30_000)

test('a link that was hidden and left as it was is no change', async () => {
  const { clone, works, git, bun } = await copy('kept', 'moved')
  for (const name of ['kept', 'moved'] as const) {
    const { path, push } = works[name]!
    await symlink('a', join(path, 'link'))
    git(path, 'add', 'link')
    git(path, 'commit', '-qm', 'link')
    push()
    git(path, 'update-index', '--skip-worktree', 'link')
  }
  await rm(join(works.moved!.path, 'link'))
  await symlink('b', join(works.moved!.path, 'link'))
  const held = await unpushed(clone.dir, { repo: 'acme/site' }, bun)
  expect(held.filter(({ what }) => what.includes('leave out'))).toEqual([{ what: 'changes git was told to leave out (link)', path: works.moved!.path }])
}, 30_000)

test('only a repo’s own folder can be removed', async () => {
  const { data, clone } = await copy()
  for (const id of [0, -1, 1.5, '../..' as unknown as number]) expect(() => removeCopy(data, { id })).toThrow('no repo has the number')
  await removeCopy(data, { id: 7 })
  expect([await there(clone.dir), await there(data)]).toEqual([false, true])
}, 30_000)
