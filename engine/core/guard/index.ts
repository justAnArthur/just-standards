// The private-address guard: a check of a URL someone typed must never reach the machine it runs on, its network or a
// cloud metadata service. Every host is resolved before it is reached, and refused when any of its addresses is
// private, loopback, link-local (169.254/16, the metadata address), CGNAT (100.64/10), unspecified, multicast or
// reserved, IPv6 included. `get` checks each redirect hop; Chromium sends every request, redirect hops and subresources
// included, through a local proxy that connects only to the address it checked, so a name that resolves to a public
// address first and a private one next (DNS rebinding) can't slip past. A module of its own, read by the checks and by
// the web app, which refuses a scan of such a URL before it starts one (`scannable`).
import { lookup } from 'node:dns/promises'
import { type AddressInfo, connect, createServer, isIP, type Server, type Socket } from 'node:net'
import { env } from '../env/index.ts'

/** A request the guard refused: its host is, or resolves to, an address the checks must not reach. */
export class PrivateAddressError extends Error {
  constructor(
    readonly host: string,
    readonly address: string,
  ) {
    super(`${host} can't be checked: it resolves to ${address}, a private or reserved address`)
  }
}

/** What is said wherever a host the checker was told to leave alone is met: never which, as the list is its giver's alone. */
export const LEFT_ALONE = 'Not read: it leads to a site the checker was told to leave alone.'

/** A request the guard refused because its host is one the checker was told to leave alone (`excludeHosts`). It names no host. */
export class ExcludedHostError extends Error {
  constructor() {
    super(LEFT_ALONE)
  }
}

let excluded: ReadonlySet<string> = new Set()

