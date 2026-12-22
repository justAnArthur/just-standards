import { lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { allVars, env } from '../env/index.ts'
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
const SAYS_WHERE = ['.npmrc', '.yarnrc', '.yarnrc.yml', 'bunfig.toml', 'pnpm-workspace.yaml', 'bun.lock', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json']
const READ_MAX = 64_000_000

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
 * A link is left as it is: it could lead out of the checkout.
 */
async function redirected(dir: string, at: Loopback) {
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
  try {
    for (const name of SAYS_WHERE) {
      const path = join(dir, name)
      const file = await lstat(path).catch(() => undefined)
      if (!file?.isFile() || file.size > READ_MAX) continue
      const text = await readFile(path, 'utf8')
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
 * settings. Private packages of both are read through a registry on this machine. Yarn and Bun get an empty home folder, as
 * they read tokens from other files there too; npm and pnpm are only told of another `.npmrc`. Everything is put back when it
 * ends, however it ends. It keeps tokens from settings, not from programs: code of the repo that runs in an install (a
 * `.pnpmfile.cjs`, a `yarnPath`, an install script) runs as the user, and can read the user's files.
 */
export async function isolated<T>(
  dir: string,
  program: 'npm' | 'pnpm' | 'yarn' | 'bun',
  install: (env: Record<string, string>) => Promise<T>,
  {
    registries = [],
    home = env().HOME || homedir(),
    environment = allVars(),
    fetch: ask,
  }: {
    registries?: PrivateRegistry[]
    home?: string
    environment?: Record<string, string | undefined>
    fetch?: (url: string, init: RequestInit) => Promise<Response>
  } = {},
): Promise<Isolated<T>> {
  const user = userRegistries(await readFile(join(home, '.npmrc'), 'utf8').catch(() => ''), environment)
  const given = new Set(registries.map(({ url }) => new URL(url).host))
  const at = loopback([...registries, ...user.registries.filter(({ url }) => !given.has(new URL(url).host))], ask)
  const empty = await mkdtemp(join(tmpdir(), 'standards-home-'))
  try {
    // npmjs.org is the default nobody writes down: named, so that its private packages are read here too
    const settings = user.settings.some(line => line.startsWith('registry=')) ? user.settings : ['registry=https://registry.npmjs.org/', ...user.settings]
    const npmrc = join(empty, '.npmrc')
    await writeFile(npmrc, `${settings.map(at.local).join('\n')}\n`, { mode: 0o600 })
    const restore = await redirected(dir, at)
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
        no_proxy: '127.0.0.1',
        NO_PROXY: '127.0.0.1',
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
