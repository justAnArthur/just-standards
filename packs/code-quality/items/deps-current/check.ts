import { basename, dirname, join, relative } from 'node:path'
import { type Context, env, type Outcome } from 'just-standards/sdk'
import { above, type Checkout, checkout, isOutcome } from 'just-standards/sdk/checkout'
import { listed } from 'just-standards/sdk/exec'
import { npmLatest, scopedLatest, scopeRegistries, Unreadable } from 'just-standards/sdk/npm'
import { pool } from 'just-standards/sdk/site'
import { type DirectVersion, LINKED, LOCKFILES, lockfilesOf, manifestsOf, NESTED_SKIP, readDirect, readLockfile } from 'just-standards/sdk/lockfiles'

const SHOWN = 6
/** Release lines behind npm latest that still pass: one. */
const ALLOWED = 1
/** Node's own types follow the Node the app runs on, not npm latest: compared to engines.node or .nvmrc instead. */
const NODE_TYPES = '@types/node'
const VERSION = /^\d+\.\d+\.\d+/
/** Ranges from outside the repo and npm's registry: git, a URL, JSR. */
const ELSEWHERE = /^(git|ssh:|github:|gitlab:|bitbucket:|https?:|jsr:|[\w.-]+\/[\w.-]+(#.*)?$)/
/** Ranges that stay inside the repo: a workspace, a path. */
const INSIDE = /^(workspace:|file:|link:|portal:)/

/** What a range asks npm's registry for: an alias's own package, a patch's, Yarn's `npm:` taken off. */
export function askedOf(name: string, range: string): { name: string; range: string } {
  const bare = range.startsWith('patch:') ? decodeURIComponent(range.slice(6).split('#')[0] as string) : undefined
  const spec = bare ? bare.replace(/^(@?[^@]+)@(npm:)?/, 'npm:$1@') : range
  if (!spec.startsWith('npm:')) return { name, range }
  const alias = spec.slice(4).match(/^(@?[^@]+)@(.+)$/)
  return alias ? { name: alias[1] as string, range: alias[2] as string } : { name, range: spec.slice(4) }
}

export interface Direct {
  name: string
  range: string
  /** As the manifest writes it: an alias's name, a catalog's or a patch's range. */
  declared: { name: string; range: string }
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

/**
 * What `catalog:` and `catalog:<name>` stand for in a manifest: the ranges of the nearest catalog at or above it, in
 * pnpm-workspace.yaml, .yarnrc.yml or a package.json (Bun). One no catalog names stays as it is.
 */
async function catalogsOf(co: Checkout) {
  const names = ['pnpm-workspace.yaml', '.yarnrc.yml', 'package.json']
  const files = [...co.files.filter(file => names.includes(basename(file)) && !NESTED_SKIP.test(file)), ...(await above(co, names))]
  const found: { file: string; ranges: Map<string, string> }[] = []
  for (const file of files) {
    const ranges = new Map<string, string>()
    const add = ({ catalog, catalogs }: Catalogs) => {
      for (const [from, named] of [['default', catalog ?? {}] as const, ...Object.entries(catalogs ?? {})])
        for (const [name, range] of Object.entries(named)) ranges.set(`${from} ${name}`, String(range))
    }
    const text = (await co.read(file)) ?? ''
    try {
      const parsed = (file.endsWith('.json') ? JSON.parse(text) : Bun.YAML.parse(text)) as (Catalogs & { workspaces?: Catalogs | string[] }) | null
      add(parsed ?? {})
      if (parsed?.workspaces && !Array.isArray(parsed.workspaces)) add(parsed.workspaces)
    } catch {
      // a range it would have named stays unknown, and is said to be
    }
    if (ranges.size) found.push({ file, ranges })
  }
  return (manifest: string, name: string, range: string) => {
    if (!range.startsWith('catalog:')) return range
    const key = `${range.slice(8).trim() || 'default'} ${name}`
    const having = found.filter(({ ranges }) => ranges.has(key)).map(({ file }) => file)
    const nearest = nearestTo(manifest, having)
    return found.find(({ file }) => file === nearest)?.ranges.get(key) ?? range
  }
}

/** A folder whose files are filled in when they are copied: a package.json there with blanks in it asks for nothing here. */
const TEMPLATES = /(^|\/)[^/]*(templat|generator|scaffold|skeleton|boilerplate|blueprint|\{\{)[^/]*\//i

/** The package.json files that aren't a JSON object or are too large to read: what they ask for isn't known. `templates` are those of one, with blanks. */
async function unreadableManifests(co: Checkout) {
  const paths = co.files.filter(file => /(^|\/)package\.json$/.test(file) && !NESTED_SKIP.test(file))
  const broken = await Promise.all(
    paths.map(async path => {
      const text = await co.read(path)
      if (text === undefined) return [path]
      try {
        const parsed = JSON.parse(text) as unknown
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? [] : [path]
      } catch {
        return [path]
      }
    }),
  )
  const blanks = await Promise.all(broken.flat().map(async path => TEMPLATES.test(path) && /\{\{|<%/.test((await co.read(path)) ?? '')))
  return { broken: broken.flat().filter((_, i) => !blanks[i]), templates: broken.flat().filter((_, i) => blanks[i]) }
}

/** Whether a package.json is in one of the repo's workspaces, as its package.json files (npm, Yarn, Bun) and pnpm-workspace.yaml declare them. */
async function workspacesOf(co: Checkout, manifests: { path: string; workspaces?: unknown }[]) {
  const declared = manifests.map(({ path, workspaces }) => ({
    at: dirname(path),
    globs: Array.isArray(workspaces) ? workspaces : (workspaces as { packages?: unknown } | undefined)?.packages,
  }))
  for (const path of co.files.filter(file => basename(file) === 'pnpm-workspace.yaml' && !NESTED_SKIP.test(file))) {
    try {
      declared.push({ at: dirname(path), globs: (Bun.YAML.parse((await co.read(path)) ?? '') as { packages?: unknown } | null)?.packages })
    } catch {
      // it declares nothing that can be read, so nothing is left out for it
    }
  }
  const groups = declared.flatMap(({ at, globs }) => {
    const named = (Array.isArray(globs) ? globs : []).filter(glob => typeof glob === 'string').map(glob => glob.trim())
    const match = (glob: string) => new Bun.Glob(join(at, glob).replace(/\/+$/, ''))
    return named.length
      ? [{ take: named.filter(glob => !glob.startsWith('!')).map(match), leave: named.filter(glob => glob.startsWith('!')).map(glob => match(glob.slice(1))) }]
      : []
  })
  return (manifest: string) => {
    const folder = dirname(manifest)
    return groups.some(({ take, leave }) => take.some(glob => glob.match(folder)) && !leave.some(glob => glob.match(folder)))
  }
}

/** Of `files`, the one nearest to a manifest: in its folder or the closest above it, the first listed where several are as near. */
const nearestTo = (manifest: string, files: string[]) =>
  files
    .filter(file => file.startsWith('../') || dirname(file) === '.' || `${dirname(manifest)}/`.startsWith(`${dirname(file)}/`))
    .sort((a, b) => distance(a) - distance(b))[0]
/** Folders above the checkout's own count on from it; those inside it are nearer the deeper they are. */
const distance = (file: string) =>
  file.startsWith('../')
    ? file.split('../').length
    : -dirname(file)
        .split('/')
        .filter(part => part !== '.').length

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
  const nvmrc = co.files.includes('.nvmrc') ? await co.read('.nvmrc') : co.files.includes('.node-version') ? await co.read('.node-version') : undefined
  const { broken, templates } = await unreadableManifests(co)
  const catalogued = await catalogsOf(co)
  const elsewhere = new Set<string>()
  const asks: Direct[] = manifests.flatMap(m =>
    Object.entries({ ...m.dependencies, ...m.devDependencies, ...m.optionalDependencies }).flatMap(([name, asked]) => {
      // a number is no range npm takes, but it says one
      const declared = { name, range: String(asked) }
      const real = askedOf(name, catalogued(m.path, name, declared.range))
      if (ELSEWHERE.test(real.range)) elsewhere.add(real.name)
      if (ELSEWHERE.test(real.range) || INSIDE.test(real.range)) return []
      return [{ ...real, declared, manifest: m.path, node: nodeMajor(m.engines?.node, nvmrc) }]
    }),
  )
  const blanks = templates.length ? `; not read, a template's: ${listed(templates, SHOWN, ', ')}` : ''
  const others = elsewhere.size ? `; not from npm's registry, so not held to its latest: ${listed([...elsewhere], SHOWN, ', ')}` : ''

  // each manifest's own: an app folder with a lockfile in one subfolder still installs the rest from the one above it
  const byPick = (a: string, b: string) => LOCKFILES.findIndex(name => name === basename(a)) - LOCKFILES.findIndex(name => name === basename(b))
  const every = [...lockfilesOf(co.files), ...(await above(co, LOCKFILES))].sort(byPick)
  const lockfileOf = new Map(asks.map(dep => [dep.manifest, nearestTo(dep.manifest, every)]))
  const lockfiles = [...new Set(lockfileOf.values())].filter(file => file !== undefined)
  const directs = new Map<string, DirectVersion>()
  const locked = new Map<string, Map<string, string[]>>()
  for (const file of lockfiles) {
    const read = await readLockfile(co, file, [])
    if (typeof read === 'string') return { state: 'error', evidence: read }
    const says = await readDirect(co, file)
    if (typeof says === 'string') return { state: 'error', evidence: says }
    directs.set(file, says)
    const versions = new Map<string, string[]>()
    for (const pkg of read) if (VERSION.test(pkg.version)) versions.set(pkg.name, [...(versions.get(pkg.name) ?? []), pkg.version])
    locked.set(file, versions)
  }

  /** What the lockfile says a manifest gets of a dependency: a version, LINKED for a package of the repo, or nothing. */
  const saidOf = (dep: Direct) => {
    const lockfile = lockfileOf.get(dep.manifest)
    if (!lockfile) return undefined
    const folder = relative(dirname(join(co.where, lockfile)), dirname(join(co.where, dep.manifest)))
    return directs.get(lockfile)?.(folder, dep.declared.name, [dep.declared.range, dep.range])
  }
  const inWorkspace = await workspacesOf(co, manifests)
  /** A package of the repo itself, linked: as the lockfile says, or, where it doesn't, one of its workspaces at a version the range allows. */
  const linked = (dep: Direct) => {
    const said = saidOf(dep)
    if (said) return said === LINKED
    if (locked.get(lockfileOf.get(dep.manifest) ?? '')?.has(dep.name)) return false
    return manifests.some(m => m.name === dep.name && m.path !== dep.manifest && inWorkspace(m.path) && Bun.semver.satisfies(m.version ?? '0.0.0', dep.range))
  }
  const direct = asks.filter(dep => !linked(dep))
  if (direct.length === 0 && !broken.length) {
    const none = `${co.where} declares no npm dependencies${elsewhere.size ? ' from the registry' : ''}${others}`
    return templates.length ? { state: 'error', evidence: `${none}${blanks}` } : { state: 'na', evidence: none }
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
    const lockfile = lockfileOf.get(dep.manifest)
    const pins = lockfile ? locked.get(lockfile) : undefined
    const said = saidOf(dep)
    const versions = said ? [said] : (pins?.get(dep.name) ?? []).sort(Bun.semver.order)
    const matching = versions.filter(v => Bun.semver.satisfies(v, dep.range))
    // locked, but at no version the range allows (a lockfile left behind): it may be either
    const possible = said ? [said] : matching.length ? matching : [floorOf(dep.range), ...versions].filter(v => v !== undefined)
    const isBehind = (v: string) => (isNodeTypes ? behind(v, newest) !== 0 : behind(v, newest) > ALLOWED)
    const behindOnes = possible.filter(isBehind)
    const installed = behindOnes.at(-1) ?? possible.at(-1)
    // a transitive copy may be locked beside it: when only some are behind, which one it uses isn't known
    // and a lockfile that pins nothing at all isn't read as one: its range can fail it, not pass it
    const blank = pins?.size === 0 && !behindOnes.length
    if (!installed || blank || (behindOnes.length && behindOnes.length < possible.length)) {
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
    ...(broken.length ? [`what ${listed(broken, SHOWN, ', ')} asks for (too large, or not a JSON object)`] : []),
  ]
  const notes = `${uncompared.length ? `; not compared: ${uncompared.join('; ')}` : ''}${nodeTypes ? `; ${nodeTypes}` : ''}${others}${blanks}`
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
      evidence: `${missing ? `couldn't compare ${missing} of ${total} direct dependencies` : "couldn't read every package.json"}: ${uncompared.join('; ')}; nothing is behind among the ${compared.size} compared${nodeTypes ? `; ${nodeTypes}` : ''}`,
    }
  }
  if (compared.size === 0) return { state: 'error', reason: 'prerequisite', evidence: `nothing could be compared: ${nodeTypes}` }
  const note = fromRange ? `; ${fromRange} read from their ranges (no lockfile pins them)` : ''
  return {
    state: 'pass',
    evidence: `all ${compared.size} direct dependencies${nodeTypes ? ' compared' : ''} are within ${ALLOWED} major of npm latest, as locked${note}${notes}`,
  }
}
