// build/lint, build/typecheck and build/lint-rules: the repo's linter and tsc, run directly (never its own scripts,
// which may be `true`) on a fresh worktree of the committed code with the locked dependencies installed, its install
// scripts off.

import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { type Context, expandHome, hostEnv, installDeps, managerOf, type Outcome, run } from 'just-standards/sdk'
import { exec, listed } from 'just-standards/sdk/exec'
import { firstErrors } from './errors.ts'
import { lintRules } from './lint-rules.ts'
import { lint } from './linters.ts'
import { isOwnSource, trackedIn } from './sources.ts'
import { typecheck } from './tsc.ts'

/** The run's own worktree (core/fix.ts names them `std-<asset>-<item>`), or one of ours: checked in place. */
const OWN_WORKTREE = /\/\.worktrees\/std-[^/]+(\/|$)/

export interface RepoRun {
  lint: Outcome
  typecheck: Outcome
  rules: Outcome
}

/** The repo's own workspace packages that tsc could not find (TS2307), by name. */
export async function missingWorkspaceModules(output: string, root: string) {
  const wanted = new Set(
    [...output.matchAll(/TS2307: Cannot find module '([^']+)'|Cannot find module '([^']+)' or its corresponding type/g)].map(m => m[1] ?? m[2]) as string[],
  )
  if (wanted.size === 0) return []
  const listedFiles = await run(['git', 'ls-files', '--', 'package.json', '**/package.json'], root)
  const names = new Set<string>()
  for (const path of listedFiles.stdout.split('\n').filter(path => path && !path.includes('node_modules/'))) {
    try {
      const name = ((await Bun.file(join(root, path)).json()) as { name?: string }).name
      if (name) names.add(name)
    } catch {
      // not a readable manifest: it names no package
    }
  }
  const packageOf = (spec: string) =>
    spec
      .split('/')
      .slice(0, spec.startsWith('@') ? 2 : 1)
      .join('/')
  return [...new Set([...wanted].map(packageOf).filter(name => names.has(name)))]
}

/**
 * git for making the worktree, without the programs a checkout's config may name: its hooks (husky sets core.hooksPath to a
 * tracked folder) and file-system monitor. A filter (LFS) must run for the files to be whole; like every program here it
 * gets `toolEnv`, not the host's tokens, with what git needs to find its settings and reach a remote.
 */
const GIT_VARS = /^(SSH_AUTH_SOCK|GIT_SSH_COMMAND|GIT_SSL_CAINFO|GIT_CONFIG_GLOBAL|XDG_CONFIG_HOME|https?_proxy|all_proxy|no_proxy)$/i
const quietGit = (args: string[], cwd: string) =>
  exec(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd,
    timeoutMs: 10 * 60_000,
    env: { ...Object.fromEntries(Object.entries(hostEnv()).filter(([name]) => GIT_VARS.test(name))), GIT_TERMINAL_PROMPT: '0' },
  })

