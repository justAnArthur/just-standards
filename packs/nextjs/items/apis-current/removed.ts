import { atLeast, type Checkout, codeLines, configFiles, type NextApp, scriptsOf, source } from 'just-standards/sdk/next'
import { DYNAMIC_IO_REMOVED, IN_16_BETA } from './arrived.ts'
import { takes } from './bindings.ts'

/** Where a rule looks: the Next config, any source file, files under app/, or package.json scripts. */
type Where = 'config' | 'source' | 'app' | 'scripts'

interface Rule {
  /** the Next version that removed it, or the first prerelease of each channel without it (arrived.ts) */
  since: string | string[]
  where: Where
  pattern: RegExp
  what: string
  /** only in files importing this name from next/cache */
  imports?: string
}

/** What the version 15 and 16 upgrade guides list as removed, or as an error now. */
export const RULES: Rule[] = [
  { since: '15.0.0', where: 'source', pattern: /from\s+['"]@next\/font\b/, what: '@next/font is removed: import from next/font' },
  { since: '15.0.0', where: 'app', pattern: /^\s*export\s+const\s+runtime\s*=\s*['"]experimental-edge['"]/, what: "runtime 'experimental-edge' is an error" },
  { since: IN_16_BETA, where: 'scripts', pattern: /\bnext\s+lint\b/, what: '`next lint` is removed' },
  { since: IN_16_BETA, where: 'config', pattern: /(^|[{,\s])['"]?eslint['"]?\s*:/, what: 'the eslint option is removed' },
  { since: IN_16_BETA, where: 'config', pattern: /\b(serverRuntimeConfig|publicRuntimeConfig)\b/, what: 'runtime config is removed' },
  { since: IN_16_BETA, where: 'source', pattern: /from\s+['"]next\/config['"]/, what: 'next/config (getConfig) is removed' },
  { since: IN_16_BETA, where: 'config', pattern: /(^|[{,\s])['"]?amp['"]?\s*:/, what: 'AMP is removed' },
  { since: IN_16_BETA, where: 'source', pattern: /from\s+['"]next\/amp['"]|export\s+const\s+config\s*=\s*\{[^}]*\bamp\s*:/, what: 'AMP is removed' },
  {
    since: DYNAMIC_IO_REMOVED,
    where: 'config',
    pattern: /(^|[{,\s])['"]?(ppr|dynamicIO|useCache)['"]?\s*:/,
    what: 'experimental ppr, dynamicIO and useCache are removed (cacheComponents replaces them)',
  },
  { since: '16.0.0', where: 'app', pattern: /^\s*export\s+const\s+experimental_ppr\b/, what: 'experimental_ppr is removed' },
  { since: IN_16_BETA, where: 'source', pattern: /\bunstable_rootParams\b/, what: 'unstable_rootParams is removed (next/root-params)' },
  {
    since: IN_16_BETA,
    where: 'config',
    pattern: /(^|[{,\s])['"]?(appIsrStatus|buildActivity|buildActivityPosition)['"]?\s*:/,
    what: 'these devIndicators options are removed',
  },
  { since: '16.3.0', where: 'config', pattern: /(^|[{,\s])['"]?viewTransition['"]?\s*:/, what: 'experimental.viewTransition is removed' },
  { since: '16.4.0', where: 'config', pattern: /(^|[{,\s])['"]?appNewScrollHandler['"]?\s*:/, what: 'experimental.appNewScrollHandler is removed' },
  {
    since: IN_16_BETA,
    where: 'source',
    pattern: /\brevalidateTag\s*\(\s*(?:[^,()]|\([^()]*\))+\)/,
    imports: 'revalidateTag',
    what: 'revalidateTag needs a cacheLife profile as its second argument',
  },
]

const SLOT = /^(.*\/@[^/]+)\//
const DEFAULT = /\/default\.(tsx|jsx|ts|js)$/

/** Parallel route slots (`app/@modal/`) without a `default.*`: the build fails since 16. */
function slotsWithoutDefault(appFiles: string[]) {
  const slots = new Set(appFiles.flatMap(path => path.match(SLOT)?.[1] ?? []))
  return [...slots].filter(slot => !appFiles.some(path => path.startsWith(`${slot}/`) && DEFAULT.test(path.slice(slot.length))))
}

/** What the app uses that its Next version removed: `path:line (what to do instead)`. */
export async function removedHits(app: NextApp, co: Checkout, version: string | undefined) {
  const rules = RULES.filter(rule => atLeast(version, rule.since))
  const hits: string[] = []
  const scan = (path: string, text: string, where: Where[]) => {
    for (const rule of rules.filter(rule => where.includes(rule.where))) {
      if (rule.imports && !takes(text, 'next/cache', rule.imports)) continue
      for (const line of codeLines(text, rule.pattern)) hits.push(`${path}:${line} (removed: ${rule.what})`)
    }
  }
  const config = await configFiles(app, co)
  for (const file of config) scan(file.path, file.text, ['config'])
  for (const path of source(app.files, /\.(tsx|jsx|ts|js|mjs)$/)) {
    if (config.some(file => file.path === path)) continue
    scan(path, (await co.read(path)) ?? '', app.appFiles.includes(path) ? ['source', 'app'] : ['source'])
  }
  const scripts = await scriptsOf(app, co)
  for (const [name, script] of Object.entries(scripts)) {
    for (const rule of rules.filter(rule => rule.where === 'scripts' && rule.pattern.test(script))) hits.push(`script "${name}" (removed: ${rule.what})`)
  }
  if (atLeast(version, '16.0.0')) {
    for (const slot of slotsWithoutDefault(app.appFiles)) hits.push(`${slot}/ has no default.js (parallel route slots need one)`)
    // next build runs Turbopack, which fails on a webpack config unless the build opts out or configures Turbopack
    const text = config.map(file => file.text).join('\n')
    const webpack = codeLines(text, /^\s*(webpack\s*[:(]|webpack\s*,|async\s+webpack\s*\()/).length > 0
    const turbopack = codeLines(text, /^\s*turbopack\s*:/).length > 0
    const build = Object.values(scripts).find(script => /\bnext\s+build\b/.test(script))
    if (webpack && !turbopack && build && !/--(webpack|turbopack|turbo)\b/.test(build)) {
      hits.push('next.config has a webpack config, and `next build` now runs Turbopack, which fails on it')
    }
  }
  return hits
}
