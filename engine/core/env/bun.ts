import { join } from 'node:path'

/** What keeps Bun from downloading a package it misses, and from the files it reads in the folder it starts in, as far as it has a switch for each: the second layer, after starting elsewhere. */
export const BUN_ALONE = ['--no-install', '--config=/dev/null', '--no-env-file', '--tsconfig-override=/dev/null'] as const

/**
 * The command that runs one of our own scripts with this Bun, wherever it is started: in a checked repo, Bun would take code
 * and variables from the repo's files. It starts in `/` instead (cli/start.sh), and goes back once it runs; the script's first
 * import is `started-in.ts`.
 */
export const ownBun = (script: string, ...args: string[]): [string, ...string[]] =>
  // no sh of its own there: the switches alone
  process.platform === 'win32'
    ? [process.execPath, ...BUN_ALONE, script, ...args]
    : ['/bin/sh', join(import.meta.dir, '../../cli/start.sh'), process.execPath, script, ...args]