/** A domain as hosts are compared: lower case, punycode, without a last dot. Undefined for what is more, or less, than one, an address included. */
function hostNamed(text: string) {
  if (/[\s/\\?#@:]/.test(text)) return undefined
  try {
    const host = new URL(`http://${text}`).hostname.replace(/\.$/, '')
    return /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(host) && !isIP(host) ? host : undefined
  } catch {
    return undefined
  }
}

/**
 * The domains this process leaves alone, in place of those given before: each with everything under it, with `www.` or without. No request
 * goes to them, a redirect's or a page's included; a check that would have to read one couldn't be measured (`excluded`). Empty strings are
 * skipped. An entry that is no domain throws, and is named by its place alone: the list is said nowhere. Called before the first check: a
 * browser that is open already keeps the guard it was started with. The services the checker itself asks (PageSpeed Insights, DNS over HTTPS)
 * are no sites it checks, and are asked still.
 */
export function excludeHosts(domains: readonly string[]) {
  excluded = new Set(
    domains.flatMap((domain, i) => {
      if (!domain) return []
      const host = hostNamed(domain)
      if (!host) throw new Error(`entry ${i + 1} of the hosts to leave alone is not a domain`)
      return [host.replace(/^www\.(?=.*\.)/, '')]
    }),
  )
}

/** Whether there are hosts to leave alone. */
export const excluding = () => excluded.size > 0

/** Whether `host` is one to leave alone, or under one. */
export function isExcluded(host: string) {
  if (!excluded.size) return false
  const labels = host.toLowerCase().replace(/\.$/, '').split('.')
  return labels.some((_, i) => excluded.has(labels.slice(i).join('.')))
}

/** The header the proxy marks its refusals with, so `get` can tell a refusal from a site's own 403. */
export const REFUSED_HEADER = 'x-standards-refused'

const v4Of = (address: string) => address.split('.').map(Number) as [number, number, number, number]

/** CIDR blocks no check may reach, IPv4. */
const PRIVATE_V4 = [
  '0.0.0.0/8', // "this network", 0.0.0.0 included
  '10.0.0.0/8', // private
  '100.64.0.0/10', // CGNAT
  '127.0.0.0/8', // loopback
  '169.254.0.0/16', // link-local, the cloud metadata address
  '172.16.0.0/12', // private
  '192.0.0.0/24', // IETF protocol assignments
  '192.0.2.0/24', // documentation
  '192.168.0.0/16', // private
  '198.18.0.0/15', // benchmarking
  '198.51.100.0/24', // documentation
  '203.0.113.0/24', // documentation
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved, broadcast included
].map(block => {
  const [base, bits] = block.split('/') as [string, string]
  const mask = (0xffffffff << (32 - Number(bits))) >>> 0
  return { base: (v4Value(base) & mask) >>> 0, mask }
})

function v4Value(address: string) {
  const [a, b, c, d] = v4Of(address)
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0
}

function privateV4(address: string) {
  const value = v4Value(address)
  return PRIVATE_V4.some(({ base, mask }) => (value & mask) >>> 0 === base)
}

/** An IPv6 address as its eight 16-bit groups. */
function groupsOf(address: string): number[] {
  let text = address.split('%')[0]!.toLowerCase()
  // an IPv4 tail (::ffff:10.0.0.1) as two groups
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (tail) {
    const [a, b, c, d] = v4Of(tail[1]!)
    text = `${text.slice(0, -tail[1]!.length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, rest] = text.split('::') as [string, string | undefined]
  const left = head ? head.split(':') : []
  const right = rest ? rest.split(':') : []
  const missing = rest === undefined ? 0 : 8 - left.length - right.length
  return [...left, ...Array<string>(missing).fill('0'), ...right].map(group => parseInt(group || '0', 16))
}

const v4From = (high: number, low: number) => `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`

function privateV6(address: string) {
  const g = groupsOf(address)
  const zeros = (n: number) => g.slice(0, n).every(group => group === 0)
  if (zeros(8)) return true // :: unspecified
  if (zeros(7) && g[7] === 1) return true // ::1 loopback
  // an IPv4 address inside: mapped (::ffff:a.b.c.d), compatible (::a.b.c.d), NAT64 (64:ff9b::a.b.c.d), 6to4 (2002:ab:cd::)
  if (zeros(5) && g[5] === 0xffff) return privateV4(v4From(g[6]!, g[7]!))
  if (zeros(6)) return privateV4(v4From(g[6]!, g[7]!))
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(group => group === 0)) return privateV4(v4From(g[6]!, g[7]!))
  if (g[0] === 0x2002) return privateV4(v4From(g[1]!, g[2]!))
  const first = g[0]!
  if ((first & 0xfe00) === 0xfc00) return true // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return true // fec0::/10 site-local, deprecated
  if ((first & 0xff00) === 0xff00) return true // ff00::/8 multicast
  if (first === 0x2001 && g[1]! < 0x200) return true // 2001::/23 IETF protocol assignments (Teredo, ORCHID…)
  if (first === 0x2001 && g[1] === 0xdb8) return true // documentation
  if (first === 0x100 && g.slice(1, 4).every(group => group === 0)) return true // 100::/64 discard
  return false
}

/** Whether a check must not reach `address` (an IP literal): private, loopback, link-local, CGNAT, unspecified, reserved. */
export function isPrivateAddress(address: string) {
  const family = isIP(address)
  if (family === 4) return privateV4(address)
  if (family === 6) return privateV6(address)
  // not an address at all: refused, never assumed public
  return true
}

/** A URL's host as the resolver takes it: an IPv6 literal without its brackets. */
const hostnameOf = (url: URL) => url.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()

/** The hosts STANDARDS_PRIVATE_HOSTS lets through: `*` for every one, or none when unset. */
function allowedHosts() {
  const set = env().STANDARDS_PRIVATE_HOSTS
  return new Set(
    (set ?? '')
      .split(',')
      .map(host => host.trim().toLowerCase())
      .filter(Boolean),
  )
}

/** Whether the guard is on: it is, unless STANDARDS_PRIVATE_HOSTS is `*` (local tests only) and no host is to be left alone. */
export const guarding = () => excluding() || !allowedHosts().has('*')

const LOOKUP_TTL_MS = 30_000
const lookups = new Map<string, { at: number; addresses: Promise<string[]> }>()

/** A host's addresses, looked up once per LOOKUP_TTL_MS: one lookup per host for a run's many requests to it. */
function addressesOf(host: string): Promise<string[]> {
  if (isIP(host)) return Promise.resolve([host])
  const cached = lookups.get(host)
  if (cached && Date.now() - cached.at < LOOKUP_TTL_MS) return cached.addresses
  const addresses = lookup(host, { all: true, verbatim: true }).then(found => found.map(entry => entry.address))
  lookups.set(host, { at: Date.now(), addresses })
  // a failed lookup is asked again next time
  addresses.catch(() => lookups.delete(host))
  return addresses
}

/** For tests: forgets every lookup. */
export const forgetLookups = () => lookups.clear()

/**
 * The address a request to `url` may connect to, after its host is resolved: throws PrivateAddressError when any of
 * its addresses is one no check may reach (a host with one private address among public ones is refused: the
 * connection could pick it). A host in STANDARDS_PRIVATE_HOSTS is let through. Only http and https are fetched. A host to leave
 * alone throws ExcludedHostError before its name is looked up.
 */
export const publicAddress = async (url: string): Promise<string> => (await publicAddresses(url))[0]!

/** All of them, each checked. */
async function publicAddresses(url: string): Promise<string[]> {
  const parsed = new URL(url)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error(`${url} can't be checked: only http and https URLs are fetched`)
  const host = hostnameOf(parsed)
  if (isExcluded(host)) throw new ExcludedHostError()
  const allowed = allowedHosts()
  const addresses = await addressesOf(host)
  if (allowed.has('*') || allowed.has(host)) return addresses
  const refused = addresses.find(isPrivateAddress)
  if (refused !== undefined || addresses.length === 0) throw new PrivateAddressError(host, refused ?? 'no address')
  return addresses
}

/**
 * Throws PrivateAddressError when `url`'s host is one no check may reach, ExcludedHostError when it is to be left alone; resolves otherwise. A `data:` URL reaches no
 * host and passes; any other scheme than http and https (`file:` reads the machine's own files) is refused.
 */
export async function assertPublic(url: string) {
  if (!guarding() || url.startsWith('data:')) return
  await publicAddress(url)
}

/** Throws when `url` can't be scanned: not an absolute http(s) URL, a private address (the guard, R7), or a host to leave alone. */
export async function scannable(url: string) {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${url} is not a URL: give one like https://example.com`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error(`${url} can't be checked: only http and https URLs are`)
  await assertPublic(parsed.href)
  return parsed.href
}

// --- the proxy every guarded browser request goes through ----------------------------------------------------------

const MAX_HEAD_BYTES = 64 * 1024

/** How long the proxy remembers a host it refused: long enough for the request that was refused to ask. */
const REFUSAL_MEMORY_MS = 60_000
/** Hosts the proxy refused, by hostname, with when. */
const refusedHosts = new Map<string, number>()

/**
 * Whether the guard's proxy just refused `url`'s host (a private address on its own lookup). A refused CONNECT reaches
 * fetch and Chromium only as a failed tunnel, which looks like a site that didn't answer: this tells the two apart, so
 * the guard's refusal is never put on the site.
 */
export function refusedByGuard(url: string) {
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return false
  }
  const at = refusedHosts.get(host)
  return at !== undefined && Date.now() - at < REFUSAL_MEMORY_MS
}

function remember(host: string) {
  const now = Date.now()
  for (const [known, at] of refusedHosts) if (now - at >= REFUSAL_MEMORY_MS) refusedHosts.delete(known)
  refusedHosts.set(host, now)
}

const KNOCK_TIMEOUT_MS = 5000

/**
 * Whether nothing listens where `url` points: every address of its host refuses the connection. A firewall that resets ours alone looks the
 * same. False where it can't be told, or the address is one no check may reach.
 */
export async function nothingListens(url: string): Promise<boolean> {
  try {
    const { protocol, port } = new URL(url)
    const refused = (await publicAddresses(url)).map(host => knockRefused(host, Number(port || (protocol === 'https:' ? 443 : 80))))
    return (await Promise.all(refused)).every(Boolean)
  } catch {
    return false
  }
}

const knockRefused = (host: string, port: number) =>
  new Promise<boolean>(resolve => {
    const socket = connect({ host, port, timeout: KNOCK_TIMEOUT_MS })
    const say = (refused: boolean) => {
      socket.destroy()
      resolve(refused)
    }
    socket.once('connect', () => say(false))
    socket.once('timeout', () => say(false))
    socket.once('error', (error: NodeJS.ErrnoException) => say(error.code === 'ECONNREFUSED'))
  })

function refuse(client: Socket, reason: string, rule: 'private-address' | 'excluded' = 'private-address') {
  const body = `${reason}\n`
  client.end(
    `HTTP/1.1 403 Forbidden\r\n${REFUSED_HEADER}: ${rule}\r\ncontent-type: text/plain\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`,
  )
}

/** A CONNECT target (`host:443`, `[::1]:443`) as a host and port. */
function authorityOf(target: string) {
  const match = target.match(/^\[([^\]]+)\]:(\d+)$/) ?? target.match(/^([^:]+):(\d+)$/)
  if (!match) return undefined
  return { host: match[1]!, port: Number(match[2]) }
}

/**
 * A plain-HTTP request's head as the origin server takes it: the path instead of the absolute URL, no proxy headers,
 * and `connection: close`, so the next request (maybe to another host) comes on a new connection, checked again.
 */
function originHead(lines: string[], url: URL) {
  const [method, , version] = lines[0]!.split(' ')
  const kept = lines.slice(1).filter(line => !/^(proxy-connection|connection|proxy-authorization|keep-alive)\s*:/i.test(line))
  return `${method} ${url.pathname}${url.search} ${version}\r\n${[...kept, 'connection: close'].join('\r\n')}\r\n\r\n`
}

/** What a visit's own proxy hears: each request that comes (a tunnel's bytes too, whose requests it can't read), and each refusal. */
interface Heard {
  asked: () => void
  excluded: () => void
}

async function forward(client: Socket, head: string, rest: Buffer, heard?: Heard) {
  const lines = head.split('\r\n')
  const [method = '', target = ''] = lines[0]!.split(' ')
  let url: URL
  let port: number
  try {
    if (method.toUpperCase() === 'CONNECT') {
      const authority = authorityOf(target)
      if (!authority) return refuse(client, `not a host and port: ${target}`)
      url = new URL(`https://${authority.host.includes(':') ? `[${authority.host}]` : authority.host}:${authority.port}`)
      port = authority.port
    } else {
      url = new URL(target)
      port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
    }
  } catch {
    return refuse(client, `not a URL: ${target}`)
  }
  let address: string
  try {
    address = await publicAddress(url.href)
  } catch (error) {
    if (error instanceof ExcludedHostError) heard?.excluded()
    remember(url.hostname)
    return refuse(client, (error as Error).message, error instanceof ExcludedHostError ? 'excluded' : undefined)
  }
  // to the address just checked, never the name: a second lookup could answer differently
  const upstream = connect({ host: address, port })
  // a connection Chromium or fetch keeps open for later doesn't keep the process alive: their own requests do
  upstream.unref()
  let open = false
  upstream.on('error', () => {
    if (!open && method.toUpperCase() === 'CONNECT') client.end('HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n')
    client.destroy()
  })
  client.on('error', () => upstream.destroy())
  client.on('close', () => upstream.destroy())
  upstream.on('close', () => client.destroy())
  upstream.once('connect', () => {
    open = true
    if (method.toUpperCase() === 'CONNECT') client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    else upstream.write(originHead(lines, url))
    if (rest.length) upstream.write(rest)
    client.pipe(upstream)
    upstream.pipe(client)
    client.resume()
  })
}

function accept(client: Socket, heard?: Heard) {
  client.unref()
  if (heard) client.on('data', heard.asked)
  let buffered = Buffer.alloc(0)
  client.on('error', () => client.destroy())
  const onData = (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk])
    const end = buffered.indexOf('\r\n\r\n')
    if (end < 0) {
      if (buffered.length > MAX_HEAD_BYTES) client.destroy()
      return
    }
    client.off('data', onData)
    client.pause()
    void forward(client, buffered.subarray(0, end).toString('latin1'), buffered.subarray(end + 4), heard)
  }
  client.on('data', onData)
}

