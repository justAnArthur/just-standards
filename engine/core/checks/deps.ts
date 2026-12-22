import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { isolated } from '../install/index.ts'
import { exec, noRepoCode } from '../shell/index.ts'
import { directVersions, LINKED } from './locked.ts'

const INSTALL_TIMEOUT_MS = 10 * 60_000

/** A package manager, known by its lockfile: the command that installs exactly what the lockfile says, and what a worker may run. */
const MANAGERS: { lock: string; install: ['npm' | 'pnpm' | 'yarn' | 'bun', ...string[]]; tools: string[] }[] = [
  { lock: 'bun.lock', install: ['bun', 'install', '--frozen-lockfile'], tools: ['Bash(bun *)', 'Bash(bunx *)'] },
  { lock: 'bun.lockb', install: ['bun', 'install', '--frozen-lockfile'], tools: ['Bash(bun *)', 'Bash(bunx *)'] },
  { lock: 'pnpm-lock.yaml', install: ['pnpm', 'install', '--frozen-lockfile'], tools: ['Bash(pnpm *)'] },
  { lock: 'yarn.lock', install: ['yarn', 'install', '--frozen-lockfile'], tools: ['Bash(yarn *)'] },
  { lock: 'package-lock.json', install: ['npm', 'ci'], tools: ['Bash(npm *)', 'Bash(npx *)'] },
]

export type Manager = (typeof MANAGERS)[number]

/** How a fresh worktree got its dependencies, for the run record and the worker's prompt. */
export interface Setup {
  command: string
  ok: boolean
  /** The end of the output when it failed. */
  error?: string
}

const versions = new Map<string, string | undefined>()

/** The version the nearest lockfile at or above `dir` gives `name`, within its repo; undefined where none says. */
function lockedVersion(dir: string, name: string, range: string) {
  for (let at = dir; ; at = dirname(at)) {
    const lock = managerOf(at)?.lock
    if (lock && lock !== 'bun.lockb') {
      try {
        const version = directVersions(lock, readFileSync(join(at, lock), 'utf8'))(relative(at, dir), name, [range])
        return version === LINKED ? undefined : version
      } catch {
        return undefined
      }
    }
    if (lock || existsSync(join(at, '.git')) || dirname(at) === at) return undefined
  }
}

/**
 * The version of `name` the checkout at `dir` uses: the installed one in `node_modules`, else the one its lockfile pins, else
 * the first full version in package.json's range (`^16.3.0` → 16.3.0), else 0.0.0: it is used, at a version nothing here says
 * (`catalog:`, `file:`). Undefined when it isn't a dependency. Cached per process.
 */
export function dependencyVersion(dir: string, name: string) {
  const key = `${dir} ${name}`
  if (versions.has(key)) return versions.get(key)
  let version: string | undefined
  try {
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>
    const declared = ['dependencies', 'devDependencies', 'peerDependencies'].map(field => manifest[field]?.[name]).find(Boolean)
    if (declared) {
      try {
        version = (JSON.parse(readFileSync(join(dir, 'node_modules', name, 'package.json'), 'utf8')) as { version?: string }).version
      } catch {
        // not installed or unreadable: fall back to the lockfile, then the declared range
      }
      version ??=
        lockedVersion(dir, name, declared) ??
        declared.match(/\d+\.\d+\.\d+/)?.[0] ??
        declared
          .match(/\d+(\.\d+)?/)?.[0]
          ?.replace(/^(\d+)$/, '$1.0')
          .concat('.0') ??
        '0.0.0'
    }
  } catch {
    // no readable package.json: the dependency is unknown, so it doesn't apply
  }
  versions.set(key, version)
  return version
}

export const managerOf = (dir: string) => MANAGERS.find(manager => existsSync(join(dir, manager.lock)))

/**
 * The install command with lifecycle scripts off: every manager takes `--ignore-scripts` but Yarn Berry (a yarn.lock
 * with `__metadata`), which takes YARN_ENABLE_SCRIPTS=false instead.
 */
export function withoutScripts(manager: Manager, dir: string): { cmd: string[]; env: Record<string, string> } {
  if (manager.lock === 'yarn.lock') {
    const berry = readFileSync(join(dir, manager.lock), 'utf8').includes('__metadata:')
    if (berry) return { cmd: manager.install, env: { YARN_ENABLE_SCRIPTS: 'false' } }
  }
  return { cmd: [...manager.install, '--ignore-scripts'], env: {} }
}

/**
 * Installs the dependencies of a fresh worktree, so its typecheck, lint and tests can run. Undefined without a
 * lockfile. `scripts` says whether the repo's install scripts (postinstall, prepare, a dependency's build) run: a fix
 * run's worker needs the repo as its developers have it, a check runs none of the repo's code it can avoid. Either
 * way the install gets only `toolEnv` (no host tokens), CI=1 so nothing prompts (and husky skips its git hooks), and
 * its deadline or `signal` stops its whole process group. Private packages come from the registries the user's `.npmrc`
 * holds a credential for, which the repo's settings never see (`isolated`).
 */
export async function installDeps(dir: string, { scripts, signal }: { scripts: boolean; signal?: AbortSignal }): Promise<Setup | undefined> {
  const manager = managerOf(dir)
  if (!manager) return undefined
  noRepoCode(manager.install, dir)
  const { cmd, env } = scripts ? { cmd: manager.install, env: {} } : withoutScripts(manager, dir)
  const command = cmd.join(' ')
  const { result: ran, refused } = await isolated(dir, manager.install[0], own =>
    exec(cmd, { cwd: dir, timeoutMs: INSTALL_TIMEOUT_MS, env: { ...own, ...env }, signal }),
  )
  if (ran.timedOut) return { command, ok: false, error: `didn't finish within ${INSTALL_TIMEOUT_MS / 60_000} minutes` }
  if (ran.code === 0) return { command, ok: true }
  const why = `${ran.stdout}\n${ran.stderr}`.trim().slice(-500) || `exited ${ran.code}`
  return { command, ok: false, error: refused.length ? `private packages couldn't be read: ${refused.join(', ')}\n${why}` : why }
}
