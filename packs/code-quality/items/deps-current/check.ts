import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { listed } from 'just-standards/sdk/exec'
import { npmLatest } from 'just-standards/sdk/npm'
import { pool } from 'just-standards/sdk/site'
import { lockfilesOf, manifestsOf, readLockfile } from '../../lockfiles.ts'

const SHOWN = 6
/** Release lines behind npm latest that still pass: one. */
const ALLOWED = 1
/** Registry lookups that may fail before the comparison proves too little: an error, not a pass. */
export const MAX_FAILED = 3
/** Node's own types follow the Node the app runs on, not npm latest: compared to engines.node or .nvmrc instead. */
const NODE_TYPES = '@types/node'
/** Ranges that aren't the registry's: a workspace, a path, git, a URL, a patch. */
const NOT_REGISTRY = /^(workspace:|file:|link:|portal:|patch:|git|github:|https?:|[\w.-]+\/[\w.-]+(#.*)?$)/

export interface Direct {
  name: string
  range: string
  manifest: string
  /** The Node major its manifest targets, for @types/node. */
  node?: number
}

/** A range that pins nothing: a dist-tag (`latest`, `canary`), or one that allows every version (`*`, `x.x.x`, `>=0`, empty). */
export const unpinned = (range: string) => {
  const trimmed = range.trim()
  if (/^[a-wyz][\w-]*$/i.test(trimmed)) return true
  try {
    return Bun.semver.satisfies('0.0.0', trimmed) && Bun.semver.satisfies('99999.0.0', trimmed)
  } catch {
    return false
  }
}

/** The Node major a manifest targets: engines.node's floor, else the repo's .nvmrc or .node-version. */
export const nodeMajor = (engines: string | undefined, nvmrc: string | undefined) => {
  const found = (engines ?? '').match(/\d+/)?.[0] ?? (nvmrc ?? '').replace(/^\s*(v|node\/)?/i, '').match(/^\d+/)?.[0]
  return found ? Number(found) : undefined
}

/** The release line distance from `installed` to `latest`: majors, or minors while both are 0.x. */
export function behind(installed: string, latest: string) {
  const [im = 0, imin = 0] = installed.split('.').map(Number)
  const [lm = 0, lmin = 0] = latest.split('.').map(Number)
  return im === 0 && lm === 0 ? lmin - imin : lm - im
}

/** The lowest version a range allows, for a dependency no lockfile pins: `^14.2.0` → 14.2.0. */
const floorOf = (range: string) =>
  range
    .match(/\d+(\.\d+){0,2}/)?.[0]
    ?.split('.')
    .concat(['0', '0'])
    .slice(0, 3)
    .join('.')

/** Direct dependencies not more than one major behind npm latest, read from the lockfile; no unpinned ranges. */
export default async function depsCurrent(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const manifests = await manifestsOf(co)
  const own = new Set(manifests.map(m => m.name).filter(Boolean))
  const nvmrc = co.files.includes('.nvmrc') ? await co.read('.nvmrc') : co.files.includes('.node-version') ? await co.read('.node-version') : undefined
  const direct: Direct[] = manifests.flatMap(m =>
    Object.entries({ ...m.dependencies, ...m.devDependencies, ...m.optionalDependencies }).flatMap(([name, range]) => {
      const alias = range.startsWith('npm:') ? range.slice(4).match(/^(@?[^@]+)@?(.*)$/) : undefined
      const real = alias ? { name: alias[1] as string, range: alias[2] ?? '' } : { name, range }
      if (own.has(real.name) || NOT_REGISTRY.test(real.range)) return []
      return [{ ...real, manifest: m.path, node: nodeMajor(m.engines?.node, nvmrc) }]
    }),
  )
  if (direct.length === 0) return { state: 'na', evidence: `${co.where} declares no npm dependencies` }

  const locked = new Map<string, string[]>()
  for (const file of lockfilesOf(co.files)) {
    const read = await readLockfile(co, file, [])
    if (typeof read === 'string') return { state: 'error', evidence: read }
    for (const pkg of read) locked.set(pkg.name, [...(locked.get(pkg.name) ?? []), pkg.version])
  }

  const loose = direct.filter(dep => unpinned(dep.range) && !dep.range.startsWith('catalog'))
  const pinned = direct.filter(dep => !loose.includes(dep))
  const names = [...new Set(pinned.filter(dep => dep.name !== NODE_TYPES).map(dep => dep.name))]
  const latest = new Map<string, string>()
  const failed: string[] = []
  await pool(names, 8, async name => {
    try {
      latest.set(name, await npmLatest(name))
    } catch {
      failed.push(name)
    }
  })
  if (failed.length > MAX_FAILED || (names.length && failed.length === names.length))
    return {
      state: 'error',
      evidence: `the npm registry could not be asked about ${failed.length} of ${names.length} dependencies (${listed(failed, 3, ', ')}); too little was compared`,
    }

  const stale: string[] = []
  let fromRange = 0
  let nodeTypes: string | undefined
  for (const dep of pinned) {
    const isNodeTypes = dep.name === NODE_TYPES
    if (isNodeTypes && dep.node === undefined) {
      nodeTypes = `${NODE_TYPES} not compared (no engines.node or .nvmrc says which Node it types)`
      continue
    }
    const newest = isNodeTypes ? `${dep.node}.0.0` : latest.get(dep.name)
    if (!newest) continue
    const versions = (locked.get(dep.name) ?? []).sort(Bun.semver.order)
    const matching = versions.filter(v => dep.range.startsWith('catalog') || Bun.semver.satisfies(v, dep.range))
    const installed = matching.at(-1) ?? versions.at(-1) ?? floorOf(dep.range)
    if (!installed) continue
    if (!versions.length) fromRange++
    if (isNodeTypes && behind(installed, newest) !== 0) {
      stale.push(`${dep.name} ${installed} types another Node than the ${dep.node} it runs on (${dep.manifest})`)
      continue
    }
    if (behind(installed, newest) > ALLOWED)
      stale.push(`${dep.name} ${installed} → ${newest} (${dep.manifest}${versions.length ? '' : ', from its range: no lockfile pins it'})`)
  }
  const unique = (list: string[]) => [...new Set(list)]
  const problems = [...unique(stale), ...unique(loose.map(dep => `${dep.name} "${dep.range}" pins no version (${dep.manifest})`))]
  const skipped = `${failed.length ? `; ${failed.length} could not be looked up (${listed(failed, 3, ', ')})` : ''}${nodeTypes ? `; ${nodeTypes}` : ''}`
  const total = unique(direct.map(dep => dep.name)).length
  if (problems.length)
    return {
      state: 'fail',
      evidence: `${problems.length} of ${total} direct dependencies are more than ${ALLOWED} major behind npm latest or unpinned: ${listed(problems, SHOWN)}${skipped}`,
    }
  const note = fromRange ? `; ${fromRange} read from their ranges (no lockfile pins them)` : ''
  return { state: 'pass', evidence: `all ${total} direct dependencies are within ${ALLOWED} major of npm latest, as locked${note}${skipped}` }
}
