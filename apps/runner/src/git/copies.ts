// The runner's copies of the repos it fixes: what may go from them, and what a person has to say yes to first.
import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, readlink, realpath, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Git } from '../jobs/index.ts'
import { type Asking, byId, type Known, pullsOf } from '../trust/index.ts'
import { cloneOf, gitFolderOf, resetSettings } from './clone.ts'
import { quietArgs } from './index.ts'

export interface Work {
  path: string
  /** None where it has a commit checked out without a branch. */
  branch?: string
  head: string
}

/** Something only a copy holds, or that couldn't be told: in words, and where it is if it is in one place. */
export interface Held {
  what: string
  path?: string
}

const there = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

/** The numbers of the repos there are copies of. */
export const copies = async (dataDir: string) => (await readdir(join(dataDir, 'repos')).catch(() => [])).filter(name => /^\d+$/.test(name)).map(Number)

/** The longest git may take over one question. It reads some files whatever they are, such as a .gitignore, and a named pipe in its place has no end. */
const ASK_MS = 60_000

/** git's answer, whole; throws with what couldn't be told when there is none. */
async function ask(git: Git, at: string, what: string, ...args: string[]) {
  const done = await git(quietArgs(at, ...args), undefined, ASK_MS)
  if (done.code !== 0) throw new Error(`couldn’t tell ${what}: ${done.stderr.trim().split('\n')[0] || `git gave no answer (${done.code})`}`)
  return done.stdout
}

/** The worktrees of a copy, wherever they are; not the copy's own folder, where nothing is checked out. */
export async function worksIn(dir: string, git: Git): Promise<Work[]> {
  const listed = await ask(git, dir, `which worktrees ${dir} has`, 'worktree', 'list', '--porcelain', '-z')
  // git says where they really are; a link on the way to the copy is kept as it was given
  const real = await realpath(dir)
  const given = (path: string) => (path.startsWith(`${real}/`) ? join(dir, path.slice(real.length)) : path)
  return listed.split('\0\0').flatMap((entry, i) => {
    const fields = Object.fromEntries(entry.split('\0').map(line => [line.split(' ', 1)[0]!, line.slice(line.indexOf(' ') + 1)]))
    if (i === 0 || !fields.worktree || !fields.HEAD) return []
    return [{ path: given(fields.worktree), head: fields.HEAD, ...(fields.branch ? { branch: fields.branch.replace('refs/heads/', '') } : {}) }]
  })
}

/** Folders and files that a build, an install or the system makes again: the only ones git ignores that aren't somebody's. */
const MADE_AGAIN =
  /^(node_modules|\.next|\.nuxt|\.output|\.turbo|\.cache|\.parcel-cache|\.svelte-kit|\.astro|\.vite|\.vercel|dist|build|out|coverage|target|__pycache__|\.venv|playwright-report|test-results|\.DS_Store|\.eslintcache|next-env\.d\.ts|.+\.tsbuildinfo)$/

/**
 * What git was stopped in the middle of, by its own folder for a worktree, and a change it set aside for that (`--autostash`). No
 * commit, branch or status says so: the change, and the patches still to come, are in that folder alone.
 */
async function underWay(own: string): Promise<string[]> {
  const has = (name: string) =>
    lstat(join(own, name)).then(
      () => true,
      () => false,
    )
  const found: string[] = []
  const rebase = (await has('rebase-merge')) || ((await has('rebase-apply')) && !(await has('rebase-apply/applying')))
  if (rebase) found.push('a rebase')
  else if (await has('rebase-apply')) found.push('a git am')
  else if (await has('CHERRY_PICK_HEAD')) found.push('a cherry-pick')
  else if (await has('REVERT_HEAD')) found.push('a revert')
  else if (await has('sequencer')) found.push('a cherry-pick or a revert')
  if (await has('MERGE_HEAD')) found.push('a merge')
  const aside = (await Promise.all(['rebase-merge/autostash', 'rebase-apply/autostash', 'MERGE_AUTOSTASH'].map(has))).some(Boolean)
  return [...found.map(what => `${what} that isn’t finished`), ...(aside ? ['a change git set aside for later (autostash)'] : [])]
}

