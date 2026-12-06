// build/lint, build/typecheck and build/lint-rules: the repo's linter and tsc, run directly (never its own scripts,
// which may be `true`) on a fresh worktree of the committed code with the locked dependencies installed.

import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { type Context, expandHome, installDeps, managerOf, type Outcome, run } from 'just-standards/sdk'
import { exec, listed } from 'just-standards/sdk/exec'
import { firstErrors } from './errors.ts'
import { lintRules } from './lint-rules.ts'
import { lint } from './linters.ts'
import { isOwnSource, trackedIn } from './sources.ts'
import { typecheck } from './tsc.ts'

const TIMEOUT_MS = 10 * 60_000
const SHOWN = 5
/** The run's own worktree (core/fix.ts names them `std-<asset>-<item>`), or one of ours: checked in place. */
const OWN_WORKTREE = /\/\.worktrees\/std-[^/]+(\/|$)/

export interface RepoRun {
  lint: Outcome
  typecheck: Outcome
  rules: Outcome
}

/** The package manager that runs scripts in a checkout whose lockfile is in `dir`. */
export const runnerOf = (dir: string) => {
  const lock = managerOf(dir)?.lock
  if (lock?.startsWith('bun')) return 'bun'
  if (lock === 'pnpm-lock.yaml') return 'pnpm'
  if (lock === 'yarn.lock') return 'yarn'
  return 'npm'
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
      const added = await run(['git', 'worktree', 'add', '--detach', '--quiet', worktree, sha], root)
      if (!added.ok) return all({ state: 'error', evidence: `couldn't make a worktree of ${root}: ${added.stderr.split('\n').at(-1)}` })
    }
    const where = `${inPlace ? 'in the run’s worktree' : 'in a fresh worktree'} ${at}`
    if (!(await Bun.file(join(work, 'package.json')).exists()))
      return all({ state: 'error', evidence: `${prefix || 'the repo root'} has no package.json ${at}` })
    const scripts = ((await Bun.file(join(work, 'package.json')).json()) as { scripts?: Record<string, string> }).scripts ?? {}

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
    // build, as its CI runs it: build once and typecheck again.
    if (typed.outcome.state === 'fail' && typed.output && scripts.build) {
      const missing = await missingWorkspaceModules(typed.output, worktree)
      if (missing.length) {
        const pm = runnerOf(installAt)
        const built = await exec([pm, 'run', 'build'], { cwd: work, timeoutMs: TIMEOUT_MS, env: { CI: '1', FORCE_COLOR: '0' } })
        if (built.code !== 0 || built.timedOut) {
          const why = built.timedOut
            ? `didn't finish within ${TIMEOUT_MS / 60_000} minutes`
            : `exited ${built.code}: ${listed(firstErrors(`${built.stdout}\n${built.stderr}`, worktree), SHOWN)}`
          typed = {
            ...typed,
            outcome: { state: 'fail', evidence: `the typecheck needs the build of ${listed(missing, 3, ', ')}, and \`${pm} run build\` ${why}, ${where}` },
          }
        } else {
          typed = await typecheck(
            work,
            worktree,
            sources,
            tracked,
            `${where}, after \`${pm} run build\` (${listed(missing, 3, ', ')} are typed from their builds)`,
          )
        }
      }
    }
    const rules = await lintRules(work, worktree, sources, linted, typed.projects, where)
    return { lint: linted.outcome, typecheck: typed.outcome, rules }
  } finally {
    if (!inPlace) {
      await run(['git', 'worktree', 'remove', '--force', worktree], root)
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
