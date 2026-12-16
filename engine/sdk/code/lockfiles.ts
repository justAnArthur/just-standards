// The exact package versions a lockfile pins, read without installing anything, and the package.json files that
// ask for them.

import { dirname, join } from 'node:path'
import { above, type Checkout } from './checkout.ts'
import { exec } from './exec.ts'

export interface Locked {
  name: string
  version: string
  /** Only installed for development: as the lockfile says (package-lock.json), else as `markDev` walks it. */
  dev?: boolean
  /** The names it depends on, where the lockfile lists them: for telling production from development. */
  deps?: string[]
}

/** The lockfiles read, in the order a package manager would pick one (core/deps.ts). */
export const LOCKFILES = ['bun.lock', 'bun.lockb', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json'] as const

const SEMVER = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/

/**
 * Whether a lockfile's `resolved` is a registry tarball (`…/-/name-1.2.3.tgz`, npm's or a private registry's): a git,
 * GitHub, codeload or file source is not, and its version is no registry release. No `resolved` says nothing.
 */
export const fromRegistry = (resolved?: string) => resolved === undefined || /\/-\/[^/?#]+\.tgz([?#]|$)/.test(resolved)

const names = (...maps: (Record<string, unknown> | undefined)[]) => maps.flatMap(map => Object.keys(map ?? {}))

/** `@scope/name@1.2.3` → name and version, splitting at the last `@` that isn't the scope's. */
export function splitSpec(spec: string): { name: string; version: string } | undefined {
  const at = spec.lastIndexOf('@')
  if (at <= 0) return undefined
  return { name: spec.slice(0, at), version: spec.slice(at + 1) }
}

/** package-lock.json v1 (nested `dependencies`) and v2/v3 (flat `packages` keyed by `node_modules/` path). */
export function packageLock(text: string): Locked[] {
  const lock = JSON.parse(text) as {
    packages?: Record<string, { name?: string; version?: string; link?: boolean; dev?: boolean; resolved?: string }>
    dependencies?: Record<string, V1>
  }
  type V1 = { version?: string; dev?: boolean; resolved?: string; dependencies?: Record<string, V1> }
  const found: Locked[] = []
  if (lock.packages) {
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (!path.includes('node_modules/') || entry.link || !entry.version || !fromRegistry(entry.resolved)) continue
      const name = entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
      found.push({ name, version: entry.version, dev: entry.dev ?? false })
    }
    return found
  }
  const walk = (deps: Record<string, V1> = {}) => {
    for (const [name, entry] of Object.entries(deps)) {
      if (!entry.version || !fromRegistry(entry.resolved)) {
        walk(entry.dependencies)
        continue
      }
      // an alias: "version": "npm:real-name@1.2.3"
      const alias = entry.version.startsWith('npm:') ? splitSpec(entry.version.slice(4)) : undefined
      found.push({ ...(alias ?? { name, version: entry.version }), dev: entry.dev ?? false })
      walk(entry.dependencies)
    }
  }
  walk(lock.dependencies)
  return found
}

/** pnpm-lock.yaml: `packages` keyed `name@version` (v9), `/name@version(peers)` (v6–8) or `/name/version_peers` (v5). */
export function pnpmLock(text: string): Locked[] {
  type Entry = { name?: string; version?: string; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
  type Lock = { lockfileVersion?: string | number; packages?: Record<string, Entry>; snapshots?: Record<string, Entry> }
  // pnpm 11+ writes two documents: the package manager's own (pnpm's binaries), then the project's
  const parsed = Bun.YAML.parse(text) as Lock | Lock[]
  const lock = (Array.isArray(parsed) ? parsed.at(-1) : parsed) ?? {}
  const slashed = Number.parseFloat(String(lock.lockfileVersion ?? '9')) < 6
  // v9 keeps each version's dependencies in `snapshots`, keyed like `packages` with the peers in parentheses
  const edges = new Map<string, string[]>()
  for (const [key, entry] of [...Object.entries(lock.packages ?? {}), ...Object.entries(lock.snapshots ?? {})]) {
    const bare = key.replace(/^\//, '').replace(/\(.*$/, '')
    edges.set(bare, [...(edges.get(bare) ?? []), ...names(entry?.dependencies, entry?.optionalDependencies)])
  }
  const found: Locked[] = []
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    const bare = key.replace(/^\//, '').replace(/\(.*$/, '')
    // v5: /name/1.2.3_peer@4.5.6
    const unpeered = bare.replace(/_.*$/, '')
    const slash = unpeered.lastIndexOf('/')
    const spec = slashed ? (slash > 0 ? { name: unpeered.slice(0, slash), version: unpeered.slice(slash + 1) } : undefined) : splitSpec(bare)
    const name = entry?.name ?? spec?.name
    const version = entry?.version ?? spec?.version
    if (name && version) found.push({ name, version, deps: edges.get(bare) ?? [] })
  }
  return found
}

/** bun.lock: JSON with trailing commas; `packages` maps a path to `["name@version", registry, meta, integrity]`. */
export function bunLock(text: string): Locked[] {
  const lock = JSON.parse(text.replace(/,(\s*[}\]])/g, '$1')) as { packages?: Record<string, unknown[]> }
  const found: Locked[] = []
  for (const entry of Object.values(lock.packages ?? {})) {
    const spec = typeof entry?.[0] === 'string' ? splitSpec(entry[0]) : undefined
    const meta = entry?.[2]
    const listed = meta && typeof meta === 'object' ? (meta as { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }) : {}
    if (spec) found.push({ ...spec, deps: names(listed.dependencies, listed.optionalDependencies) })
  }
  return found
}

/** yarn.lock, classic (v1, `version "1.2.3"`) and Berry (`version: 1.2.3`, `resolution: "name@npm:1.2.3"`). */
export function yarnLock(text: string): Locked[] {
  const found: Locked[] = []
  let header: string | undefined
  let version: string | undefined
  let resolution: string | undefined
  let resolved: string | undefined
  let deps: string[] = []
  let inDeps = false
  const flush = () => {
    // Berry resolves workspaces, patches and git deps through other protocols: not from the registry
    // classic marks a git or GitHub dependency only by where it was resolved from
    if (header && header !== '__metadata' && (!resolution || resolution.includes('@npm:')) && fromRegistry(resolved)) {
      const fromResolution = resolution?.includes('@npm:') ? splitSpec(resolution.replace('@npm:', '@')) : undefined
      // the first spec of the entry: `"@babel/core@^7.0.0", "@babel/core@^7.1.0"` → @babel/core; an alias `x@npm:y@^1` → y
      const first = header.split(',')[0]!.trim().replace(/^"|"$/g, '')
      const target = first.includes('@npm:') ? first.slice(first.indexOf('@npm:') + 5) : first
      const name = fromResolution?.name ?? splitSpec(target)?.name
      const pinned = fromResolution?.version ?? version
      if (name && pinned) found.push({ name, version: pinned, deps })
    }
    header = version = resolution = resolved = undefined
    deps = []
    inDeps = false
  }
  for (const line of text.split('\n')) {
    if (/^\S.*:\s*$/.test(line) && !line.startsWith('#')) {
      flush()
      header = line.replace(/:\s*$/, '')
      continue
    }
    // `  dependencies:` then `    name "range"` (classic) or `    name: range` (Berry), one level deeper
    if (/^ {2}(dependencies|optionalDependencies):?\s*$/.test(line)) {
      inDeps = true
      continue
    }
    if (inDeps && /^ {4}\S/.test(line)) {
      const dep = line.trim().match(/^"?((?:@[^/"\s]+\/)?[^@"\s:]+)/)?.[1]
      if (dep) deps.push(dep)
      continue
    }
    inDeps = false
    const field = line.match(/^\s+(version|resolution|resolved):?\s+"?([^"\s]+)"?\s*$/)
    if (field?.[1] === 'version') version = field[2]
    if (field?.[1] === 'resolution') resolution = field[2]
    if (field?.[1] === 'resolved') resolved = field[2]
  }
  flush()
  return found
}

