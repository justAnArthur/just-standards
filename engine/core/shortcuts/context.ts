// What a judge of a pull request is shown besides its diff. Judges get no file tools: the change is written by whoever
// opened it, and a Read it can steer reaches the user's files too. So the engine picks what they need, out of git's
// objects, and never checks the change out: no hook or filter runs, and a symlink is a name, not a file to follow.
import { RunError, untrustedGit } from '../shell/index.ts'
import type { BaseFiles, DiffFile } from './diff.ts'

/** The whole files shown, in characters: more would cost each judge more than the diff itself. */
const MAX_FILES = 150_000
const MAX_FILE = 60_000
const MAX_PATHS = 40_000
/** Read at the root of the base branch: the rules a change is held to are not the ones it brings. */
const RULES = ['CLAUDE.md', 'AGENTS.md', 'GLOSSARY.md', 'package.json']

export interface Shown {
  path: string
  text: string
}

export interface RepoContext {
  /** the repo's own rules and its package.json, from the base branch */
  rules: Shown[]
  /** changed files in full, as the change leaves them */
  files: Shown[]
  /** of those, the ones too long to show */
  longRules: string[]
  /** edited files not shown in full: the diff is all the judges see of them */
  diffOnly: string[]
  /** the repo's paths with the change applied, nearest the changed files first, as many as fit */
  paths: string[]
  /** how many paths didn't fit */
  morePaths: number
}

interface Entry {
  path: string
  size: number
}

/** The plain files of a commit: no symlinks, no submodules. */
async function tree(commit: string, cwd: string, signal?: AbortSignal): Promise<Entry[]> {
  const listed = await untrustedGit(['ls-tree', '-r', '-l', '-z', '--full-tree', '--end-of-options', commit], { cwd, signal })
  if (!listed.ok) throw new RunError(`git ls-tree ${commit}: ${listed.stderr}`)
  return listed.stdout
    .split('\0')
    .map(entry => entry.match(/^100\d+ blob \w+ +(\d+)\t(.+)$/s))
    .filter(entry => entry !== null)
    .map(([, size, path]) => ({ path: path!, size: Number(size) }))
}

async function blob(commit: string, path: string, cwd: string, signal?: AbortSignal) {
  const shown = await untrustedGit(['cat-file', 'blob', '--end-of-options', `${commit}:${path}`], { cwd, signal })
  if (!shown.ok) throw new RunError(`git cat-file ${commit}:${path}: ${shown.stderr}`)
  return shown.stdout
}

export async function baseFiles(commit: string, cwd: string, signal?: AbortSignal): Promise<BaseFiles> {
  const paths = (await tree(commit, cwd, signal)).map(entry => entry.path)
  return { paths, read: path => blob(commit, path, cwd, signal) }
}

/** What fits of `wanted`, in order, as text. */
async function shown(wanted: Entry[], commit: string, cwd: string, signal?: AbortSignal) {
  const files: Shown[] = []
  const left: string[] = []
  let room = MAX_FILES
  for (const { path, size } of wanted) {
    if (size > Math.min(room, MAX_FILE)) {
      left.push(path)
      continue
    }
    const text = await blob(commit, path, cwd, signal)
    files.push({ path, text })
    room -= text.length
  }
  return { files, left }
}

/** A path's folders, its own first and the root (``) last. */
function folders(path: string) {
  const parts = path.split('/').slice(0, -1)
  return Array.from({ length: parts.length + 1 }, (_, up) => parts.slice(0, parts.length - up).join('/'))
}

/**
 * Paths by how near they are to a changed file: those in its folder, those in the folders above it, then the rest by the
 * steps between the folders. In a large repo the list is cut, and a helper or a test is most often beside what changed.
 */
export function nearestFirst(paths: string[], changed: string[]) {
  const above = new Map<string, number>()
  for (const path of changed) for (const [up, folder] of folders(path).entries()) above.set(folder, Math.min(up, above.get(folder) ?? Infinity))
  const distance = (path: string) => {
    const [own = Infinity, ...higher] = folders(path).map((folder, down) => (above.get(folder) ?? Infinity) + down)
    // in a changed file's folder or one above it: before any other, however near
    return own < Infinity ? { aside: 0, steps: own } : { aside: 1, steps: Math.min(...higher) }
  }
  return paths
    .map(path => ({ path, ...distance(path) }))
    .sort((a, b) => a.aside - b.aside || a.steps - b.steps)
    .map(({ path }) => path)
}

export async function repoContext(changed: DiffFile[], commits: { base: string; head: string }, cwd: string, signal?: AbortSignal): Promise<RepoContext> {
  const after = await tree(commits.head, cwd, signal)
  // a new file is in the diff whole
  const edited = new Set(changed.filter(file => !file.added && !file.deleted && !file.binary).map(file => file.path))
  const rules = (await tree(commits.base, cwd, signal)).filter(entry => RULES.includes(entry.path))
  const files = await shown(
    after.filter(entry => edited.has(entry.path)),
    commits.head,
    cwd,
    signal,
  )
  const inFull = new Set(files.files.map(file => file.path))
  const paths: string[] = []
  let room = MAX_PATHS
  for (const path of nearestFirst(
    after.map(entry => entry.path),
    changed.map(file => file.path),
  )) {
    room -= path.length + 1
    if (room < 0) break
    paths.push(path)
  }
  const held = await shown(rules, commits.base, cwd, signal)
  return {
    rules: held.files,
    files: files.files,
    longRules: held.left,
    diffOnly: [...edited].filter(path => !inFull.has(path)),
    paths,
    morePaths: after.length - paths.length,
  }
}
