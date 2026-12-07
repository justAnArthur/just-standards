// build/typecheck: tsc run directly on the repo's tsconfigs, never the repo's `typecheck` script (which may be `true`).
// A pass needs the tsconfigs to check the code: one that checks no file, leaves most of it out, or turns checking
// off (noCheck), fails.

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
/** A tool's config (vite.config.ts, vitest.config.mts, playwright.config.ts): run by the tool, outside the app's tsconfig by design. */
export const CONFIG_FILE = /(^|\/)[^/]+\.config(\.[\w-]+)?\.[cm]?tsx?$/

/** Where a tsconfig claims files: a folder (`''` the repo) and everything under it, or one exact file. */
export interface Scope {
  path: string
  file?: boolean
}

export interface Project {
  /** The tsconfig, relative to `work`. */
  config: string
  /** The repo's own files it checks, relative to `work`. */
  files: string[]
  /** Its effective compiler options (`tsc --showConfig`), for noCheck and noImplicitAny. */
  options: Record<string, unknown>
  /** Where its `include` (or `files`) points, relative to `work`: the TypeScript there is expected to be checked. */
  scope: Scope[]
  /** The projects it references, relative to `work`: built with `tsc -b` before it is checked. */
  references: string[]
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

/** The nearest tracked tsconfig.json from `path`'s folder up: the one a folder of its own (e2e/, scripts/) is checked by. */
export function nearestTsconfig(path: string, tracked: Set<string>) {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const config = dir === '.' ? 'tsconfig.json' : `${dir}/tsconfig.json`
    if (tracked.has(config) && !GENERATED.test(config)) return config
    if (dir === '.' || dir === dirname(dir)) return undefined
  }
}

