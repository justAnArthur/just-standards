import { join, relative } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { npmLatest } from 'just-standards/sdk/npm'
import { type Checkout, type NextApp, perApp, rangeOf } from 'just-standards/sdk/next'

const major = (version: string) => Number(version.match(/\d+/)?.[0])
/** A dist-tag rather than a version: what it installs is whatever the registry said on the day of the install. */
const TAG = /^(latest|canary|rc|beta|next|experimental|\*|x)$/

const VERSION = /^\d+\.\d+\.\d+[\w.+-]*?(?=\(|_|$)/

/**
 * The next version a pnpm lockfile resolves for the importer at `importer` (`.` for the lockfile's own folder): its
 * `dependencies.next` (`{ specifier, version: 16.4.6(peers) }` from v6, `16.4.6_peers` before). Else the first
 * `next@` package key, never a scoped `@payloadcms/next@3.94.1` or a `next-intl@`.
 */
function pnpmNext(text: string, importer: string): string | undefined {
  type Deps = Record<string, string | { version?: string }>
  type Project = { dependencies?: Deps; devDependencies?: Deps }
  type Lock = Project & { importers?: Record<string, Project> }
  let lock: Lock | undefined
  try {
    // pnpm 11+ writes two documents: the package manager's own (pnpm's binaries), then the project's
    const parsed = Bun.YAML.parse(text) as Lock | Lock[] | null
    lock = (Array.isArray(parsed) ? parsed.at(-1) : parsed) ?? undefined
  } catch {
    // not YAML: read its package keys below
  }
  const project = lock?.importers ? lock.importers[importer] : importer === '.' ? lock : undefined
  const entry = project?.dependencies?.next ?? project?.devDependencies?.next
  const locked = typeof entry === 'string' ? entry : entry?.version
  return locked?.match(VERSION)?.[0] ?? text.match(/^\s+['"]?\/?next[@/](\d+\.\d+\.\d+[\w.+-]*?)(?:\(|_|['":]|$)/m)?.[1]
}

/** How each lockfile writes the resolved next version, for the app `importer` (its folder from the lockfile's). */
const LOCKS: [file: string, version: (text: string, importer: string) => string | undefined][] = [
  ['bun.lock', text => text.match(/"next":\s*\[\s*"next@(\d+\.\d+\.\d+[\w.+-]*)"/)?.[1]],
  ['package-lock.json', text => text.match(/"node_modules\/next":\s*\{\s*"version":\s*"(\d+\.\d+\.\d+[\w.+-]*)"/)?.[1]],
  ['pnpm-lock.yaml', pnpmNext],
  ['yarn.lock', text => text.match(/^"?next@[^\n]*:\n\s+version:?\s+"?(\d+\.\d+\.\d+[\w.+-]*)/m)?.[1]],
]

/** The next version the app really runs: installed in a local checkout, else resolved in a lockfile beside it or at the root. */
async function resolved(app: NextApp, co: Checkout) {
  if (co.local) {
    const installed = Bun.file(join(co.where, app.root, 'node_modules/next/package.json'))
    if (await installed.exists()) {
      const { version } = (await installed.json()) as { version?: string }
      if (version) return { version, from: 'installed' }
    }
  }
  for (const dir of app.root ? [app.root, ''] : ['']) {
    for (const [file, versionIn] of LOCKS) {
      const path = dir ? `${dir}/${file}` : file
      if (!co.files.includes(path)) continue
      const version = versionIn((await co.read(path)) ?? '', relative(dir, app.root) || '.')
      if (version) return { version, from: path }
    }
  }
  return undefined
}

export default async function frameworkCurrent(ctx: Context): Promise<Outcome> {
  let newest: string
  try {
    newest = await npmLatest('next')
  } catch (error) {
    return { state: 'error', evidence: `can't read the latest next from the npm registry: ${(error as Error).message}` }
  }
  return perApp(
    ctx,
    async (app, co) => {
      const range = await rangeOf(app, co)
      if (!range) return { fail: `${app.root ? `${app.root}/` : ''}package.json doesn't name a next version` }
      const found = await resolved(app, co)
      if (!found && TAG.test(range))
        return { fail: `next "${range}" is a dist-tag and no lockfile resolves it: pin a version, so a deploy builds what was tested` }
      const version = found?.version ?? range
      if (Number.isNaN(major(version))) return { fail: `can't read a version from next "${range}"` }
      const shown = found ? `next ${found.version} (${found.from}; package.json says ${range})` : `next ${range}`
      const behind = major(newest) - major(version)
      if (behind > 1) return { fail: `${shown} is ${behind} majors behind the latest ${newest}` }
      return { pass: `${shown}, latest ${newest}` }
    },
    { remote: true },
  )
}