/** The packages a lockfile pins, without duplicates, workspace links, git or file dependencies. */
export function parseLockfile(file: string, text: string): Locked[] {
  const base = file.split('/').at(-1)
  const all =
    base === 'package-lock.json' || base === 'npm-shrinkwrap.json'
      ? packageLock(text)
      : base === 'pnpm-lock.yaml'
        ? pnpmLock(text)
        : base === 'bun.lock'
          ? bunLock(text)
          : yarnLock(text)
  const seen = new Map<string, Locked>()
  for (const entry of all) {
    if (!SEMVER.test(entry.version)) continue
    const key = `${entry.name}@${entry.version}`
    const known = seen.get(key)
    if (!known) {
      seen.set(key, entry)
      continue
    }
    // a version some production dependency also needs isn't dev-only
    const dev = known.dev === undefined && entry.dev === undefined ? undefined : !!known.dev && !!entry.dev
    const deps = known.deps || entry.deps ? [...(known.deps ?? []), ...(entry.deps ?? [])] : undefined
    seen.set(key, { ...known, dev, deps })
  }
  return [...seen.values()]
}

/**
 * Marks what only development needs, for a lockfile that doesn't say (bun, pnpm, yarn): a package is production when
 * the production dependencies (`dependencies`, `optionalDependencies`, `peerDependencies` of the repo's package.json
 * files) reach it by name. A lockfile that says, or lists no edges, is left as it is.
 */