/** The name git gives these bytes. */
const blobOf = (bytes: Buffer) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')

/**
 * What a worktree holds that no commit has: what git was stopped in the middle of, changes, files git doesn't know, those it ignores unless something makes them again, and
 * changes git was told not to mention (skip-worktree, assume-unchanged). What couldn't be told is in the list too: it is no nothing.
 */
async function uncommitted(dir: string, { path }: Work, git: Git): Promise<string[]> {
  const found: string[] = []
  try {
    const own = await gitFolderOf(dir, path)
    if (!own) return ['it no longer says it belongs to this copy, so it wasn’t looked into']
    found.push(...(await underWay(own)))
    const status = await ask(
      git,
      path,
      'what changed there',
      'status',
      '--porcelain',
      '-z',
      '--untracked-files=normal',
      '--ignored=matching',
      '--ignore-submodules=dirty',
    )
    const entries = status.split('\0').filter(Boolean)
    if (entries.some(entry => !entry.startsWith('!! '))) found.push('changes nobody committed')
    const ignored = entries.flatMap(entry => (entry.startsWith('!! ') ? [entry.slice(3)] : [])).filter(name => !MADE_AGAIN.test(basename(name)))
    if (ignored.length) found.push(`files git ignores (${ignored.slice(0, 3).join(', ')}${ignored.length > 3 ? ` and ${ignored.length - 3} more` : ''})`)
    // S, or a small letter: not looked at by status
    const flagged = (await ask(git, path, 'what git was told to leave out', 'ls-files', '-v', '-z')).split('\0').filter(line => /^[Sa-z] /.test(line))
    for (const name of flagged.map(line => line.slice(2))) {
      const now = await lstat(join(path, name)).catch(() => undefined)
      if (!now) continue
      const [mode, staged] = (await ask(git, path, `whether ${name} changed`, 'ls-files', '-s', '-z', '--', `:(literal)${name}`)).split(' ')
      // only a regular file is read: a named pipe in its place has no end, and a link is where it leads, not what is there
      const same = now.isFile()
        ? mode !== '120000' && (await ask(git, path, `whether ${name} changed`, 'hash-object', '--', name)).trim() === staged
        : now.isSymbolicLink() && mode === '120000' && blobOf(await readlink(join(path, name), 'buffer')) === staged
      if (!same) {
        found.push(`changes git was told to leave out (${name})`)
        break
      }
    }
    // their own settings could name programs, so git isn't asked in them
    const modules = (await ask(git, path, 'whether it has submodules', 'ls-files', '-s', '-z')).split('\0').filter(line => line.startsWith('160000 '))
    for (const name of modules.map(line => line.slice(line.indexOf('\t') + 1)))
      if (await there(join(path, name, '.git'))) {
        found.push(`submodules, which weren’t looked into (${name})`)
        break
      }
    return found
  } catch (error) {
    return [...found, error instanceof Error ? error.message : String(error)]
  }
}

/** Whether `commit` is in what `tip` has. */
const within = async (dir: string, commit: string, tip: string, git: Git) =>
  commit === tip || (await git(quietArgs(dir, 'merge-base', '--is-ancestor', commit, tip))).code === 0

/**
 * Everything a copy holds that GitHub may not have, as far as the last fetch knows: commits of any branch, tag or other ref, the stash and the commit
 * each worktree is at, those only git's log of moves still knows, what no commit has, and whatever else lies in the folder. Its
 * settings are written anew first, for which GitHub isn't asked.
 */
