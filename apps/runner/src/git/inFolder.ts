// git as the runner runs it in folders that others wrote into.
import { readdir, realpath, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { commonGitDir, readText } from '../machine/index.ts'

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

/** git, with variables for that one command; `signal` stops it, and what it started. */
export type Git = (
  argv: string[],
  env?: Record<string, string>,
  timeoutMs?: number,
  signal?: AbortSignal,
) => Promise<{ code: number; stdout: string; stderr: string }>

/**
 * Deletes a checkout's entries of worktrees that were under `root` and are gone, as `git worktree prune` does for every
 * such entry: any other, and a locked one, stays. Whether there was one.
 */
export async function forgetWorktrees(checkout: string, root: string): Promise<boolean> {
  const common = await commonGitDir(checkout)
  if (!common) return false
  let forgot = false
  for (const name of await readdir(join(common, 'worktrees')).catch(() => [])) {
    const entry = join(common, 'worktrees', name)
    const pointer = (await readText(join(entry, 'gitdir'))).trim()
    if (!pointer) continue
    const worktree = dirname(resolve(entry, pointer))
    if (!worktree.startsWith(`${root}/`) || (await exists(worktree)) || (await exists(join(entry, 'locked')))) continue
    await rm(entry, { recursive: true, force: true })
    forgot = true
  }
  return forgot
}

/** An app's folder in a checkout; undefined when it leads out of it: a folder of the repo may be a link, and an install would follow it. */
export async function appFolder(checkout: string, appDir: string): Promise<string | undefined> {
  const app = join(checkout, appDir)
  const real = await realpath(app).catch(() => undefined)
  const root = await realpath(checkout)
  return real && real !== root && !real.startsWith(`${root}/`) ? undefined : app
}

/** git in a checkout: none of the programs its own settings name (husky's hooks, a file-system monitor). The arguments after `git`. */
export const quietArgs = (dir: string, ...args: string[]) => ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', dir, ...args]

/** The same, as a whole command. */
export const gitIn = (dir: string, ...args: string[]) => ['git', ...quietArgs(dir, ...args)]