export function markDev(packages: Locked[], roots: string[]): Locked[] {
  if (packages.some(pkg => pkg.dev !== undefined) || !packages.some(pkg => pkg.deps?.length)) return packages
  const edges = new Map<string, string[]>()
  for (const pkg of packages) edges.set(pkg.name, [...(edges.get(pkg.name) ?? []), ...(pkg.deps ?? [])])
  const prod = new Set<string>()
  const queue = [...roots]
  while (queue.length) {
    const name = queue.pop()!
    if (prod.has(name)) continue
    prod.add(name)
    queue.push(...(edges.get(name) ?? []))
  }
  return packages.map(pkg => ({ ...pkg, dev: !prod.has(pkg.name) }))
}

/** What a lockfile says of a dependency that is a package of the repo itself: a workspace, linked. */
export const LINKED = 'linked'

/** The version a manifest's own dependency is locked at, or LINKED: `folder` is the manifest's, from the lockfile's (`''` beside it). */
export type DirectVersion = (folder: string, name: string, ranges: string[]) => string | undefined

const LINK = /^link:|@workspace:|^0\.0\.0-use\.local$/
const versionAt = (text: unknown) =>
  typeof text === 'string' ? (LINK.test(text) ? LINKED : text.replace(/\(.*$/, '').match(/(?:^|@|\/)(\d+\.\d+\.\d+[^_/@]*)(?:_.*)?$/)?.[1]) : undefined

/**
 * Which of a lockfile's versions each manifest itself gets, as the lockfile says: npm by where it is installed, pnpm by
 * its importers, bun by its keys, yarn by the range asked for. Not a copy something else brought in. `name` is the one the
 * manifest declares, an alias's own. Undefined where the lockfile doesn't say.
 */
export function directVersions(file: string, text: string): DirectVersion {
  const base = file.split('/').at(-1)
  if (base === 'package-lock.json' || base === 'npm-shrinkwrap.json') {
    const lock = JSON.parse(text) as { packages?: Record<string, { version?: string; link?: boolean }>; dependencies?: Record<string, { version?: string }> }
    return (folder, name) => {
      if (!lock.packages) return versionAt(lock.dependencies?.[name]?.version)
      const parts = folder.split('/').filter(Boolean)
      for (let depth = parts.length; depth >= 0; depth--) {
        const entry = lock.packages[[...parts.slice(0, depth), 'node_modules', name].join('/')]
        if (entry) return entry.link ? LINKED : versionAt(entry.version)
      }
      return undefined
    }
  }
  if (base === 'pnpm-lock.yaml') {
    type Asked = Record<string, string | { version?: string }>
    type Importer = { dependencies?: Asked; devDependencies?: Asked; optionalDependencies?: Asked }
    const parsed = Bun.YAML.parse(text) as (Importer & { importers?: Record<string, Importer> }) | (Importer & { importers?: Record<string, Importer> })[]
    const lock = (Array.isArray(parsed) ? parsed.at(-1) : parsed) ?? {}
    return (folder, name) => {
      const importer = lock.importers ? lock.importers[folder || '.'] : folder ? undefined : lock
      const found = importer?.dependencies?.[name] ?? importer?.devDependencies?.[name] ?? importer?.optionalDependencies?.[name]
      return versionAt(typeof found === 'object' ? found.version : found)
    }
  }
  if (base === 'bun.lock') {
    const lock = JSON.parse(text.replace(/,(\s*[}\]])/g, '$1')) as { packages?: Record<string, unknown[]>; workspaces?: Record<string, { name?: string }> }
    return (folder, name) => {
      const entry = lock.packages?.[`${lock.workspaces?.[folder]?.name}/${name}`] ?? lock.packages?.[name]
      return versionAt(entry?.[0])
    }
  }
  // yarn.lock: an entry's header lists what was asked for, `next@^16.0.0, next@^16.1.0:` or `"next@npm:^16.0.0":`
  const asked = new Map<string, string>()
  let header: string[] = []
  for (const line of text.split('\n')) {
    if (/^\S.*:\s*$/.test(line) && !line.startsWith('#')) header = line.replace(/:\s*$/, '').replaceAll('"', '').split(/,\s*/)
    const version = line.match(/^ {2}version:? "?([^"\s]+)"?\s*$/)?.[1]
    if (version) for (const spec of header) asked.set(spec, version)
  }
  return (_, name, ranges) => {
    for (const range of ranges) {
      const version = asked.get(`${name}@${range}`) ?? asked.get(`${name}@npm:${range}`)
      if (version) return versionAt(version)
    }
    return undefined
  }
}