export async function unpushed(dir: string, repo: Pick<Known, 'repo'>, git: Git): Promise<Held[]> {
  const held: Held[] = []
  const told = async (look: () => Promise<void>) =>
    look().catch((error: unknown) => void held.push({ what: error instanceof Error ? error.message : String(error) }))
  await resetSettings(dir, repo, {})
  let works: Work[] = []
  await told(async () => void (works = await worksIn(dir, git)))
  const only = async (what: string, ...from: string[]) => Number(await ask(git, dir, what, 'rev-list', '--count', ...from, '--not', '--remotes=origin'))
  const commits = (n: number) => `${n} commit${n === 1 ? '' : 's'}`

  await told(async () => {
    const branches = (await ask(git, dir, 'which branches it has', 'for-each-ref', '--format=%(refname)', 'refs/heads')).split('\n').filter(Boolean)
    for (const ref of branches) {
      const name = ref.replace('refs/heads/', '')
      const n = await only(`what is on ${name}`, ref)
      const at = works.find(({ branch }) => branch === name)?.path
      if (n) held.push({ what: `${commits(n)} on ${name}`, ...(at ? { path: at } : {}) })
    }
  })
  const others: string[] = []
  /** The refs that are no branch, no stash and not GitHub's own: the copy's (`at` is its folder), or those one worktree has for itself. */
  const otherRefs = async (at: string, ...under: string[]) => {
    const format = '--format=%(objectname) %(objecttype) %(*objecttype) %(refname)'
    const listed = (await ask(git, at, 'which tags and other refs it has', 'for-each-ref', format, ...under)).split('\n').filter(Boolean)
    for (const line of listed) {
      const [id = '', type, tagged] = line.split(' ')
      const ref = line.slice(line.lastIndexOf(' ') + 1)
      if (/^refs\/(heads\/|remotes\/origin\/|stash$)/.test(ref)) continue
      const name = ref.replace('refs/tags/', 'the tag ')
      const path = at === dir ? {} : { path: at }
      if ((tagged || type) !== 'commit') {
        held.push({ what: `${name}, which isn’t a commit`, ...path })
        continue
      }
      others.push(id)
      const n = Number(await ask(git, dir, `what is on ${name}`, 'rev-list', '--count', id, '--not', '--branches', '--remotes=origin'))
      if (n) held.push({ what: `${commits(n)} on ${name}, on no branch`, ...path })
    }
  }
  await told(() => otherRefs(dir))
  let stashed: string[] = []
  await told(async () => {
    stashed = (await ask(git, dir, 'what is stashed', 'stash', 'list', '--format=%H')).split('\n').filter(Boolean)
    if (stashed.length) held.push({ what: `${stashed.length} stashed change${stashed.length === 1 ? '' : 's'}` })
  })
  for (const work of works) {
    if (!work.branch)
      await told(async () => {
        const n = await only(`what ${work.path} is at`, work.head)
        if (n) held.push({ what: `${commits(n)} on no branch`, path: work.path })
      })
    for (const what of await uncommitted(dir, work, git)) held.push({ what, path: work.path })
    if (await gitFolderOf(dir, work.path)) await told(() => otherRefs(work.path, 'refs/worktree', 'refs/bisect', 'refs/rewritten'))
  }
  await told(async () => {
    const named = [...works.map(({ head }) => head), '--branches', ...others, ...stashed]
    const n = Number(await ask(git, dir, 'what else it has', 'rev-list', '--count', '--reflog', '--not', '--remotes=origin', ...named))
    if (n) held.push({ what: `${commits(n)}, replaced or left behind, on no branch any more` })
  })
  await told(async () => {
    for (const what of await underWay(join(dir, '.git'))) held.push({ what, path: dir })
    const known = new Set(['.git', '.worktrees'])
    for (const name of await readdir(dir)) if (!known.has(name)) held.push({ what: 'a file or folder of its own', path: join(dir, name) })
    const ours = new Set(await Promise.all(works.map(({ path }) => realpath(path).catch(() => path))))
    for (const name of await readdir(join(dir, '.worktrees')).catch(() => [])) {
      const path = join(dir, '.worktrees', name)
      if (!ours.has(await realpath(path).catch(() => path))) held.push({ what: 'a folder git doesn’t know as a worktree', path })
    }
  })
  return held
}