async function fresh(dir: string): Promise<RepoRun> {
  const all = (outcome: Outcome) => ({ lint: outcome, typecheck: outcome, rules: outcome })
  const top = await run(['git', 'rev-parse', '--show-toplevel', '--show-prefix', 'HEAD'], dir)
  if (!top.ok) return all({ state: 'error', evidence: `${dir} is not a git checkout` })
  const [root = dir, prefix = '', sha = ''] = top.stdout.split('\n')
  const at = `at ${sha.slice(0, 7)}`

  const inPlace = OWN_WORKTREE.test(`${dir}/`)
  const holder = join(root, '.worktrees')
  const holderExisted = existsSync(holder)
  const worktree = inPlace ? root : join(holder, `std-scan-${crypto.randomUUID().slice(0, 8)}`)
  const work = inPlace ? dir : join(worktree, prefix)
  try {
    if (!inPlace) {
      await mkdir(holder, { recursive: true })
      const added = await quietGit(['worktree', 'add', '--detach', '--quiet', worktree, sha], root)
      if (added.code !== 0)
        return all({
          state: 'error',
          evidence: `couldn't make a worktree of ${root}: ${added.timedOut ? 'git took over 10 minutes' : added.stderr.trim().split('\n').at(-1)}`,
        })
    }
    const where = `${inPlace ? 'in the run’s worktree' : 'in a fresh worktree'} ${at}`
    if (!(await Bun.file(join(work, 'package.json')).exists()))
      return all({ state: 'error', evidence: `${prefix || 'the repo root'} has no package.json ${at}` })

    // The nearest lockfile up from the asset's folder: a workspace package installs from its monorepo's root.
    let installAt = work
    while (!managerOf(installAt) && installAt !== worktree && installAt !== dirname(installAt)) installAt = dirname(installAt)
    if (!managerOf(installAt)) return all({ state: 'error', evidence: `no lockfile ${at}, so dependencies can't be installed as the repo pins them` })
    if (!inPlace || !existsSync(join(installAt, 'node_modules'))) {
      const setup = await installDeps(installAt, { scripts: false })
      if (setup && !setup.ok)
        return all({ state: 'error', evidence: `\`${setup.command}\` failed ${where}: ${firstErrors(setup.error ?? '', worktree, 3).join('; ')}` })
    }

    const tracked = await trackedIn(work)
    const sources = tracked.filter(isOwnSource)
    const [linted, firstTyped] = await Promise.all([lint(work, worktree, sources, tracked, where), typecheck(work, worktree, sources, tracked, where)])
    let typed = firstTyped
    // A monorepo whose packages are typed from their builds (`exports` → `dist/*.d.ts`) typechecks only after its
    // build. The build is the repo's own script, which this check never runs: that typecheck can't be concluded here.
    // Project references are built (tsc -b) by the typecheck itself, so they need no script.
    if (typed.outcome.state === 'fail' && typed.output) {
      const missing = await missingWorkspaceModules(typed.output, worktree)
      const other = typed.output.split('\n').some(line => /error TS\d+/.test(line) && !/TS2307/.test(line))
      if (missing.length && !other)
        typed = {
          ...typed,
          outcome: {
            state: 'error',
            evidence: `tsc can't find the workspace packages ${listed(missing, 3, ', ')} ${where}: they are typed from their builds, and this check runs none of the repo's scripts; type them from source (\`exports\` → src, or tsconfig project references, which it builds with tsc -b)`,
          },
        }
    }
    const rules = await lintRules(work, worktree, sources, linted, typed.projects, where)
    return { lint: linted.outcome, typecheck: typed.outcome, rules }
  } finally {
    if (!inPlace) {
      await quietGit(['worktree', 'remove', '--force', worktree], root)
      await rm(worktree, { recursive: true, force: true })
      await run(['git', 'worktree', 'prune'], root)
      // leave the repo as it was: no empty .worktrees/ of ours
      if (!holderExisted && (await readdir(holder).catch(() => ['?'])).length === 0) await rmdir(holder).catch(() => {})
    }
  }
}

const runs = new Map<string, Promise<RepoRun>>()

/**
 * Lints, typechecks and reads the lint rules of the asset's committed code once per process: the three items share
 * one worktree and one install. A run's own worktree (a PR being verified) is checked in place.
 */
export async function repoRun({ asset }: Context): Promise<RepoRun | Outcome> {
  if (!asset.path) return { state: 'error', evidence: `this check runs the repo's linter and tsc and needs a local checkout: give asset ${asset.id} a path` }
  const dir = expandHome(asset.path)
  const head = await run(['git', 'rev-parse', 'HEAD'], dir)
  const key = `${dir} ${head.stdout.trim()}`
  let pending = runs.get(key)
  if (!pending) {
    pending = fresh(dir)
    runs.set(key, pending)
  }
  return pending
}

export const isRepoRun = (value: RepoRun | Outcome): value is RepoRun => 'lint' in value && 'rules' in value
