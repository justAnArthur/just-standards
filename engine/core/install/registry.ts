import { gunzipSync } from 'node:zlib'

/** A registry this machine may read private packages from, and what it is shown for that. */
export interface PrivateRegistry {
  /** Its address, https only, without a trailing slash: `https://npm.pkg.github.com`. */
  url: string
  /** The `authorization` header its packages are read with. */
  authorization: string
}

export interface Loopback {
  /** The same text with each private registry's address replaced by its address here. */
  local(text: string): string
  /**
   * The private registries that refused what they were shown, or a package, with the package: `@acme/ui (403 from npm.pkg.github.com)`,
   * and the packages asked for that may not be read here: `@acme/other (not in the lockfile, npm.pkg.github.com)`.
   */
  refused: Set<string>
  stop(): Promise<void>
}

const REDIRECTS = 5
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A package's own address: `/@acme/ui`, `/@acme%2fui`, `/ui/-/ui-1.0.0.tgz`, `/download/@acme/ui/1.0.0/…`. Never the registry's API (`/-/whoami`, `/-/npm/v1/tokens`). */
function isPackagePath(path: string) {
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return false
  }
  const parts = decoded.split('/').slice(1)
  return parts.length > 0 && parts[0] !== '-' && parts.every(part => part !== '' && part !== '.' && part !== '..' && !/[\\%?#]/.test(part))
}

/** The package a package's address is of: `@acme/ui` for `/@acme%2fui`, `/@acme/ui/-/ui-1.0.0.tgz` and `/download/@acme/ui/1.0.0/…`. */
const packageOf = (path: string) =>
  decodeURIComponent(path)
    .replace(/^\/(download\/(?=@))?/, '')
    .match(/^(@[^/]+\/)?[^/]+/)![0]

/**
 * A registry on this machine alone, for one install of a repo nobody has vouched for. It reads packages from the private
 * registries with their tokens, so the package manager and the repo's settings (an `.npmrc` is the repo's, and says where a
 * token goes) get the packages and never a token. It answers GET for the packages in `named` only (those the lockfile of the
 * install names; it is read as a request comes, so it may be filled after), and shows a token to that registry's own
 * address alone: a redirect elsewhere (a tarball's storage) is followed without it.
 */
export function loopback(
  registries: PrivateRegistry[],
  named: Pick<ReadonlySet<string>, 'has'>,
  ask: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Loopback {
  const routes = registries.map(({ url, authorization }) => {
    const at = new URL(url)
    if (at.protocol !== 'https:' || at.username || at.password) throw new Error(`${at.host} gets no token: its address isn't plain https`)
    return { base: at.href.replace(/\/+$/, ''), origin: at.origin, host: at.host, authorization, key: crypto.randomUUID() }
  })
  const refused = new Set<string>()
  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 120,
    async fetch(request): Promise<Response> {
      const { pathname } = new URL(request.url)
      const route = routes.find(({ key }) => pathname.startsWith(`/${key}/`))
      if (!route) return new Response('not found', { status: 404 })
      const path = pathname.slice(route.key.length + 1)
      if (request.method !== 'GET' || !isPackagePath(path)) return new Response('only packages are read here', { status: 403 })
      const name = packageOf(path)
      if (!named.has(name)) {
        refused.add(`${name} (not in the lockfile, ${route.host})`)
        return new Response('not found', { status: 404 })
      }
      let target = `${route.base}${path}`
      try {
        for (let hop = 0; hop <= REDIRECTS; hop++) {
          const own = new URL(target).origin === route.origin
          const response = await ask(target, {
            redirect: 'manual',
            headers: {
              accept: request.headers.get('accept') ?? '*/*',
              'accept-encoding': 'identity',
              ...(own ? { authorization: route.authorization } : {}),
            },
          })
          const to = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null
          if (to) {
            await response.body?.cancel()
            target = new URL(to, target).href
            if (!target.startsWith('https://')) return new Response('a redirect off https', { status: 502 })
            continue
          }
          if (response.status === 401 || response.status === 403 || response.status === 404) refused.add(`${name} (${response.status} from ${route.host})`)
          const type = response.headers.get('content-type') ?? 'application/octet-stream'
          const headers = { 'content-type': type }
          if (!/\bjson\b/.test(type)) return new Response(response.body, { status: response.status, headers })
          // a package's document names its tarballs by the registry's address: those are read here too
          const bytes = new Uint8Array(await response.arrayBuffer())
          const text = new TextDecoder().decode(bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes)
          return new Response(local(text), { status: response.status, headers })
        }
        return new Response('too many redirects', { status: 502 })
      } catch (error) {
        return new Response(`${route.host} didn't answer: ${(error as Error).name}`, { status: 502 })
      }
    },
  })
  const here = `http://127.0.0.1:${server.port}`
  // the longest address first: a registry under another's path has its own token
  const patterns = [...routes]
    .sort((a, b) => b.base.length - a.base.length)
    .flatMap(({ base, host, key }) => {
      const path = new URL(base).pathname.replace(/\/+$/, '')
      // npmjs.org's other name, which Yarn's lockfiles use
      const hosts = host === 'registry.npmjs.org' ? [host, 'registry.yarnpkg.com'] : [host]
      return hosts.flatMap(name => [
        { find: new RegExp(`https://${escaped(name)}(?::443)?${escaped(path)}(?![\\w.:@-])`, 'gi'), to: `${here}/${key}` },
        // as Yarn Berry's lockfile holds it, inside another address
        { find: new RegExp(`${escaped(encodeURIComponent(`https://${name}${path}`))}(?![\\w.@-])`, 'gi'), to: encodeURIComponent(`${here}/${key}`) },
      ])
    })
  const local = (text: string) => patterns.reduce((out, { find, to }) => out.replace(find, () => to), text)
  return { local, refused, stop: () => server.stop(true) }
}
