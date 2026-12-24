import { lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { allVars, BUN_ALONE, env, toolEnv } from '../env/index.ts'
import { execOnly } from '../shell/index.ts'
import { LOCKFILES, type Program } from './managers.ts'
import { type Loopback, loopback, type PrivateRegistry } from './registry.ts'

/** GitHub Packages with a token that may read packages. */
export const githubPackages = (token: string): PrivateRegistry => ({ url: 'https://npm.pkg.github.com', authorization: `Bearer ${token}` })

/** The settings of the user's own `.npmrc` an install keeps: where packages come from, and how to reach it. Never a credential. */
const KEPT = /^(registry|@[\w.-]+:registry|cafile|proxy|https?-proxy|noproxy)$/

/**
 * What an `.npmrc` of the user's says: the registries it holds a credential for, and the settings an install keeps. `${NAME}` is
 * read from `environment`; a credential for an address that isn't plain https is left out.
 */
export function userRegistries(npmrc: string, environment: Record<string, string | undefined> = allVars()) {
  const held = new Map<string, Record<string, string>>()
  const settings: string[] = []
  for (const line of npmrc.split(/\r?\n/)) {
    const [, key = '', raw = ''] = line.match(/^\s*([^#;=\s][^=]*?)\s*=\s*(.*?)\s*$/) ?? []
    if (!key) continue
    const value = raw.replace(/^(["'])(.*)\1$/, '$2').replace(/\$\{([^}]+)\}/g, (whole, name: string) => environment[name] ?? whole)
    const [, address, field] = key.match(/^(\/\/.+?)\/?:(_authToken|_auth|username|_password)$/) ?? []
    if (address && field) held.set(address, { ...held.get(address), [field]: value })
    else if (KEPT.test(key) && !/\/\/[^/]*@/.test(value)) settings.push(`${key}=${value}`)
  }
  const registries = [...held].flatMap(([address, { _authToken, _auth, username, _password }]): PrivateRegistry[] => {
    const basic = _auth ?? (username && _password ? Buffer.from(`${username}:${Buffer.from(_password, 'base64').toString()}`).toString('base64') : undefined)
    const authorization = _authToken ? `Bearer ${_authToken}` : basic ? `Basic ${basic}` : undefined
    if (!authorization || authorization.includes('${') || !URL.canParse(`https:${address}`)) return []
    return [{ url: `https:${address}`, authorization }]
  })
  return { registries, settings }
}

/** The files of a repo that say where its packages come from, beside its lockfile. */
// bun.lockb is binary, read apart (`printedLockb`)
const LOCKS = new Set<string>(Object.keys(LOCKFILES).filter(name => name !== 'bun.lockb'))
const SAYS_WHERE = ['.npmrc', '.yarnrc', '.yarnrc.yml', 'bunfig.toml', 'pnpm-workspace.yaml', ...LOCKS]
const READ_MAX = 64_000_000

/**
 * Where a lockfile writes a package's name: `name@version` (bun, pnpm, yarn, an alias), a `node_modules/` path, a `"name"` field
 * or a version 1 entry (package-lock.json), and pnpm 5's `/name/1.0.0`. A lockfile is the repo's, up to READ_MAX of anything:
 * each pattern starts where a name or a line does, so that none is tried again inside what it already went over.
 */
const NAMES = [
  /(?<![\w.~-])((?:@[\w.~-]+\/)?[\w.~-]+)@/g,
  /node_modules\/((?:@[^/"]+\/)?[^/"]+)"/g,
  /"name":\s*"([^"]+)"/g,
  /"((?:@[^/"]+\/)?[^/"]+)":\s*\{\s*"version":/g,
  /^[ \t]*'?\/((?:@[^/\s]+\/)?[^/@:\s']+)\/\d/gm,
]
const namesIn = (lockfile: string) => NAMES.flatMap(pattern => [...lockfile.matchAll(pattern)].map(match => match[1]!))

/** pnpm, as it fetches itself when `packageManager` pins another version: the package, and its standalone builds by platform. */
const PNPM_ITSELF = /^(pnpm|@pnpm\/(exe(\.[a-z0-9-]+)?|(linux|linuxstatic|macos|win)-[a-z0-9-]+))$/

/** The names of pnpm-workspace.yaml's `configDependencies`, which pnpm fetches before it installs (pnpm 10 keeps them out of the lockfile). */
function configDependencies(text: string): string[] {
  try {
    return Object.keys((Bun.YAML.parse(text) as { configDependencies?: object } | null)?.configDependencies ?? {})
  } catch {
    // pnpm stops at this file itself, and says why
    return []
  }
}

/** A bun.lockb is binary: Bun prints it as a yarn.lock, run apart from the repo so that none of its settings are read. */
async function printedLockb(path: string) {
  const file = await lstat(path).catch(() => undefined)
  if (!file?.isFile() || file.size > READ_MAX) return ''
  const printed = await execOnly([process.execPath, ...BUN_ALONE, path], { cwd: '/', env: toolEnv(), timeoutMs: 60_000 })
  return printed.code === 0 ? printed.stdout : ''
}

/**
 * A repo's settings without the credentials they take from the environment (`${NODE_AUTH_TOKEN}`): there are none to take, and Yarn
 * stops at a variable that isn't set, where another registry would refuse a made-up one.
 */
function withoutCredentials(name: string, text: string) {
  if (name === '.npmrc') return text.replace(/^[ \t]*(\/\/[^\n=]*:)?(_authToken|_auth|_password|username)[ \t]*=[^\n]*\$\{[^\n]*$/gm, '')
  if (name === '.yarnrc.yml') return text.replace(/^([ \t]*npmAuth(?:Token|Ident)[ \t]*:)[^\n]*\$\{[^\n]*$/gm, '$1 "none"')
  return text
}

/**
 * The repo's files with the private registries' addresses replaced by the ones here, until the returned function puts each back.
 * A link is left as it is: it could lead out of the checkout. The packages the lockfiles name are added to `named`.
 */
async function redirected(dir: string, at: Loopback, named: Set<string>) {
  const before: [string, string][] = []
  const put = async (path: string, text: string) => {
    // in its place, never through it: the repo's code may have made it a link meanwhile
    const next = `${path}.${crypto.randomUUID()}`
    await writeFile(next, text, { flag: 'wx' })
    await rename(next, path)
  }
  const restore = async () => {
    for (const [path, text] of before) await put(path, text)
  }
  const addNames = (lockfile: string) => namesIn(lockfile).forEach(name => named.add(name))
  try {
    addNames(await printedLockb(join(dir, 'bun.lockb')))
    for (const name of SAYS_WHERE) {
      const path = join(dir, name)
      const file = await lstat(path).catch(() => undefined)
      if (!file?.isFile() || file.size > READ_MAX) continue
      const text = await readFile(path, 'utf8')
      if (LOCKS.has(name)) addNames(text)
      if (name === 'pnpm-workspace.yaml') configDependencies(text).forEach(dependency => named.add(dependency))
      const changed = at.local(withoutCredentials(name, text))
      if (changed === text) continue
      before.push([path, text])
      await put(path, changed)
    }
  } catch (error) {
    await restore()
    throw error
  }
  return restore
}

/** Where package managers keep what they downloaded, when the user set nothing else: kept for an install whose home folder is another. */
const cachesOf = (home: string, environment: Record<string, string | undefined>): Record<string, string> => ({
  npm_config_cache: environment.npm_config_cache || join(home, '.npm'),
  BUN_INSTALL_CACHE_DIR: environment.BUN_INSTALL_CACHE_DIR || join(environment.BUN_INSTALL || join(home, '.bun'), 'install', 'cache'),
  COREPACK_HOME: environment.COREPACK_HOME || join(environment.XDG_CACHE_HOME || join(home, '.cache'), 'node', 'corepack'),
})

export interface Isolated<T> {
  result: T
  /** Why packages couldn't be read, for an install that failed: the private ones, by registry. */
  refused: string[]
}

/**
 * Runs `install` in `dir` so that the repo's own settings reach no token: not `registries`', and not those in the user's npm
 * settings. Private packages of both that the lockfile (or `also`) names, pnpm's `configDependencies` and pnpm itself (a
 * `packageManager` pin) are read through a registry on this machine. Yarn and
 * Bun get an empty home folder, as they read tokens from other files there too; npm and pnpm are only told of another `.npmrc`. Everything is put back when it
 * ends, however it ends. It keeps tokens from settings, not from programs: code of the repo that runs in an install (a
 * `.pnpmfile.cjs`, a `yarnPath`, an install script) runs as the user, and can read the user's files.
 */
export async function isolated<T>(
  dir: string,
  program: Program,
  install: (env: Record<string, string>) => Promise<T>,
  {
    registries = [],
    home = env().HOME || homedir(),
    environment = allVars(),
    fetch: ask,
    also = [],
  }: {
    registries?: PrivateRegistry[]
    home?: string
    environment?: Record<string, string | undefined>
    fetch?: (url: string, init: RequestInit) => Promise<Response>
    /** Packages read beside the lockfile's: a package manager fetched to run the install. */
    also?: string[]
  } = {},
): Promise<Isolated<T>> {
  const user = userRegistries(await readFile(join(home, '.npmrc'), 'utf8').catch(() => ''), environment)
  const given = new Set(registries.map(({ url }) => new URL(url).host))
  const named = new Set(also)
  // a pinned pnpm is fetched by the pnpm that runs, through the same settings
  const read = { has: (name: string) => named.has(name) || (program === 'pnpm' && PNPM_ITSELF.test(name)) }
  const at = loopback([...registries, ...user.registries.filter(({ url }) => !given.has(new URL(url).host))], read, ask)
  const empty = await mkdtemp(join(tmpdir(), 'standards-home-'))
  try {
    // npmjs.org is the default nobody writes down: named, so that its private packages are read here too
    const settings = user.settings.some(line => line.startsWith('registry=')) ? user.settings : ['registry=https://registry.npmjs.org/', ...user.settings]
    const npmrc = join(empty, '.npmrc')
    await writeFile(npmrc, `${settings.map(at.local).join('\n')}\n`, { mode: 0o600 })
    const restore = await redirected(dir, at, named)
    try {
      const result = await install({
        ...(program === 'yarn' || program === 'bun' ? { HOME: empty, USERPROFILE: empty, ...cachesOf(home, environment) } : {}),
        XDG_CONFIG_HOME: join(empty, '.config'),
        npm_config_userconfig: npmrc,
        // npm's own, whose value would win over the first
        NPM_CONFIG_USERCONFIG: npmrc,
        npm_config_audit: 'false',
        npm_config_fund: 'false',
        YARN_UNSAFE_HTTP_WHITELIST: '127.0.0.1',
        // the local registry is reached directly, the user's own exceptions as they were
        ...Object.fromEntries(
          ['no_proxy', 'NO_PROXY'].map(name => [name, [environment.no_proxy ?? environment.NO_PROXY, '127.0.0.1'].filter(Boolean).join(',')]),
        ),
      })
      return { result, refused: [...at.refused] }
    } finally {
      await restore()
    }
  } finally {
    await at.stop()
    await rm(empty, { recursive: true, force: true })
  }
}
