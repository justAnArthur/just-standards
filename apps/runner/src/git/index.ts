// git as the runner runs it in folders that others wrote into.

/** git in a checkout: none of the programs its own settings name (husky's hooks, a file-system monitor). The arguments after `git`. */
export const quietArgs = (dir: string, ...args: string[]) => ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', dir, ...args]

/** The same, as a whole command. */
export const gitIn = (dir: string, ...args: string[]) => ['git', ...quietArgs(dir, ...args)]
