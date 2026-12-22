// Telling a program of a checked repo from one of this machine's or the engine's own, for a run that must start none of the first.
import { existsSync, readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { which } from '../env/index.ts'

const ENGINE = realpathSync(join(import.meta.dir, '../../..'))
/** Programs that run the file they are given, the first argument that is no switch; what follows it is the file's own. */
const INTERPRETERS = /^(bun|bunx|node|nodejs|deno|npx|tsx|ts-node|python[\d.]*|ruby|perl|php)$/
/** Programs any argument of may be a command. */
const SHELLS = /^(sh|bash|zsh|dash|env|xargs|nohup|time|timeout)$/
/** Programs the engine has look at a repo without running anything of it: their calls turn off what its settings name. */
const READERS = /^(git|gh)$/

const real = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

/** The folders of the repo a checked path is in, as it is spelled: its checkout's root, and for a worktree the checkout it belongs to. */
function rootsOf(start: string): string[] {
  for (let at = start; ; at = dirname(at)) {
    const git = join(at, '.git')
    if (existsSync(git)) {
      let main: string | undefined
      try {
        // a worktree's .git is a file that names `<checkout>/.git/worktrees/<name>`
        main = readFileSync(git, 'utf8').match(/^gitdir: (.+)\/\.git\/worktrees\/[^/]+\s*$/)?.[1]
      } catch {
        // a folder: the checkout itself
      }
      return [at, ...(main ? [main] : [])]
    }
    if (dirname(at) === at) return [start]
  }
}

/** Whose programs this process must not start; none until `refuseRepoCode`. */
let checked: string[] = []
/** From now on this process starts nothing of the repos checked at `paths`: it holds a token such a program could read. None: anything goes again. */
export function refuseRepoCode(paths: string[]) {
  checked = [...new Set(paths.flatMap(path => [resolve(path), real(path) ?? resolve(path)]).flatMap(path => [path, ...rootsOf(path)]))]
}

const inside = (path: string) => checked.find(root => path === root || path.startsWith(`${root}/`))

/**
 * The checked repo a path leads through, at any of its steps: a link of the repo's to a program elsewhere is the repo's choice
 * of program, and one elsewhere that leads into the repo is the repo's program.
 */
function repoOf(path: string): string | undefined {
  let left = resolve(path).split('/').filter(Boolean)
  let at = ''
  const given = inside(resolve(path))
  if (given) return given
  for (let links = 0; left.length;) {
    const next = `${at}/${left.shift()!}`
    const through = inside(next)
    if (through) return through
    let to: string | undefined
    try {
      to = readlinkSync(next)
    } catch {
      // no link
    }
    if (to === undefined) at = next
    else {
      // a loop leads nowhere a program could be
      if (++links > 40) return undefined
      left = [
        ...resolve(at || '/', to)
          .split('/')
          .filter(Boolean),
        ...left,
      ]
      at = ''
    }
  }
  return undefined
}

/** A path that is the engine's own, also where the engine's own checkout is what is checked. */
const ours = (path: string) => !!real(path)?.startsWith(`${ENGINE}/`)

/**
 * Throws when a command would run the code of a repo named to `refuseRepoCode`: its program, or a file or command an interpreter
 * is given, is the repo's, or it is started in the repo, where a package manager or a linter takes its program and settings from.
 */
export function noRepoCode(cmd: string[], cwd: string | undefined) {
  if (!checked.length) return
  const [program = '', ...args] = cmd
  const name = basename(program)
  const at = resolve(cwd ?? process.cwd())
  const found = program.includes('/') ? resolve(at, program) : which(program, cwd)
  // a lockfile is printed, not run; a switch may hold a path as well as an argument
  const file = args.findIndex(arg => !arg.startsWith('-'))
  const given = (SHELLS.test(name) ? args : INTERPRETERS.test(name) ? args.slice(0, file < 0 ? undefined : file + 1) : []).filter(
    arg => !arg.endsWith('.lockb'),
  )
  const repo =
    (found && !ours(found) ? repoOf(found) : undefined) ??
    given.flatMap(arg => (ours(resolve(at, arg)) ? [] : [repoOf(resolve(at, arg)) ?? checked.find(root => arg.includes(root))])).find(Boolean) ??
    (cwd && !READERS.test(name) ? repoOf(cwd) : undefined)
  if (repo)
    throw new Error(`this check would run ${name} in ${repo}, so code of the checked repo, beside this run's tokens: its item has to say runs_repo_code: true`)
}
