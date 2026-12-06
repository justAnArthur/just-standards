// build/lint: the repo's linter run directly, ESLint with its flat config or Biome, never the repo's `lint` script
// (which may be `true`). A pass needs the code linted, by a config that turns rules on.

import { existsSync } from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'
import type { Outcome } from 'just-standards/sdk'
import { exec, listed, plain } from 'just-standards/sdk/exec'
import { firstErrors } from './errors.ts'
import { binary, byFolder, level, SOURCE, TS } from './sources.ts'

const TIMEOUT_MS = 10 * 60_000
const SHOWN = 5
/** Fewer rules at error than this is a config that turns (nearly) everything off. */
export const MIN_RULES = 10
/** A linter that skips more than this share of the source is a config that ignores the code. */
export const MAX_SKIPPED = 0.1

const ESLINT_FLAT = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', 'eslint.config.cts']
const ESLINT_LEGACY = ['.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml', '.eslintrc']
const BIOME = ['biome.json', 'biome.jsonc']
/** What legacy ESLint (an .eslintrc) lints of a folder: only .js unless told. */
export const LEGACY_EXTENSIONS = '.js,.jsx,.ts,.tsx,.mjs,.cjs'

export interface Linter {
  kind: 'eslint' | 'biome'
  /** The config file, absolute. */
  config: string
  /** An `.eslintrc*`: ESLint runs with ESLINT_USE_FLAT_CONFIG=false. */
  legacy?: boolean
}

/** The linters configured for `work`: the nearest ESLint config and the nearest Biome config, from `work` up to `top`. */
export function lintersOf(work: string, top: string): Linter[] {
  const found: Linter[] = []
  const nearest = (names: string[]) => {
    for (let at = work; ; at = dirname(at)) {
      const name = names.find(file => existsSync(join(at, file)))
      if (name) return join(at, name)
      if (at === top || at === dirname(at)) return undefined
    }
  }
  const flat = nearest(ESLINT_FLAT)
  const legacy = flat ? undefined : nearest(ESLINT_LEGACY)
  if (flat || legacy) found.push({ kind: 'eslint', config: (flat ?? legacy)!, legacy: !flat })
  const biome = nearest(BIOME)
  if (biome) found.push({ kind: 'biome', config: biome })
  return found
}

export interface Linted {
  outcome: Outcome
  /** ESLint's binary, and the files it linted (relative to `work`), for the rules check. */
  eslint?: { bin: string; linted: string[]; env: Record<string, string> }
}

interface EslintResult {
  filePath: string
  errorCount: number
  messages: { ruleId: string | null; severity: number; message: string; line?: number }[]
}

const env = (linter: Linter): Record<string, string> => ({ CI: '1', FORCE_COLOR: '0', ...(linter.legacy ? { ESLINT_USE_FLAT_CONFIG: 'false' } : {}) })

/** The rules ESLint applies to `file` (`--print-config`); undefined when it can't say. */
export async function eslintRules(bin: string, file: string, work: string, environment: Record<string, string>) {
  const printed = await exec([bin, '--print-config', file], { cwd: work, timeoutMs: 120_000, env: environment })
  if (printed.code !== 0) return undefined
  try {
    return ((JSON.parse(printed.stdout) as { rules?: Record<string, unknown> }).rules ?? {}) as Record<string, unknown>
  } catch {
    return undefined
  }
}

/** Up to `max` linted files spread over folders, TypeScript first: the files whose effective config is read. */
export function sampleFiles(linted: string[], max = 5) {
  const ordered = [...linted.filter(path => TS.test(path)), ...linted.filter(path => !TS.test(path))]
  const seen = new Set<string>()
  const picked: string[] = []
  for (const path of ordered) {
    const folder = path.split('/').slice(0, 2).join('/')
    if (seen.has(folder)) continue
    seen.add(folder)
    picked.push(path)
    if (picked.length === max) break
  }
  return picked
}

