import { dirname, join, normalize } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { listed } from 'just-standards/sdk/exec'
import { NESTED_SKIP } from 'just-standards/sdk/lockfiles'
import { isOwnSource } from '../../sources.ts'

const SHOWN = 5
/** A file shorter than this, copied, is boilerplate rather than a helper. */
const MIN_LINES = 15
const CONFIG = /(^|\/)([^/]*\.config\.[cm]?[jt]s|middleware\.[jt]s|proxy\.[jt]s|instrumentation\.[jt]s)$/

/** Relative module specifiers a file imports or re-exports. */
export function relativeImports(text: string) {
  const found: string[] = []
  for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"](\.{1,2}\/[^'"]+)['"]/gm)) found.push(match[1] as string)
  return found
}

/** The workspace package folder a path is in: the deepest package folder that holds it. */
const packageOf = (path: string, packages: string[]) => packages.filter(dir => path.startsWith(`${dir}/`)).sort((a, b) => b.length - a.length)[0]

const normalized = (text: string) =>
  text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('//'))

/** In a monorepo, no package reaches into another by relative path, and no helper is copied whole between packages. */
export default async function sharedCode(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const packages = co.files
    .filter(path => /\/package\.json$/.test(path) && !NESTED_SKIP.test(path))
    .map(path => dirname(path))
    .filter(dir => !/(^|\/)(node_modules|dist|build)(\/|$)/.test(dir))
  if (packages.length < 2) return { state: 'na', evidence: `${co.where} is not a monorepo (${packages.length} workspace packages)` }

  const sources = co.files.filter(path => isOwnSource(path) && packageOf(path, packages))
  const reaching: string[] = []
  const byContent = new Map<string, string[]>()
  for (const path of sources) {
    const text = (await co.read(path)) ?? ''
    const own = packageOf(path, packages) as string
    for (const spec of relativeImports(text)) {
      const target = normalize(join(dirname(path), spec))
      if (target.startsWith(`${own}/`)) continue
      const other = packageOf(target, packages)
      reaching.push(`${path} imports ${spec}${other ? ` (inside ${other})` : ` (outside ${own})`}`)
    }
    const lines = normalized(text)
    if (lines.length >= MIN_LINES && !CONFIG.test(path)) {
      const key = lines.join('\n')
      byContent.set(key, [...(byContent.get(key) ?? []), path])
    }
  }
  // a tsconfig `paths` alias that points into another package is the same import behind a name
  for (const dir of packages) {
    const config = co.files.includes(`${dir}/tsconfig.json`) ? await co.read(`${dir}/tsconfig.json`) : undefined
    let paths: Record<string, string[]> = {}
    try {
      const options = (Bun.JSONC.parse(config ?? '{}') as { compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }).compilerOptions
      paths = Object.fromEntries(Object.entries(options?.paths ?? {}).map(([alias, targets]) => [alias, targets.map(t => join(options?.baseUrl ?? '.', t))]))
    } catch {
      // a tsconfig that doesn't parse declares no alias
    }
    for (const [alias, targets] of Object.entries(paths))
      for (const target of targets) {
        const resolved = normalize(join(dir, target))
        if (!resolved.startsWith(`${dir}/`) && resolved !== dir) reaching.push(`${dir}/tsconfig.json maps ${alias} to ${target} (outside ${dir})`)
      }
  }
  const copied = [...byContent.values()].filter(paths => new Set(paths.map(path => packageOf(path, packages))).size > 1).map(paths => `${paths.join(' = ')}`)

  const problems = [...reaching.map(line => `cross-package import: ${line}`), ...copied.map(line => `copied helper: ${line}`)]
  if (problems.length)
    return {
      state: 'fail',
      evidence: `${reaching.length} imports reaching across packages by path and ${copied.length} helpers copied between packages in ${packages.length} workspace packages: ${listed(problems, SHOWN)}`,
    }
  return {
    state: 'pass',
    evidence: `${packages.length} workspace packages import each other by name only, and share no copied helper (${sources.length} source files)`,
  }
}
