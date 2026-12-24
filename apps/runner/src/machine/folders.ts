import { constants } from 'node:fs'
import { chmod, lstat, mkdir, open, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

/**
 * Makes `dir` and each of `below` inside the one before it, all readable by this user alone, and returns the last. One
 * made earlier, or by hand, is made private too: mkdir's mode applies only to what it creates.
 */
export async function privateFolder(dir: string, ...below: string[]): Promise<string> {
  let folder = dir
  for (const name of ['', ...below]) {
    folder = join(folder, name)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await chmod(folder, 0o700)
  }
  return folder
}

/** Where a run keeps everything it makes, removed when it ends: one folder directly in `checks`, whatever the app calls the run. */
export function runFolder(dataDir: string, runId: string): string {
  const all = join(dataDir, 'checks')
  const folder = join(all, runId)
  if (!/^[\w-]{1,80}$/.test(runId) || dirname(folder) !== all) throw new Error(`a run can’t be called ${JSON.stringify(runId)}`)
  return folder
}

/** More than any file of a git folder that is read here holds. */
const MOST = 1024 * 1024

/**
 * The text of a file in a git folder, which others may have written into: empty when it can't be read, or is no regular file of a
 * sane size. A named pipe there has no end, so it is opened without waiting and looked at before it is read; a link isn't followed.
 */
export async function readText(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(() => undefined)
  if (!file) return ''
  try {
    const info = await file.stat()
    return info.isFile() && info.size <= MOST ? await file.readFile('utf8') : ''
  } catch {
    return ''
  } finally {
    await file.close()
  }
}

/** A checkout's git folder, the one its worktrees share: `.git` may be a file pointing elsewhere (worktrees, submodules). Read as text. */
export async function commonGitDir(checkout: string): Promise<string | undefined> {
  const dotGit = join(checkout, '.git')
  const info = await stat(dotGit).catch(() => undefined)
  if (!info) return undefined
  if (info.isDirectory()) return dotGit
  const pointer = (await readText(dotGit)).match(/^gitdir:\s*(.+)$/m)?.[1]?.trim()
  if (!pointer) return undefined
  const gitDir = resolve(checkout, pointer)
  const common = (await readText(join(gitDir, 'commondir'))).trim()
  return common ? resolve(gitDir, common) : gitDir
}

const isLink = (path: string) =>
  lstat(path).then(
    info => info.isSymbolicLink(),
    () => false,
  )

/** Why a checkout's settings read as empty, when it is for a link in their place, which `readText` doesn't follow. */
export async function skippedLink(checkout: string): Promise<string | undefined> {
  const dotGit = join(checkout, '.git')
  const skipped = (path: string) => `${path} is a link, which isn’t followed`
  // a link to a folder is that folder
  if ((await isLink(dotGit)) && !(await stat(dotGit).catch(() => undefined))?.isDirectory()) return skipped(dotGit)
  const common = await commonGitDir(checkout)
  return common && (await isLink(join(common, 'config'))) ? skipped(join(common, 'config')) : undefined
}