/** Apps under `work` that depend on next, by folder relative to `work` ('' for itself). */
export async function nextAppsIn(work: string, tracked: string[]) {
  const apps: string[] = []
  for (const path of tracked.filter(path => /(^|\/)package\.json$/.test(path) && !path.includes('node_modules/'))) {
    try {
      const manifest = (await Bun.file(join(work, path)).json()) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
      if (manifest.dependencies?.next || manifest.devDependencies?.next) apps.push(dirname(path) === '.' ? '' : dirname(path))
    } catch {
      // not a manifest we can read: no app
    }
  }
  return apps
}

/** ESLint's arguments: a JSON report to `report`, every JavaScript and TypeScript extension for a legacy config. */
export const eslintArgs = (linter: Linter, report: string) => [
  '--format',
  'json',
  '--output-file',
  report,
  ...(linter.legacy ? ['--ext', LEGACY_EXTENSIONS] : []),
  '.',
]

async function eslint(linter: Linter, work: string, top: string, sources: string[], tracked: string[], where: string): Promise<Linted> {
  const config = relative(top, linter.config)
  const bin = binary('eslint', work, top)
  if (!bin) return { outcome: { state: 'fail', evidence: `${config} configures ESLint, but eslint isn't installed ${where}: add it to devDependencies` } }
  const environment = env(linter)
  // The report goes to a file: a config or plugin that prints to stdout can't garble it.
  const out = await mkdtemp(join(tmpdir(), 'standards-eslint-'))
  let ran: Awaited<ReturnType<typeof exec>>
  let report: string | undefined
  try {
    const file = join(out, 'report.json')
    ran = await exec([bin, ...eslintArgs(linter, file)], { cwd: work, timeoutMs: TIMEOUT_MS, env: environment })
    report = (await Bun.file(file).exists()) ? await Bun.file(file).text() : undefined
  } finally {
    await rm(out, { recursive: true, force: true })
  }
  if (ran.timedOut) return { outcome: { state: 'error', evidence: `ESLint didn't finish within ${TIMEOUT_MS / 60_000} minutes, ${where}` } }
  let results: EslintResult[]
  try {
    results = JSON.parse(report ?? '') as EslintResult[]
  } catch {
    const why = plain(`${ran.stderr}\n${ran.stdout}`)
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(' ')
    return { outcome: { state: 'fail', evidence: `ESLint couldn't run with ${config} (exit ${ran.code}) ${where}: ${why.slice(0, 300)}` } }
  }
  const real = await realpath(work)
  const rel = (path: string) => (path.startsWith(`${real}/`) ? relative(real, path) : relative(work, path))
  const linted = results.filter(result => !result.messages.some(m => /^File ignored/.test(m.message))).map(result => rel(result.filePath))
  const done = { bin, linted, env: environment }
  const fail = (evidence: string): Linted => ({ outcome: { state: 'fail', evidence }, eslint: done })

  if (linted.length === 0)
    return fail(`ESLint linted no file with ${config} ${where}: its ignores or file patterns leave out all ${sources.length} source files`)
  const seen = new Set(linted)
  const skipped = sources.filter(path => !seen.has(path))
  if (skipped.length > sources.length * MAX_SKIPPED)
    return fail(`ESLint skips ${skipped.length} of ${sources.length} source files (ignored, or not matched by ${config}) ${where}: ${byFolder(skipped)}`)

  const [sample] = sampleFiles(linted, 1) as [string]
  const rules = await eslintRules(bin, sample, work, environment)
  if (!rules) return { outcome: { state: 'error', evidence: `\`eslint --print-config ${sample}\` failed ${where}` }, eslint: done }
  const atError = Object.values(rules).filter(entry => level(entry) === 2).length
  if (atError < MIN_RULES)
    return fail(
      `${config} turns on ${atError} rules at error for ${sample} ${where}: a config with (nearly) every rule off lints nothing; build on a recommended config`,
    )

  for (const app of await nextAppsIn(work, tracked)) {
    const file = linted.find(path => (app ? path.startsWith(`${app}/`) : true))
    if (!file) continue
    const own = app ? await eslintRules(bin, file, work, environment) : rules
    if (own && !Object.entries(own).some(([rule, entry]) => rule.startsWith('@next/next/') && level(entry) > 0))
      return fail(`Next's rules don't run on ${app || 'the app'} (no @next/next/* rule on for ${file}) ${where}: build ${config} on eslint-config-next`)
  }

  const errors = results.flatMap(result =>
    result.messages
      .filter(m => m.severity === 2)
      .map(m => `${rel(result.filePath)}:${m.line ?? 0} ${m.message.split('\n')[0]}${m.ruleId ? ` (${m.ruleId})` : ''}`),
  )
  if (errors.length) return fail(`ESLint found ${errors.length} errors in ${linted.length} files ${where}: ${listed(errors, SHOWN)}`)
  return {
    outcome: {
      state: 'pass',
      evidence: `ESLint (${config}, ${atError} rules at error) linted ${linted.length} of ${sources.length} source files clean ${where}`,
    },
    eslint: done,
  }
}

