// build/lint: the repo's linter run directly, ESLint with its flat config or Biome, never the repo's `lint` script
// (which may be `true`). A pass needs the code linted, by a config that turns rules on.

import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import type { Outcome } from 'just-standards/sdk'
import { exec, listed, plain } from 'just-standards/sdk/exec'
import { firstErrors } from './errors.ts'
import { binary, byFolder, level, TS } from './sources.ts'

const TIMEOUT_MS = 10 * 60_000
const SHOWN = 5
/** Fewer rules at error than this is a config that turns (nearly) everything off. */
export const MIN_RULES = 10
/** A linter that skips more than this share of the source is a config that ignores the code. */
export const MAX_SKIPPED = 0.1

const ESLINT_FLAT = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', 'eslint.config.cts']
const ESLINT_LEGACY = ['.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml', '.eslintrc']
const BIOME = ['biome.json', 'biome.jsonc']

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

async function eslint(linter: Linter, work: string, top: string, sources: string[], tracked: string[], where: string): Promise<Linted> {
  const config = relative(top, linter.config)
  const bin = binary('eslint', work, top)
  if (!bin) return { outcome: { state: 'fail', evidence: `${config} configures ESLint, but eslint isn't installed ${where}: add it to devDependencies` } }
  const environment = env(linter)
  const ran = await exec([bin, '--format', 'json', '.'], { cwd: work, timeoutMs: TIMEOUT_MS, env: environment })
  if (ran.timedOut) return { outcome: { state: 'error', evidence: `ESLint didn't finish within ${TIMEOUT_MS / 60_000} minutes, ${where}` } }
  let results: EslintResult[]
  try {
    results = JSON.parse(ran.stdout.slice(ran.stdout.indexOf('['))) as EslintResult[]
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

/** Biome's config, comments allowed; undefined when it doesn't parse. */
export async function biomeConfig(path: string) {
  try {
    return Bun.JSONC.parse(await Bun.file(path).text()) as BiomeConfig
  } catch {
    return undefined
  }
}

export interface BiomeConfig {
  linter?: { enabled?: boolean; rules?: Record<string, unknown> & { recommended?: boolean } }
  overrides?: { includes?: string[]; include?: string[]; linter?: BiomeConfig['linter'] }[]
}

/** Why a Biome config lints nothing: its linter off, or no rule on. */
export function biomeOff(config: BiomeConfig): string | undefined {
  if (config.linter?.enabled === false) return "turns Biome's linter off"
  const rules = config.linter?.rules
  if (rules?.recommended === false) {
    const on = Object.entries(rules)
      .filter(([group]) => group !== 'recommended')
      .some(([, group]) =>
        typeof group === 'object' && group
          ? Object.values(group).some(rule => rule === 'error' || (typeof rule === 'object' && rule && (rule as { level?: string }).level === 'error'))
          : group === 'error',
      )
    if (!on) return 'turns off the recommended rules and turns no rule on'
  }
}

async function biome(linter: Linter, work: string, top: string, sources: string[], where: string): Promise<Linted> {
  const config = relative(top, linter.config)
  const parsed = await biomeConfig(linter.config)
  if (!parsed) return { outcome: { state: 'fail', evidence: `${config} doesn't parse ${where}` } }
  const off = biomeOff(parsed)
  if (off) return { outcome: { state: 'fail', evidence: `${config} ${off} ${where}: Biome lints nothing` } }
  const bin = binary('biome', work, top)
  if (!bin)
    return { outcome: { state: 'fail', evidence: `${config} configures Biome, but biome isn't installed ${where}: add @biomejs/biome to devDependencies` } }
  const ran = await exec([bin, 'lint', '--colors=off', '.'], { cwd: work, timeoutMs: TIMEOUT_MS, env: { CI: '1' } })
  if (ran.timedOut) return { outcome: { state: 'error', evidence: `Biome didn't finish within ${TIMEOUT_MS / 60_000} minutes, ${where}` } }
  const output = plain(`${ran.stdout}\n${ran.stderr}`)
  const checked = Number(output.match(/Checked (\d+) files?/)?.[1] ?? 0)
  if (checked === 0)
    return { outcome: { state: 'fail', evidence: `Biome checked no file with ${config} ${where}: its includes leave out all ${sources.length} source files` } }
  if (checked < sources.length * (1 - MAX_SKIPPED))
    return {
      outcome: {
        state: 'fail',
        evidence: `Biome checked ${checked} files of ${sources.length} source files ${where}: ${config}'s includes leave the code out`,
      },
    }
  if (ran.code !== 0) {
    return { outcome: { state: 'fail', evidence: `Biome exited ${ran.code} ${where}: ${listed(firstErrors(output, work), SHOWN)}` } }
  }
  return { outcome: { state: 'pass', evidence: `Biome (${config}) checked ${checked} files clean ${where}` } }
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
