import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { env as environment, heldSecrets, proxyNote } from '../env/index.ts'
import { directVersions, isBerry, isolated, LINKED, LOCKFILES, type Program, scriptsOff, unfitYarn } from '../install/index.ts'
import { withoutSecrets } from '../secrets/index.ts'
import { exec, noRepoCode } from '../shell/index.ts'

const INSTALL_TIMEOUT_MS = 10 * 60_000

/** Each manager's install of exactly what its lockfile says, and what a worker may run. */
const COMMANDS: Record<Program, { install: [Program, ...string[]]; tools: string[] }> = {
  bun: { install: ['bun', 'install', '--frozen-lockfile'], tools: ['Bash(bun *)', 'Bash(bunx *)'] },
  pnpm: { install: ['pnpm', 'install', '--frozen-lockfile'], tools: ['Bash(pnpm *)'] },
  yarn: { install: ['yarn', 'install', '--frozen-lockfile'], tools: ['Bash(yarn *)'] },
  npm: { install: ['npm', 'ci'], tools: ['Bash(npm *)', 'Bash(npx *)'] },
}

/** A package manager, known by its lockfile. */
const MANAGERS = Object.entries(LOCKFILES).map(([lock, program]) => ({ lock, ...COMMANDS[program] }))

export type Manager = (typeof MANAGERS)[number]

/** How a fresh worktree got its dependencies, for the run record and the worker's prompt. */
export interface Setup {
  command: string
  ok: boolean
  /** The end of the output when it failed. */
  error?: string
  /** What the install was not given (`proxyNote`). */
  note?: string
  /** The folder it ran in, when that isn't the worktree's root. */
  dir?: string
}

/** The folder of the nearest lockfile at or above `dir`, no higher than `root`: a monorepo installs at its workspace root. */
export function installFolder(dir: string, root: string): string | undefined {
  for (let at = dir; ; at = dirname(at)) {
    if (managerOf(at)) return at
    if (at === root || dirname(at) === at) return undefined
  }
}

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
 * (`catalog:`, `file:`). Undefined when it isn't a dependency. `versions` keeps what one look has read: a later one reads anew.
 */
export function dependencyVersion(dir: string, name: string, versions: Map<string, string | undefined>) {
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

const yarnLockOf = (manager: Manager, dir: string) => (manager.lock === 'yarn.lock' ? readFileSync(join(dir, manager.lock), 'utf8') : '')

/** The install command with lifecycle scripts off (`scriptsOff`). */
export function withoutScripts(manager: Manager, dir: string): { cmd: string[]; env: Record<string, string> } {
  const off = scriptsOff(manager.install[0], yarnLockOf(manager, dir))
  return { cmd: [...manager.install, ...off.args], env: off.env }
}

/**
 * The step that runs the install scripts of Yarn and Bun, which download with an empty home folder (`isolated`): it installs or
 * builds again from what was downloaded, off the network, and the caller gives it the user's home, where what a script downloads
 * stays. `shared` has both steps use one download folder, in the empty home.
 */
function scriptsStep(manager: Manager, dir: string, emptyHome: string): { cmd: string[]; env: Record<string, string>; shared: Record<string, string> } {
  const again = { cmd: [...manager.install, '--offline', '--force'], env: {} }
  if (manager.lock !== 'yarn.lock') return { ...again, shared: {} }
  if (!isBerry(yarnLockOf(manager, dir))) return { ...again, shared: { YARN_CACHE_FOLDER: join(emptyHome, 'yarn-cache') } }
  return { cmd: ['yarn', 'rebuild'], env: { YARN_ENABLE_NETWORK: '0' }, shared: { YARN_GLOBAL_FOLDER: join(emptyHome, '.yarn', 'berry') } }
}

/**
 * Installs the dependencies of a fresh worktree, so its typecheck, lint and tests can run. Undefined without a
 * lockfile. `scripts` says whether the repo's install scripts (postinstall, prepare, a dependency's build) run: a fix
 * run's worker needs the repo as its developers have it, a check runs none of the repo's code it can avoid. Either
 * way the install gets only `toolEnv` (no host tokens), CI=1 so nothing prompts (and husky skips its git hooks), and
 * its deadline or `signal` stops its whole process group. Private packages come from the registries the user's `.npmrc`
 * holds a credential for, which the repo's settings never see (`isolated`). Scripts run with the user's home folder. A Yarn
 * that can't keep them off (`refusedYarn`) installs nothing.
 */
export async function installDeps(dir: string, { scripts, signal }: { scripts: boolean; signal?: AbortSignal }): Promise<Setup | undefined> {
  const manager = managerOf(dir)
  if (!manager) return undefined
  noRepoCode(manager.install, dir)
  const program = manager.install[0]
  // npm and pnpm keep the user's home folder, so one step is enough for them
  const after = scripts && (program === 'yarn' || program === 'bun')
  const { cmd, env } = scripts && !after ? { cmd: manager.install, env: {} } : withoutScripts(manager, dir)
  const command = (scripts ? manager.install : cmd).join(' ')
  const { result: ran, refused } = await isolated(dir, program, async own => {
    const step = (argv: string[], more: Record<string, string>) => exec(argv, { cwd: dir, timeoutMs: INSTALL_TIMEOUT_MS, env: { ...own, ...more }, signal })
    if (program === 'yarn' && isBerry(yarnLockOf(manager, dir))) {
      const asked = await step(['yarn', '--version'], env)
      const why = unfitYarn(asked)
      if (why) return { ...asked, code: 1, stdout: '', stderr: why }
    }
    const then = after ? scriptsStep(manager, dir, own.HOME!) : undefined
    const first = await step(cmd, { ...env, ...then?.shared })
    if (!then || first.code !== 0 || first.timedOut) return first
    const home = environment().HOME || homedir()
    return step(then.cmd, { ...then.env, ...then.shared, HOME: home, USERPROFILE: environment().USERPROFILE || home })
  })
  const proxy = proxyNote()
  const done = { command, ...(proxy ? { note: proxy } : {}) }
  if (ran.timedOut) return { ...done, ok: false, error: `didn't finish within ${INSTALL_TIMEOUT_MS / 60_000} minutes` }
  if (ran.code === 0) return { ...done, ok: true }
  const why = withoutSecrets(`${ran.stdout}\n${ran.stderr}`, heldSecrets()).trim().slice(-500) || `exited ${ran.code}`
  return { ...done, ok: false, error: refused.length ? `private packages couldn't be read: ${refused.join(', ')}\n${why}` : why }
}