/** A proxy on a port of its own; it doesn't keep the process alive. */
const listen = (heard?: Heard) =>
  new Promise<{ url: string; server: Server }>((resolve, reject) => {
    const server = createServer(client => accept(client, heard))
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.unref()
      resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })
    })
  })

let proxy: Promise<{ url: string; server: Server }> | undefined

/**
 * The local proxy guarded requests go through, started on first use and kept for the process (it doesn't keep the
 * process alive): it resolves each request's host, refuses a private one with a 403 marked REFUSED_HEADER (a CONNECT
 * too), and connects to the checked address itself.
 */
export function guardProxy(): Promise<string> {
  if (!proxy) {
    proxy = listen()
    proxy.catch(() => (proxy = undefined))
  }
  return proxy.then(({ url }) => url)
}

/**
 * A guard's proxy for one visit alone. The browser doesn't tell of every request a page causes (a shared worker's, a redirect's next hop),
 * and its proxy hears them all: `onExcluded` is called for each to a host to leave alone, which it refused, and `lastAsked` is when the last
 * of any came. `close` it when the visit is over.
 */
export async function watchedProxy(onExcluded: () => void) {
  let last = Date.now()
  const { url, server } = await listen({ asked: () => void (last = Date.now()), excluded: onExcluded })
  return { url, lastAsked: () => last, close: () => void server.close() }
}