const GLOB = /[*?{[]/

/**
 * Where `include` patterns (relative to `base`, the tsconfig's folder) point: a glob's literal folder (`src/**` → src),
 * a folder, or a named file's folder; a file in the tsconfig's own folder (`vite.config.ts`) claims only itself.
 */
export function scopeOf(patterns: string[], base: string): Scope[] {
  return patterns.map(pattern => {
    const parts = pattern.replace(/^\.\//, '').split('/')
    const literal = parts.findIndex(part => GLOB.test(part))
    const fixed = literal === -1 ? parts : parts.slice(0, literal)
    const isFile = literal === -1 && /\.\w+$/.test(parts.at(-1) ?? '')
    const at = (...rest: string[]) => {
      const path = join(base, ...rest)
      return path === '.' ? '' : path
    }
    if (isFile) return fixed.length === 1 ? { path: at(...fixed), file: true } : { path: at(...fixed.slice(0, -1)) }
    return { path: at(...fixed.filter(Boolean)) }
  })
}

export const inScope = (path: string, scope: Scope[]) => scope.some(s => (s.file ? path === s.path : s.path === '' || path.startsWith(`${s.path}/`)))

const tsconfigText = async (path: string) => {
  try {
    return Bun.JSONC.parse(await Bun.file(path).text()) as { references?: { path: string }[]; files?: string[]; include?: unknown[] }
  } catch {
    return undefined
  }
}

/** What tsc makes of a tsconfig, `extends` resolved (`tsc --showConfig`); undefined when it can't say. */
export async function shownConfig(tsc: string, config: string, work: string) {
  const shown = await exec([tsc, '--showConfig', '-p', config], { cwd: work, timeoutMs: 120_000 })
  if (shown.code !== 0) return undefined
  try {
    return JSON.parse(shown.stdout) as { compilerOptions?: Record<string, unknown>; include?: string[] }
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

const referencePath = (config: string, reference: string) => {
  const target = join(dirname(config), reference)
  return target.endsWith('.json') ? target : join(target, 'tsconfig.json')
}

/** Resolves solution-style tsconfigs (`files: []` with `references`) to the projects that check files. */
function projectsOf(tsc: string, work: string) {
  const projects: Project[] = []
  const empty: string[] = []
  const seen = new Set<string>()
  const visit = async (config: string) => {
    if (seen.has(config)) return
    seen.add(config)
    const raw = await tsconfigText(join(work, config))
    const references = (raw?.references ?? []).map(reference => referencePath(config, reference.path))
    const files = await listFiles(tsc, config, work)
    if (typeof files !== 'string' && files.length > 0) {
      const shown = await shownConfig(tsc, config, work)
      const base = dirname(config)
      const scope = shown?.include?.length ? scopeOf(shown.include, base) : raw?.files?.length ? scopeOf(raw.files, base) : [{ path: base === '.' ? '' : base }]
      projects.push({ config, files, options: shown?.compilerOptions ?? {}, scope, references })
      return
    }
    if (references.length === 0) {
      empty.push(`${config} checks no file (${typeof files === 'string' ? files : 'its files and include match nothing of the repo'})`)
      return
    }
    for (const reference of references) await visit(reference)
  }
  return { projects, empty, seen, visit }
}

/** tsc --noEmit on every project, against the TypeScript the repo tracks under `work`. */
export async function typecheck(work: string, top: string, sources: string[], tracked: string[], where: string): Promise<Typechecked> {
  const configs = tsconfigsOf(tracked)
  const fail = (evidence: string, projects: Project[] = []): Typechecked => ({ outcome: { state: 'fail', evidence }, projects })
  if (configs.length === 0) return fail(`no tsconfig.json in ${relative(top, work) || 'the repo'} ${where}: tsc has nothing to check`)
  const tsc = binary('tsc', work, top)
  if (!tsc) return fail(`typescript isn't installed ${where}: add it to devDependencies`)

  const own = sources.filter(path => TS.test(path) && !CONFIG_FILE.test(path))
  const { projects, empty, seen, visit } = projectsOf(tsc, work)
  for (const config of configs) await visit(config)
  // A folder with a tsconfig of its own (e2e/, scripts/) is checked by it, not by the root's.
  const trackedSet = new Set(tracked)
  for (const config of new Set(own.map(path => nearestTsconfig(path, trackedSet)))) if (config && !seen.has(config)) await visit(config)
  if (empty.length && projects.length === 0) return fail(`${listed(empty, 3)} ${where}`)

  const off = projects.filter(project => project.options.noCheck === true)
  if (off.length)
    return fail(
      `${listed(
        off.map(p => p.config),
        3,
        ', ',
      )} set${off.length > 1 ? '' : 's'} noCheck: tsc reports no type error at all ${where}`,
      projects,
    )

  const checked = new Set(projects.flatMap(project => project.files))
  // The TypeScript some tsconfig claims (its include's folders): a script or a test outside every include isn't counted.
  const expected = own.filter(path => checked.has(path) || projects.some(project => inScope(path, project.scope)))
  const unchecked = expected.filter(path => !checked.has(path))
  if (unchecked.length > expected.length * MAX_UNCHECKED)
    return fail(`the tsconfigs leave ${unchecked.length} of ${expected.length} TypeScript files unchecked ${where}: ${byFolder(unchecked)}`, projects)

  const runs: { project: Project; ran: Ran; step: string }[] = []
  const real = await realpath(work)
  for (const project of projects) {
    // A project that imports a referenced one reads its declarations (TS6305 without them): tsc -b builds them first.
    const steps = [
      ...(project.references.length ? [{ cmd: [tsc, '-b', '--pretty', 'false', ...project.references], step: `tsc -b ${project.references.join(' ')}` }] : []),
      { cmd: [tsc, '--noEmit', '--pretty', 'false', '-p', project.config], step: `tsc --noEmit -p ${project.config}` },
    ]
    for (const { cmd, step } of steps) {
      const ran = await exec(cmd, { cwd: work, timeoutMs: TIMEOUT_MS })
      if (ran.timedOut) return { outcome: { state: 'error', evidence: `${step} didn't finish within ${TIMEOUT_MS / 60_000} minutes, ${where}` }, projects }
      runs.push({ project, ran, step })
      if (ran.code !== 0) break
    }
  }
  const output = runs.map(({ ran }) => `${ran.stdout}\n${ran.stderr}`).join('\n')
  const failed = runs.filter(({ ran }) => ran.code !== 0)
  const label = projects.map(project => project.config).join(', ')
  if (failed.length) {
    const errors = failed.flatMap(({ ran }) => firstErrors(`${ran.stdout}\n${ran.stderr}`, real))
    const what = failed.map(f => (f.step.startsWith('tsc -b') ? `the references of ${f.project.config} (\`${f.step}\`)` : f.project.config))
    return {
      outcome: { state: 'fail', evidence: `\`tsc --noEmit\` fails on ${what.join(', ')} ${where}: ${listed(errors, SHOWN)}` },
      projects,
      output,
    }
  }
  const note = empty.length ? `; ${listed(empty, 2)}` : ''
  return {
    outcome: {
      state: 'pass',
      evidence: `\`tsc --noEmit\` passed on ${label} (${checked.size} files, ${expected.length - unchecked.length} of ${expected.length} tracked TypeScript files) ${where}${note}`,
    },
    projects,
    output,
  }
}
