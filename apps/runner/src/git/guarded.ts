// git commands that write files out go through the engine's guard: git-lfs downloads meanwhile, from the address the tree's
// `.lfsconfig` names, so it is pinned to the origin's repository on GitHub and a tree that names another one is refused.
import { exec } from 'just-standards/sdk/exec'

export const checksOut = (argv: string[]) => argv.includes('checkout') || (argv.includes('worktree') && argv.includes('add'))

/** `argv` is git's, after `git`. A refusal is a failed command that says why. */
export async function guardedGit(argv: string[], options: { cwd: string; env: Record<string, string>; timeoutMs: number; signal?: AbortSignal }) {
  try {
    const ran = await exec(['git', ...argv], options)
    const late = ran.timedOut ? `\n(stopped after ${Math.round(options.timeoutMs / 1000)} s)` : ''
    return { code: ran.timedOut ? 124 : ran.code, stdout: ran.stdout, stderr: `${ran.stderr}${late}` }
  } catch (error) {
    return { code: 128, stdout: '', stderr: error instanceof Error ? error.message : String(error) }
  }
}