/**
 * Removes the worktrees, and branches, of fixes that are over: their pull request was merged or closed and has every commit of
 * theirs, or they changed nothing. Work GitHub doesn't have stays, whatever became of the pull request, and so does everything while
 * a run is under way, in this runner or another. Returns what it removed and kept, and the copies it couldn't look through, with why.
 */
export async function tidy(dataDir: string, asking: Asking, git: Git): Promise<{ removed: Work[]; kept: Work[]; failed: string[] }> {
  const [removed, kept, failed]: [Work[], Work[], string[]] = [[], [], []]
  for (const id of await copies(dataDir)) {
    const dir = join(dataDir, 'repos', String(id))
    if ((await inUse(dataDir)) || !(await there(join(dir, '.git')))) continue
    try {
      const known = await byId(id, asking)
      // a run may have left settings there that name programs for git to start
      await resetSettings(dir, known, {})
      for (const work of await worksIn(dir, git)) {
        const { branch } = work
        // only what fixes make: a worktree somebody put elsewhere, or took off its branch, is theirs
        if (!branch || !work.path.includes('/.worktrees/')) continue
        if ((await uncommitted(dir, work, git)).length) {
          kept.push(work)
          continue
        }
        const nothing = await within(dir, work.head, `refs/remotes/origin/${known.defaultBranch}`, git)
        const pulls = nothing ? [] : await pullsOf(known, branch, asking)
        const over = nothing || (pulls.length > 0 && pulls.every(({ open }) => !open))
        let pushed = nothing
        for (const { head } of over ? pulls : []) pushed ||= await within(dir, work.head, head, git)
        if (!pushed) {
          // an open pull request's work is where it belongs
          if (over) kept.push(work)
          continue
        }
        // asked after the worktrees were listed: the run one of them is of had its folder before it
        if (await inUse(dataDir)) return { removed, kept, failed }
        // without --force: git itself keeps one with changes
        const gone = await git(quietArgs(dir, 'worktree', 'remove', work.path))
        if (gone.code !== 0) {
          kept.push(work)
          continue
        }
        await git(quietArgs(dir, 'branch', '-D', branch))
        removed.push(work)
      }
    } catch (error) {
      failed.push(`${dir}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { removed, kept, failed }
}

/** Whether a run is using the copies now: it has its folder until it ends. */
export const inUse = async (dataDir: string) => (await readdir(join(dataDir, 'checks')).catch(() => [])).length > 0

export const removeCopy = (dataDir: string, repo: Pick<Known, 'id'>) => {
  if (!Number.isSafeInteger(repo.id) || repo.id <= 0) throw new Error(`no repo has the number ${repo.id}`)
  return rm(cloneOf(dataDir, repo), { recursive: true, force: true })
}

/**
 * The copies of the repo called `name` (or of that number), by the address the runner wrote into them: a copy whose mark is gone has no
 * other name. One a run renamed is found by the name it has now, so what is done with it is asked first.
 */
export async function copiesOf(dataDir: string, name: string): Promise<{ id: number; repo: string }[]> {
  const found = await Promise.all(
    (await copies(dataDir)).map(async id => {
      const config = join(dataDir, 'repos', String(id), '.git', 'config')
      if (!(await lstat(config).catch(() => undefined))?.isFile()) return []
      const repo = (await readFile(config, 'utf8')).match(/^\s*url = https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\.git$/m)?.[1]
      return repo && [String(id), repo.toLowerCase()].includes(name.toLowerCase()) ? [{ id, repo }] : []
    }),
  )
  return found.flat()
}
