// The package managers, by the lockfile each writes, and how each is told to run no install script.

export const LOCKFILES = {
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
  'package-lock.json': 'npm',
} as const

export type Lockfile = keyof typeof LOCKFILES
export type Program = (typeof LOCKFILES)[Lockfile]

/** Yarn 2 and newer: its lockfile has `__metadata`. */
export const isBerry = (yarnLock: string) => yarnLock.includes('__metadata:')

/** Why the Yarn that runs here, by what `yarn --version` says, can't install a Berry lockfile with scripts off. */
export const refusedYarn = (version: string) =>
  version.startsWith('2.')
    ? `Yarn ${version} isn't one known to keep the repo's own scripts off (--mode=skip-build, tested from Yarn 3), so it installs nothing: move the repo to Yarn 3 or newer (yarn set version stable)`
    : undefined

/** Why nothing is installed, by how `yarn --version` went: there is no Yarn, it failed, said no version, or one `refusedYarn` refuses. */
export function unfitYarn({ code, stdout, stderr }: { code: number; stdout: string; stderr: string }) {
  const version = stdout.trim()
  if (code === 0 && version) return refusedYarn(version)
  // 127: the program couldn't be started
  if (code === 127)
    return `Yarn isn't installed (\`yarn --version\` couldn't start), so nothing is installed${stderr.trim() ? `: ${stderr.trim().slice(-500)}` : ''}`
  return `\`yarn --version\` ${code === 0 ? 'said no version' : `failed with exit code ${code}`}, so nothing is installed${stderr.trim() ? `: ${stderr.trim().slice(-500)}` : ''}`
}

/**
 * What keeps an install from running scripts. Berry has no `--ignore-scripts`, and its `enableScripts` setting doesn't
 * stop a workspace's own `postinstall`: `--mode=skip-build` runs no build script at all. The setting stays, for what
 * Berry prepares while it downloads (a git dependency).
 */
export const scriptsOff = (program: Program, yarnLock: string): { args: string[]; env: Record<string, string> } =>
  program === 'yarn' && isBerry(yarnLock) ? { args: ['--mode=skip-build'], env: { YARN_ENABLE_SCRIPTS: 'false' } } : { args: ['--ignore-scripts'], env: {} }