/** Folders whose lockfiles and manifests aren't the repo's own dependencies. */
export const NESTED_SKIP = /(^|\/)(node_modules|fixtures?|__fixtures__|test|tests|examples?|vendor)\//

export interface Manifest {
  version?: string
  workspaces?: unknown
  path: string
  name?: string
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  engines?: Record<string, string>
}

/** The repo's own package.json files, outside fixtures and vendored code. */
export async function manifestsOf(co: Checkout): Promise<Manifest[]> {
  const found: Manifest[] = []
  for (const path of co.files.filter(file => /(^|\/)package\.json$/.test(file) && !NESTED_SKIP.test(file))) {
    try {
      found.push({ ...(JSON.parse((await co.read(path)) ?? '{}') as Omit<Manifest, 'path'>), path })
    } catch {
      // not a manifest that parses: it asks for nothing
    }
  }
  return found
}

/** Names the production code depends on directly, across the manifests. */
export const productionRoots = (manifests: Manifest[]) => [
  ...new Set(manifests.flatMap(m => names(m.dependencies, m.optionalDependencies, m.peerDependencies))),
]

/** Every tracked lockfile of the repo (a monorepo's root one and any app's own), a bun.lockb only without a bun.lock beside it. */
export function lockfilesOf(files: string[]) {
  const set = new Set(files)
  return files.filter(path => {
    const base = path.split('/').at(-1) as string
    if (!(LOCKFILES as readonly string[]).includes(base) || NESTED_SKIP.test(path)) return false
    return base !== 'bun.lockb' || !set.has(join(dirname(path), 'bun.lock'))
  })
}

/**
 * The lockfiles the checkout installs from: its own, else the nearest one above its folder (an app in a monorepo,
 * `frontend/apps/www`, installs from `frontend/pnpm-lock.yaml`), as a path its `read` takes.
 */
export async function lockfilesFor(co: Checkout) {
  const own = lockfilesOf(co.files)
  if (own.length) return own
  const up = await above(co, LOCKFILES)
  return up.slice(0, 1)
}

/** A lockfile as text, a bun.lockb as the yarn.lock bun prints of it. */
async function lockfileText(co: Checkout, file: string): Promise<{ text: string } | { unreadable: string }> {
  let text: string | undefined
  if (file.endsWith('.lockb')) {
    if (!co.local) return { unreadable: `${file} is binary and needs a local checkout to read: give the asset a path` }
    const printed = await exec(['bun', join(co.where, file)], { cwd: co.where, timeoutMs: 60_000 })
    if (printed.code !== 0) return { unreadable: `bun couldn't print ${file}: ${printed.stderr.trim().split('\n').at(-1)}` }
    text = printed.stdout
  } else {
    // a large app's lockfile runs past the checkout reader's 1 MB cap
    const whole = co.local ? Bun.file(join(co.where, file)) : undefined
    text = whole && (await whole.exists()) ? await whole.text() : await co.read(file)
  }
  return text === undefined ? { unreadable: `${file} could not be read from ${co.where}` } : { text }
}

/** `directVersions` of one lockfile; a string says why it can't be read. */
export async function readDirect(co: Checkout, file: string): Promise<DirectVersion | string> {
  const read = await lockfileText(co, file)
  if ('unreadable' in read) return read.unreadable
  try {
    return directVersions(file.endsWith('.lockb') ? 'yarn.lock' : file, read.text)
  } catch (error) {
    return `${file} could not be parsed: ${(error as Error).message}`
  }
}

/** The packages one lockfile pins, production told from development; a string says why it can't be read. */
export async function readLockfile(co: Checkout, file: string, roots: string[]): Promise<Locked[] | string> {
  const read = await lockfileText(co, file)
  if ('unreadable' in read) return read.unreadable
  const { text } = read
  try {
    return markDev(parseLockfile(file.endsWith('.lockb') ? 'yarn.lock' : file, text), roots)
  } catch (error) {
    return `${file} could not be parsed: ${(error as Error).message}`
  }
}
