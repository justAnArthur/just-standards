import { dirname } from 'node:path'
import { type Context, env, type Outcome } from 'just-standards/sdk'
import { above, type Checkout, checkout, isOutcome } from 'just-standards/sdk/checkout'
import { listed } from 'just-standards/sdk/exec'
import { npmLatest, scopedLatest, scopeRegistries, Unreadable } from 'just-standards/sdk/npm'
import { pool } from 'just-standards/sdk/site'
import { lockfilesFor, manifestsOf, NESTED_SKIP, readLockfile } from 'just-standards/sdk/lockfiles'

const SHOWN = 6
/** Release lines behind npm latest that still pass: one. */
const ALLOWED = 1
/** Node's own types follow the Node the app runs on, not npm latest: compared to engines.node or .nvmrc instead. */
const NODE_TYPES = '@types/node'
const VERSION = /^\d+\.\d+\.\d+/
/** Ranges that aren't the registry's: a workspace, a path, git, a URL, a patch. */
/** Of those, the ones that come from outside the repo. */
const ELSEWHERE = /^(git|github:|https?:|[\w.-]+\/[\w.-]+(#.*)?$)/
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

/**
 * The lowest version a range allows, for a dependency no lockfile pins: `^14.2.0` → 14.2.0, `^18 || ^16` → 16.0.0.
 * Undefined for one with no lower bound (`<17`) or no version at all.
 */
export function floorOf(range: string) {
  const floors = range.split('||').map(part =>
    part
      .trim()
      .match(/^(?:>=?|\^|~|=)?\s*v?(\d+(?:\.\d+){0,2})/)?.[1]
      ?.split('.')
      .concat(['0', '0'])
      .slice(0, 3)
      .join('.'),
  )
  return floors.every(floor => floor !== undefined) ? floors.sort(Bun.semver.order)[0] : undefined
}

type Catalog = Record<string, string>
interface Catalogs {
  catalog?: Catalog
  catalogs?: Record<string, Catalog>
}

/** What `catalog:` and `catalog:<name>` stand for: the ranges in pnpm-workspace.yaml, or in the root package.json (Bun). */
async function catalogsOf(co: Checkout) {
  const found = new Map<string, string>()
  const add = ({ catalog = {}, catalogs = {} }: Catalogs) => {
    for (const [from, ranges] of [['default', catalog] as const, ...Object.entries(catalogs)])
      for (const [name, range] of Object.entries(ranges)) if (!found.has(`${from} ${name}`)) found.set(`${from} ${name}`, String(range))
  }
  const names = ['pnpm-workspace.yaml', 'package.json']
  for (const file of [...names.filter(name => co.files.includes(name)), ...(await above(co, names))]) {
    const text = (await co.read(file)) ?? ''
    try {
      const parsed = (file.endsWith('.yaml') ? Bun.YAML.parse(text) : JSON.parse(text)) as (Catalogs & { workspaces?: Catalogs | string[] }) | null
      if (!parsed) continue
      add(parsed)
      if (parsed.workspaces && !Array.isArray(parsed.workspaces)) add(parsed.workspaces)
    } catch {
      // a range it would have named stays unknown, and is said to be
    }
  }
  return (name: string, range: string) => (range.startsWith('catalog:') ? (found.get(`${range.slice(8).trim() || 'default'} ${name}`) ?? range) : range)
}

/** The package.json files that aren't JSON or are too large to read: what they ask for isn't known. */
async function unreadableManifests(co: Checkout) {
  const paths = co.files.filter(file => /(^|\/)package\.json$/.test(file) && !NESTED_SKIP.test(file))
  const broken = await Promise.all(
    paths.map(async path => {
      try {
        JSON.parse((await co.read(path)) ?? '')
        return []
      } catch {
        return [path]
      }
    }),
  )
  return broken.flat()
}

/** The lockfile a manifest installs from: the nearest at or above its folder. */
const lockfileFor = (manifest: string, lockfiles: string[]) =>
  lockfiles
    .filter(file => file.startsWith('../') || dirname(file) === '.' || `${dirname(manifest)}/`.startsWith(`${dirname(file)}/`))
    .sort((a, b) => Number(a.startsWith('../')) - Number(b.startsWith('../')) || dirname(b).length - dirname(a).length)[0]

/**
 * The registry each scope's packages come from, by the repo's `.npmrc` files: its own, and those above an app's folder
 * in a monorepo. The nearest mapping of a scope wins.
 */
export async function registriesOf(co: Checkout) {
  const own = co.files.filter(file => /(^|\/)\.npmrc$/.test(file)).sort((a, b) => a.split('/').length - b.split('/').length)
  const scopes = new Map<string, string>()
  for (const file of [...(await above(co, ['.npmrc'])).reverse(), ...own])
    for (const [scope, url] of scopeRegistries((await co.read(file)) ?? '')) scopes.set(scope, url)
  return scopes
}

/** Direct dependencies not more than one major behind npm latest, read from the lockfile; no unpinned ranges. */
export default async function depsCurrent(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const manifests = await manifestsOf(co)
  const own = new Set(manifests.map(m => m.name).filter(Boolean))
  const nvmrc = co.files.includes('.nvmrc') ? await co.read('.nvmrc') : co.files.includes('.node-version') ? await co.read('.node-version') : undefined
  const broken = await unreadableManifests(co)
  const catalogued = await catalogsOf(co)
  const elsewhere = new Set<string>()
  const direct: Direct[] = manifests.flatMap(m =>
    Object.entries({ ...m.dependencies, ...m.devDependencies, ...m.optionalDependencies }).flatMap(([name, asked]) => {
      const range = catalogued(name, asked)
      const alias = range.startsWith('npm:') ? range.slice(4).match(/^(@?[^@]+)@?(.*)$/) : undefined
      const real = alias ? { name: alias[1] as string, range: alias[2] ?? '' } : { name, range }
      if (ELSEWHERE.test(real.range)) elsewhere.add(real.name)
      if (own.has(real.name) || NOT_REGISTRY.test(real.range)) return []
      return [{ ...real, manifest: m.path, node: nodeMajor(m.engines?.node, nvmrc) }]
    }),
  )
  const others = elsewhere.size ? `; from git or a URL, so not held to npm latest: ${listed([...elsewhere], SHOWN, ', ')}` : ''
  if (direct.length === 0 && !broken.length)
    return { state: 'na', evidence: `${co.where} declares no npm dependencies${elsewhere.size ? ' from the registry' : ''}${others}` }

  const lockfiles = await lockfilesFor(co)
  const locked = new Map<string, Map<string, string[]>>()
  for (const file of lockfiles) {
    const read = await readLockfile(co, file, [])
    if (typeof read === 'string') return { state: 'error', evidence: read }
    const versions = new Map<string, string[]>()
    for (const pkg of read) if (VERSION.test(pkg.version)) versions.set(pkg.name, [...(versions.get(pkg.name) ?? []), pkg.version])
    locked.set(file, versions)
  }

  const loose = direct.filter(dep => unpinned(dep.range) && !dep.range.startsWith('catalog'))
  const pinned = direct.filter(dep => !loose.includes(dep))
  const names = [...new Set(pinned.filter(dep => dep.name !== NODE_TYPES).map(dep => dep.name))]
  const registries = await registriesOf(co)
  const token = env().NODE_AUTH_TOKEN ?? env().GH_TOKEN ?? env().GITHUB_TOKEN
  const latest = new Map<string, string>()
  const failed = new Set<string>()
  // What a registry won't show the run, with why: a setup to complete, not a failed lookup.
  const skipped = new Map<string, string>()
  await pool(names, 8, async name => {
    const registry = name.startsWith('@') ? registries.get(name.split('/')[0]!.toLowerCase()) : undefined
    try {
      latest.set(name, registry ? await scopedLatest(name, registry, token) : await npmLatest(name))
    } catch (error) {
      if (error instanceof Unreadable) skipped.set(name, error.message)
      else failed.add(name)
    }
  })

  // in the order they were asked, not the order the answers came in
  const failures = names.filter(name => failed.has(name))
  const hidden = names.filter(name => skipped.has(name))

  const stale: string[] = []
  const compared = new Set<string>()
  const unread = new Set<string>()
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
    const versions = (locked.get(lockfileFor(dep.manifest, lockfiles) ?? '')?.get(dep.name) ?? []).sort(Bun.semver.order)
    const matching = versions.filter(v => Bun.semver.satisfies(v, dep.range))
    // locked, but at no version the range allows (an override, a lockfile left behind): it may be either
    const possible = matching.length ? matching : [floorOf(dep.range), ...versions].filter(v => v !== undefined)
    const isBehind = (v: string) => (isNodeTypes ? behind(v, newest) !== 0 : behind(v, newest) > ALLOWED)
    const behindOnes = possible.filter(isBehind)
    const installed = behindOnes.at(-1) ?? possible.at(-1)
    // a transitive copy may be locked beside it: when only some are behind, which one it uses isn't known
    if (!installed || (behindOnes.length && behindOnes.length < possible.length)) {
      unread.add(dep.name)
      continue
    }
    compared.add(dep.name)
    if (!versions.length) fromRange++
    if (!behindOnes.length) continue
    if (isNodeTypes) stale.push(`${dep.name} ${installed} types another Node than the ${dep.node} it runs on (${dep.manifest})`)
    else stale.push(`${dep.name} ${installed} → ${newest} (${dep.manifest}${versions.length ? '' : ', from its range: no lockfile pins it'})`)
  }
  const unique = (list: string[]) => [...new Set(list)]
  const problems = [...unique(stale), ...unique(loose.map(dep => `${dep.name} "${dep.range}" pins no version (${dep.manifest})`))]
  const uncompared = [
    ...(skipped.size ? [`${listed(hidden, SHOWN, ', ')} (${[...new Set(skipped.values())].join('; ')})`] : []),
    ...(failed.size ? [`${listed(failures, SHOWN, ', ')} (the npm registry could not be asked)`] : []),
    ...(unread.size ? [`${listed([...unread], SHOWN, ', ')} (which version is installed can't be told from the lockfile and its range)`] : []),
    ...(broken.length ? [`what ${listed(broken, SHOWN, ', ')} asks for (not readable as JSON)`] : []),
  ]
  const notes = `${uncompared.length ? `; not compared: ${uncompared.join('; ')}` : ''}${nodeTypes ? `; ${nodeTypes}` : ''}${others}`
  const total = unique(direct.map(dep => dep.name)).length
  if (problems.length)
    return {
      state: 'fail',
      evidence: `${problems.length} of ${total} direct dependencies are more than ${ALLOWED} major behind npm latest or unpinned: ${listed(problems, SHOWN)}${notes}`,
    }
  // What wasn't compared may be years behind: nothing found in the rest doesn't make it current.
  if (uncompared.length) {
    const reason = failed.size || unread.size || broken.length ? undefined : ('prerequisite' as const)
    const missing = skipped.size + failed.size + unread.size
    return {
      state: 'error',
      ...(reason ? { reason } : {}),
      evidence: `couldn't compare ${missing ? `${missing} of ${total} direct dependencies` : 'every direct dependency'}: ${uncompared.join('; ')}; nothing is behind among the ${compared.size} compared${nodeTypes ? `; ${nodeTypes}` : ''}`,
    }
  }
  if (compared.size === 0) return { state: 'error', reason: 'prerequisite', evidence: `nothing could be compared: ${nodeTypes}` }
  const note = fromRange ? `; ${fromRange} read from their ranges (no lockfile pins them)` : ''
  return {
    state: 'pass',
    evidence: `all ${compared.size} direct dependencies${nodeTypes ? ' compared' : ''} are within ${ALLOWED} major of npm latest, as locked${note}${notes}`,
  }
}
