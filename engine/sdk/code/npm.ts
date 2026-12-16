// The npm registry: a package's latest release, from STANDARDS_NPM_REGISTRY (npmjs.org unless set), or from the
// registry a repo's .npmrc maps its scope to (GitHub Packages for private packages). A sandbox run reads the private
// ones before the checks (`prefetchScoped`), so the token that may read them never reaches the checks' process.
import { get } from '../../core/checks/index.ts'
import { env } from '../../core/env/index.ts'
import { run } from '../../core/shell/index.ts'

const latest = new Map<string, Promise<string>>()

/** A registry's answer as the version it must be: anything else compares to nothing, so it is a lookup that failed. */
function versionIn(answer: unknown, registry: string, name: string): string {
  if (typeof answer === 'string' && /^\d+\.\d+\.\d+/.test(answer)) return answer
  throw new Error(`${registry} names no latest version of ${name}`)
}

/** A package a registry wouldn't show with the token at hand, with why: nobody's fault but the setup's, unlike a lookup that failed. */
export class Unreadable extends Error {}

/** The version `name`'s `latest` dist-tag points at, read once per process; rejects when the registry can't say. */
export function npmLatest(name: string): Promise<string> {
  let version = latest.get(name)
  if (!version) {
    version = get(`${env().STANDARDS_NPM_REGISTRY}/${name}/latest`).then(async response => {
      if (response.status === 404)
        throw new Unreadable("npm's registry has no such package: it is unpublished, or private with no .npmrc that says where it is")
      if (!response.ok) throw new Error(`the npm registry answered ${response.status} for ${name}/latest`)
      return versionIn(((await response.json()) as { version?: unknown } | null)?.version, 'the npm registry', name)
    })
    // a failure is not remembered: the next check asks again
    version.catch(() => latest.delete(name))
    latest.set(name, version)
  }
  return version
}

/** GitHub Packages' npm registry: a scope's private packages, read with a GitHub token that may read packages. */
export const GITHUB_PACKAGES = 'npm.pkg.github.com'

/**
 * Whether a registry is GitHub Packages over HTTPS, the only one the run's token is sent to: an `.npmrc` is the checked
 * repo's, so any other address in it would be the repo choosing who gets the token.
 */
function isGithubPackages(registry: URL) {
  return registry.origin === `https://${GITHUB_PACKAGES}` && !registry.username && !registry.password
}

/** The registry each scope is mapped to by an `.npmrc` (`@utegsk:registry=https://npm.pkg.github.com/`), without a trailing slash. */
export function scopeRegistries(npmrc: string): Map<string, string> {
  const scopes = new Map<string, string>()
  for (const [, scope = '', url = ''] of npmrc.matchAll(/^[ \t]*(@[\w.-]+):registry[ \t]*=[ \t]*["']?([^\s"']+)["']?[ \t]*$/gm))
    scopes.set(scope.toLowerCase(), url.replace(/\/+$/, ''))
  return scopes
}

const scoped = new Map<string, Promise<string>>()

/**
 * The version `name`'s `latest` dist-tag points at on `registry`: GitHub Packages serves the whole packument (it answers
 * 405 to `/latest`). `token` goes to GitHub Packages alone, over HTTPS; any other registry is asked without it. Rejects
 * with `Unreadable` when GitHub Packages gets no token or a registry refuses, with another error when it can't be asked.
 */
export async function scopedLatest(name: string, registry: string, token: string | undefined): Promise<string> {
  const known = (await prefetched())[`${registry} ${name}`]
  if (known) return known
  return askScoped(name, registry, token)
}

/** What the file STANDARDS_NPM_LATEST names holds, `<registry> <name>` → version, read once; empty when unset or unreadable. */
const prefetchedFiles = new Map<string, Promise<Record<string, string>>>()
function prefetched(): Promise<Record<string, string>> {
  const path = env().STANDARDS_NPM_LATEST
  if (!path) return Promise.resolve({})
  let read = prefetchedFiles.get(path)
  if (!read) {
    read = Bun.file(path)
      .json()
      .then(
        value => value as Record<string, string>,
        () => ({}),
      )
    prefetchedFiles.set(path, read)
  }
  return read
}

