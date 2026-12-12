import { lookup } from 'just-standards/sdk'

/**
 * Why `url`'s host provably serves nothing, when `error` (from fetching it) says so, or undefined when the error may be
 * the checker's own (a timeout, a reset, its network or resolver down), which judges nothing. Only two errors are the
 * host's: it refused the connection (no listener on the port), or its name has no address, which the system resolver's
 * ENOTFOUND alone doesn't prove (an offline checker gets it too), so DNS-over-HTTPS must confirm no A and no AAAA.
 * A failed DNS-over-HTTPS lookup throws.
 */
export async function notServed(url: string, error: unknown): Promise<string | undefined> {
  const { hostname, port } = new URL(url)
  const code = (error as { code?: string }).code
  if (code === 'ECONNREFUSED') return `${hostname}${port ? `:${port}` : ''} refuses connections`
  if (code !== 'ENOTFOUND') return undefined
  const [a, aaaa] = await Promise.all([lookup(hostname, 'A'), lookup(hostname, 'AAAA')])
  return a.length === 0 && aaaa.length === 0 ? `${hostname} has no address in DNS` : undefined
}
