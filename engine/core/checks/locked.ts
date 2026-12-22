// The version a lockfile gives a manifest's own dependencies, read without installing anything.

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