export interface BiomeConfig {
  root?: boolean
  extends?: string | string[]
  linter?: { enabled?: boolean; rules?: Record<string, unknown> & { recommended?: boolean } }
  overrides?: { includes?: string[]; include?: string[]; linter?: BiomeConfig['linter'] }[]
}

const parseBiome = async (path: string) => {
  try {
    return Bun.JSONC.parse(await Bun.file(path).text()) as BiomeConfig
  } catch {
    return undefined
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** `over` laid over `base`: objects merged key by key, anything else replaced, as Biome merges `extends`. */
export function merged(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(over)) out[key] = isObject(value) && isObject(out[key]) ? merged(out[key], value) : value
  return out
}

/** The root config a nested one's `"extends": "//"` names: the nearest Biome config above it that isn't `root: false`. */
async function rootBiome(from: string, stop: string) {
  for (let at = dirname(dirname(from)); ; at = dirname(at)) {
    for (const name of BIOME) {
      const path = join(at, name)
      if (existsSync(path) && (await parseBiome(path))?.root !== false) return path
    }
    if (at === stop || at === dirname(at)) return undefined
  }
}

/**
 * Biome's config as it applies, comments allowed and `extends` resolved: a path beside it, a package's config, or `//`
 * (the root config of a monorepo, for a nested config); undefined when it doesn't parse. `top` bounds the search for
 * the root.
 */
export async function biomeConfig(path: string, top = dirname(path), seen = new Set<string>()): Promise<BiomeConfig | undefined> {
  const own = await parseBiome(path)
  if (!own || seen.has(path)) return own
  seen.add(path)
  let base: Record<string, unknown> = {}
  for (const entry of [own.extends ?? []].flat()) {
    let target: string | undefined
    if (entry === '//') target = await rootBiome(path, top)
    else if (entry.startsWith('.') || isAbsolute(entry)) target = join(dirname(path), entry)
    else
      try {
        target = Bun.resolveSync(entry, dirname(path))
      } catch {
        // a package that isn't installed adds nothing that can be read
      }
    const parent = target && existsSync(target) ? await biomeConfig(target, top, seen) : undefined
    if (parent) base = merged(base, parent as Record<string, unknown>)
  }
  const { extends: _extends, ...rest } = own
  return merged(base, rest) as BiomeConfig
}

/** Biome's rule groups that lint code (nursery is opt-in and unstable). */
const GROUPS = ['a11y', 'complexity', 'correctness', 'performance', 'security', 'style', 'suspicious']
const atError = (rule: unknown) => rule === 'error' || (isObject(rule) && rule.level === 'error')

/** Why a Biome config lints nothing: its linter off, every group off, or no rule on. */
export function biomeOff(config: BiomeConfig): string | undefined {
  if (config.linter?.enabled === false) return "turns Biome's linter off"
  const rules = config.linter?.rules ?? {}
  const recommended = rules.recommended !== false
  const groupOn = (name: string) => {
    const group = rules[name]
    if (group === 'off') return false
    if (typeof group === 'string') return true
    if (isObject(group)) {
      if (Object.entries(group).some(([rule, entry]) => rule !== 'recommended' && atError(entry))) return true
      return group.recommended === undefined ? recommended : group.recommended !== false
    }
    return recommended
  }
  if (!GROUPS.some(groupOn)) return recommended ? 'turns every rule group off' : 'turns off the recommended rules and turns no rule on'
}

/** The files Biome's verbose report lists as processed (`i Files processed:` then `  - path`), relative to its cwd. */
export function biomeProcessed(output: string) {
  const lines = plain(output).split('\n')
  const start = lines.findIndex(line => /Files processed:/.test(line))
  if (start === -1) return []
  const files: string[] = []
  for (const line of lines.slice(start + 1)) {
    const file = line.match(/^\s+- (.+)$/)?.[1]
    if (file) files.push(file.trim())
    else if (line.trim() && files.length) break
  }
  return files
}

async function biome(linter: Linter, work: string, top: string, sources: string[], where: string): Promise<Linted> {
  const config = relative(top, linter.config)
  const parsed = await biomeConfig(linter.config, top)
  if (!parsed) return { outcome: { state: 'fail', evidence: `${config} doesn't parse ${where}` } }
  const off = biomeOff(parsed)
  if (off) return { outcome: { state: 'fail', evidence: `${config} ${off} ${where}: Biome lints nothing` } }
  const bin = binary('biome', work, top)
  if (!bin)
    return { outcome: { state: 'fail', evidence: `${config} configures Biome, but biome isn't installed ${where}: add @biomejs/biome to devDependencies` } }
  // --verbose lists every file it linted: JSON, CSS and the config itself are counted out, only the source counts.
  const ran = await exec([bin, 'lint', '--colors=off', '--verbose', '.'], { cwd: work, timeoutMs: TIMEOUT_MS })
  if (ran.timedOut) return { outcome: { state: 'error', evidence: `Biome didn't finish within ${TIMEOUT_MS / 60_000} minutes, ${where}` } }
  const output = plain(`${ran.stdout}\n${ran.stderr}`)
  const own = new Set(sources)
  const checked = biomeProcessed(output).filter(path => SOURCE.test(path) && own.has(path)).length
  if (checked === 0)
    return {
      outcome: { state: 'fail', evidence: `Biome checked no source file with ${config} ${where}: its includes leave out all ${sources.length} source files` },
    }
  if (checked < sources.length * (1 - MAX_SKIPPED))
    return {
      outcome: {
        state: 'fail',
        evidence: `Biome checked ${checked} of ${sources.length} source files ${where}: ${config}'s includes leave the code out`,
      },
    }
  if (ran.code !== 0) {
    return { outcome: { state: 'fail', evidence: `Biome exited ${ran.code} ${where}: ${listed(firstErrors(output, work), SHOWN)}` } }
  }
  return { outcome: { state: 'pass', evidence: `Biome (${config}) checked ${checked} of ${sources.length} source files clean ${where}` } }
}

/** Every configured linter must lint the code clean; ESLint's run is returned for the rules check. */
export async function lint(work: string, top: string, sources: string[], tracked: string[], where: string): Promise<Linted> {
  const linters = lintersOf(work, top)
  if (linters.length === 0)
    return {
      outcome: { state: 'fail', evidence: `no ESLint or Biome config in ${relative(top, work) || 'the repo'} or above ${where}: nothing lints the code` },
    }
  if (sources.length === 0) return { outcome: { state: 'na', evidence: `no JavaScript or TypeScript source to lint ${where}` } }
  const runs = await Promise.all(
    linters.map(linter => (linter.kind === 'eslint' ? eslint(linter, work, top, sources, tracked, where) : biome(linter, work, top, sources, where))),
  )
  const eslintRun = runs.find(run => run.eslint)?.eslint
  const failed = runs.filter(run => run.outcome.state === 'fail')
  if (failed.length) return { outcome: { state: 'fail', evidence: failed.map(run => run.outcome.evidence).join('; ') }, eslint: eslintRun }
  const errored = runs.find(run => run.outcome.state === 'error')
  if (errored) return { ...errored, eslint: eslintRun }
  return { outcome: { state: 'pass', evidence: runs.map(run => run.outcome.evidence).join('; ') }, eslint: eslintRun }
}
