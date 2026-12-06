// build/typecheck: tsc run directly on the repo's tsconfigs, never the repo's `typecheck` script (which may be `true`).
// A pass needs the tsconfigs to check the code: one that checks no file, or leaves most of it out, fails.

import { realpath } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import type { Outcome } from 'just-standards/sdk'
import { exec, listed, type Ran } from 'just-standards/sdk/exec'
import { firstErrors } from './errors.ts'
import { binary, byFolder, GENERATED, TS } from './sources.ts'

const TIMEOUT_MS = 10 * 60_000
const SHOWN = 5
/** A typecheck that leaves out more than this share of the TypeScript is a tsconfig that narrows it away. */
export const MAX_UNCHECKED = 0.1

export interface Project {
  /** The tsconfig, relative to `work`. */
  config: string
  /** The repo's own files it checks, relative to `work`. */
  files: string[]
}

export interface Typechecked {
  outcome: Outcome
  /** The projects tsc ran on, for the rules check (noImplicitAny). */
  projects: Project[]
  /** The run's output, to tell a monorepo typed from its builds. */
  output?: string
}

/**
 * The tsconfigs to check: the one in `work`, and each workspace package's (a tracked tsconfig.json beside a
 * package.json), outside generated folders.
 */
export function tsconfigsOf(tracked: string[]) {
  const set = new Set(tracked)
  return tracked.filter(path => {
    if (!/(^|\/)tsconfig\.json$/.test(path) || GENERATED.test(path)) return false
    const dir = dirname(path)
    return dir === '.' || set.has(join(dir, 'package.json'))
  })
}

const tsconfigText = async (path: string) => {
  try {
    return Bun.JSONC.parse(await Bun.file(path).text()) as { references?: { path: string }[]; files?: unknown[]; include?: unknown[] }
  } catch {
    return undefined
  }
}

/** The files `config` checks (`tsc --listFilesOnly`), the repo's own only; a string says why it checks none. */
async function listFiles(tsc: string, config: string, work: string): Promise<string[] | string> {
  const ran = await exec([tsc, '--listFilesOnly', '-p', config], { cwd: work, timeoutMs: 120_000 })
  const real = await realpath(work)
  if (ran.code !== 0) {
    const [first] = firstErrors(`${ran.stdout}\n${ran.stderr}`, real, 1)
    return first ?? `tsc --listFilesOnly exited ${ran.code}`
  }
  return ran.stdout
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.includes('/node_modules/'))
    .map(line => (line.startsWith(`${real}/`) ? relative(real, line) : relative(work, line)))
    .filter(path => !path.startsWith('..'))
}

/** Resolves solution-style tsconfigs (`files: []` with `references`) to the projects that check files. */
async function projectsOf(tsc: string, configs: string[], work: string) {
  const projects: Project[] = []
  const empty: string[] = []
  const seen = new Set<string>()
  const visit = async (config: string) => {
    if (seen.has(config)) return
    seen.add(config)
    const files = await listFiles(tsc, config, work)
    if (typeof files !== 'string' && files.length > 0) {
      projects.push({ config, files })
      return
    }
    const references = (await tsconfigText(join(work, config)))?.references ?? []
    if (references.length === 0) {
      empty.push(`${config} checks no file (${typeof files === 'string' ? files : 'its files and include match nothing of the repo'})`)
      return
    }
    for (const reference of references) {
      const target = join(dirname(config), reference.path)
      await visit(target.endsWith('.json') ? target : join(target, 'tsconfig.json'))
    }
  }
  for (const config of configs) await visit(config)
  return { projects, empty }
}

/** tsc --noEmit on every project, against the TypeScript the repo tracks under `work`. */
export async function typecheck(work: string, top: string, sources: string[], tracked: string[], where: string): Promise<Typechecked> {
  const configs = tsconfigsOf(tracked)
  const fail = (evidence: string, projects: Project[] = []): Typechecked => ({ outcome: { state: 'fail', evidence }, projects })
  if (configs.length === 0) return fail(`no tsconfig.json in ${relative(top, work) || 'the repo'} ${where}: tsc has nothing to check`)
  const tsc = binary('tsc', work, top)
  if (!tsc) return fail(`typescript isn't installed ${where}: add it to devDependencies`)

  const { projects, empty } = await projectsOf(tsc, configs, work)
  if (empty.length && projects.length === 0) return fail(`${listed(empty, 3)} ${where}`)
  const checked = new Set(projects.flatMap(project => project.files))
  const own = sources.filter(path => TS.test(path))
  const unchecked = own.filter(path => !checked.has(path))
  if (unchecked.length > own.length * MAX_UNCHECKED)
    return fail(`the tsconfigs leave ${unchecked.length} of ${own.length} TypeScript files unchecked ${where}: ${byFolder(unchecked)}`, projects)

  const runs: { project: Project; ran: Ran }[] = []
  for (const project of projects) {
    const ran = await exec([tsc, '--noEmit', '--pretty', 'false', '-p', project.config], { cwd: work, timeoutMs: TIMEOUT_MS, env: { CI: '1' } })
    runs.push({ project, ran })
    if (ran.timedOut)
      return { outcome: { state: 'error', evidence: `tsc -p ${project.config} didn't finish within ${TIMEOUT_MS / 60_000} minutes, ${where}` }, projects }
  }
  const output = runs.map(({ ran }) => `${ran.stdout}\n${ran.stderr}`).join('\n')
  const failed = runs.filter(({ ran }) => ran.code !== 0)
  const label = projects.map(project => project.config).join(', ')
  if (failed.length) {
    const real = await realpath(work)
    const errors = failed.flatMap(({ ran }) => firstErrors(`${ran.stdout}\n${ran.stderr}`, real))
    return {
      outcome: { state: 'fail', evidence: `\`tsc --noEmit\` fails on ${failed.map(f => f.project.config).join(', ')} ${where}: ${listed(errors, SHOWN)}` },
      projects,
      output,
    }
  }
  const note = empty.length ? `; ${listed(empty, 2)}` : ''
  return {
    outcome: {
      state: 'pass',
      evidence: `\`tsc --noEmit\` passed on ${label} (${checked.size} files, ${own.length - unchecked.length} of ${own.length} tracked TypeScript files) ${where}${note}`,
    },
    projects,
    output,
  }
}
