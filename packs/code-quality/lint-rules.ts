// build/lint-rules: no `any` and no empty `catch`, enforced by the repo's own linter config (its effective config, as
// ESLint prints it for real files) and by tsc (noImplicitAny), and not switched off file by file.

import { join, relative } from 'node:path'
import type { Outcome } from 'just-standards/sdk'
import { exec, listed } from 'just-standards/sdk/exec'
import { biomeConfig, eslintRules, type Linted, lintersOf, sampleFiles } from './linters.ts'
import { binary, level, TS } from './sources.ts'
import type { Project } from './tsc.ts'

const SHOWN = 5
export const NO_ANY = '@typescript-eslint/no-explicit-any'
export const NO_EMPTY = 'no-empty'
const RULES = [NO_ANY, NO_EMPTY, 'no-explicit-any', 'noExplicitAny', 'noEmptyBlockStatements']

/** Why ESLint's effective rules for one file allow `any` or an empty catch; [] when they don't. */
export function eslintGaps(rules: Record<string, unknown>, typescript: boolean) {
  const gaps: string[] = []
  if (typescript && level(rules[NO_ANY]) !== 2) gaps.push(`${NO_ANY} is ${['off', 'warn'][level(rules[NO_ANY])]}`)
  const empty = rules[NO_EMPTY]
  if (level(empty) !== 2) gaps.push(`${NO_EMPTY} is ${['off', 'warn'][level(empty)]}`)
  else if (Array.isArray(empty) && (empty[1] as { allowEmptyCatch?: boolean } | undefined)?.allowEmptyCatch) gaps.push(`${NO_EMPTY} allows an empty catch`)
  return gaps
}

const atError = (rule: unknown) => rule === 'error' || (typeof rule === 'object' && rule !== null && (rule as { level?: string }).level === 'error')

/** Why a Biome config allows `any` or an empty block: the two rules must be set to error, and no override turns them down. */
export function biomeGaps(config: Awaited<ReturnType<typeof biomeConfig>>) {
  const suspicious = (rules?: Record<string, unknown>) => (rules?.suspicious ?? {}) as Record<string, unknown>
  const gaps: string[] = []
  const top = suspicious(config?.linter?.rules)
  if (!atError(top.noExplicitAny)) gaps.push('suspicious.noExplicitAny is not set to error')
  if (!atError(top.noEmptyBlockStatements)) gaps.push('suspicious.noEmptyBlockStatements is not set to error')
  for (const override of config?.overrides ?? []) {
    const rules = suspicious(override.linter?.rules)
    for (const rule of ['noExplicitAny', 'noEmptyBlockStatements'])
      if (rules[rule] !== undefined && !atError(rules[rule]))
        gaps.push(`an override for ${(override.includes ?? override.include ?? ['some files']).join(', ')} turns ${rule} down`)
  }
  return gaps
}

/** Comments that switch the rules off: file-wide disables (blanket or naming them), and line disables without a reason. */
export function disables(text: string) {
  const found: string[] = []
  for (const [i, line] of text.split('\n').entries()) {
    const at = `:${i + 1}`
    const block = line.match(/\/\*\s*eslint-disable(?![-\w])([^*]*)\*\//)
    if (block) {
      const rules = (block[1] ?? '').split('--')[0]!.trim()
      if (!rules) found.push(`${at} disables every ESLint rule for the file`)
      else if (RULES.some(rule => rules.includes(rule))) found.push(`${at} disables ${rules} for the file`)
    }
    const inline = line.match(/eslint-disable(?:-next)?-line\s+([^\n*]*)/)
    if (inline && RULES.some(rule => (inline[1] ?? '').includes(rule)) && !(inline[1] ?? '').includes('--'))
      found.push(`${at} disables ${inline[1]!.trim()} without a reason`)
    if (/biome-ignore-all\b/.test(line) && RULES.some(rule => line.includes(rule)))
      found.push(`${at} turns ${line.match(/lint\/\w+\/\w+/)?.[0] ?? 'a rule'} off for the file`)
    if (/^\s*\/\/\s*@ts-nocheck\b/.test(line)) found.push(`${at} turns type checking off (@ts-nocheck)`)
  }
  return found
}

/** tsc's effective options say `any` may be implicit: neither strict nor noImplicitAny, or noImplicitAny false. */
async function implicitAny(tsc: string, project: Project, work: string) {
  const shown = await exec([tsc, '--showConfig', '-p', project.config], { cwd: work, timeoutMs: 120_000 })
  if (shown.code !== 0) return undefined
  try {
    const options = ((JSON.parse(shown.stdout) as { compilerOptions?: Record<string, unknown> }).compilerOptions ?? {}) as Record<string, unknown>
    if (options.noImplicitAny === false) return `${project.config} sets noImplicitAny: false`
    if (options.strict !== true && options.noImplicitAny !== true) return `${project.config} has neither strict nor noImplicitAny`
  } catch {
    return undefined
  }
}

export async function lintRules(work: string, top: string, sources: string[], linted: Linted, projects: Project[], where: string): Promise<Outcome> {
  const linters = lintersOf(work, top)
  if (linters.length === 0) return { state: 'fail', evidence: `no ESLint or Biome config ${where}: nothing forbids \`any\` or an empty catch` }
  if (sources.length === 0) return { state: 'na', evidence: `no JavaScript or TypeScript source ${where}` }
  const typescript = sources.some(path => TS.test(path))
  const gaps: string[] = []

  for (const linter of linters) {
    const config = relative(top, linter.config)
    if (linter.kind === 'biome') {
      gaps.push(...biomeGaps(await biomeConfig(linter.config)).map(gap => `${config}: ${gap}`))
      continue
    }
    const run = linted.eslint
    if (!run || run.linted.length === 0) {
      gaps.push(`ESLint lints no file with ${config}, so its rules hold nowhere`)
      continue
    }
    for (const file of sampleFiles(run.linted)) {
      const rules = await eslintRules(run.bin, file, work, run.env)
      if (!rules) return { state: 'error', evidence: `\`eslint --print-config ${file}\` failed ${where}` }
      const found = eslintGaps(rules, TS.test(file) || typescript)
      if (found.length) gaps.push(`${file}: ${found.join(', ')} (${config})`)
    }
  }

  if (typescript && projects.length) {
    const tsc = binary('tsc', work, top)
    if (tsc)
      for (const project of projects) {
        const gap = await implicitAny(tsc, project, work)
        if (gap) gaps.push(gap)
      }
  }

  const comments: string[] = []
  for (const path of sources) {
    const text = await Bun.file(join(work, path)).text()
    if (!/eslint-disable|biome-ignore|@ts-nocheck/.test(text)) continue
    comments.push(...disables(text).map(found => `${path}${found}`))
  }
  gaps.push(...comments)

  if (gaps.length) return { state: 'fail', evidence: `\`any\` or an empty catch is allowed ${where}: ${listed(gaps, SHOWN)}` }
  const by = linters.map(linter => relative(top, linter.config)).join(' and ')
  return {
    state: 'pass',
    evidence: `${by} forbid${linters.length > 1 ? '' : 's'} ${typescript ? 'explicit `any` and ' : ''}an empty catch at error${typescript ? ', tsc forbids implicit `any`' : ''}, and no file switches them off ${where}`,
  }
}