function askScoped(name: string, registry: string, token: string | undefined): Promise<string> {
  const at = new URL(registry)
  const github = isGithubPackages(at)
  if (github && !token) return Promise.reject(new Unreadable('no GitHub token to ask GitHub Packages with (GH_TOKEN is unset)'))
  // by token too: another token may see what this one doesn't
  const key = `${registry} ${name} ${github ? token : ''}`
  let version = scoped.get(key)
  if (!version) {
    const headers = { accept: 'application/json', ...(github ? { authorization: `Bearer ${token}` } : {}) }
    version = get(`${at.href.replace(/\/+$/, '')}/${name.replace('/', '%2f')}`, { headers }).then(async response => {
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        await response.body?.cancel()
        throw new Unreadable(
          github
            ? response.status === 404
              ? `GitHub Packages shows the run's GitHub token no such package (it reads only packages its repos may: give the package's repo access, or the GitHub App Packages: read)`
              : `GitHub Packages refused the run's GitHub token (${response.status}): the GitHub App needs the Packages: read permission`
            : `${at.host} shows it to nobody without a token (${response.status}), and the run's token goes to GitHub Packages alone`,
        )
      }
      if (!response.ok) throw new Error(`${registry} answered ${response.status} for ${name}`)
      return versionIn(((await response.json()) as { 'dist-tags'?: { latest?: unknown } } | null)?.['dist-tags']?.latest, at.host, name)
    })
    version.catch(() => scoped.delete(key))
    scoped.set(key, version)
  }
  return version
}

/** A manifest's dependency names as a registry knows them: `npm:` aliases by the package they install. */
const dependencyNames = (manifest: Record<string, unknown>) =>
  ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap(field =>
    Object.entries((manifest[field] ?? {}) as Record<string, string>).map(([name, range]) =>
      typeof range === 'string' && range.startsWith('npm:') ? (range.slice(4).match(/^(@?[^@]+)/)?.[1] ?? name) : name,
    ),
  )

/**
 * The latest version of every dependency of the repo at `dir` that one of its `.npmrc` files maps to GitHub Packages,
 * asked with `token`, keyed `<registry> <name>`: what `scopedLatest` reads from STANDARDS_NPM_LATEST.
 * Reads the repo's files as data and runs none of its code. A package the token can't read is left out, and so is one
 * of another registry, which gets no token: the check then asks, and says why itself.
 */
export async function prefetchScoped(dir: string, token: string): Promise<Record<string, string>> {
  const listed = await run(['git', 'ls-files', '--', '.npmrc', '**/.npmrc', 'package.json', '**/package.json'], dir)
  const files = listed.stdout.split('\n').filter(file => file && !/(^|\/)node_modules\//.test(file))
  const scopes = new Map<string, string>()
  const names = new Set<string>()
  for (const file of files) {
    const text = await Bun.file(`${dir}/${file}`)
      .text()
      .catch(() => '')
    if (file.endsWith('.npmrc')) for (const [scope, url] of scopeRegistries(text)) scopes.set(scope, url)
    else {
      try {
        for (const name of dependencyNames(JSON.parse(text) as Record<string, unknown>)) names.add(name)
      } catch {
        // not JSON: the check says so itself
      }
    }
  }
  const found: Record<string, string> = {}
  for (const name of names) {
    const registry = name.startsWith('@') ? scopes.get(name.split('/')[0]!.toLowerCase()) : undefined
    if (!registry || !URL.canParse(registry) || !isGithubPackages(new URL(registry))) continue
    try {
      found[`${registry} ${name}`] = await askScoped(name, registry, token)
    } catch {
      // unreadable with this token, or the registry failed: the check asks again and says which
    }
  }
  return found
}
