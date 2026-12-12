import { connect } from 'node:tls'
import type { Context, Outcome } from 'just-standards/sdk'

const TIMEOUT = 15_000
/** The versions RFC 8996 deprecates: a server must not accept them. SSL 3 and older the client can't speak at all. */
export const LEGACY = ['TLSv1', 'TLSv1.1'] as const
const NAMES: Record<string, string> = { TLSv1: 'TLS 1.0', 'TLSv1.1': 'TLS 1.1' }
type Version = (typeof LEGACY)[number] | 'TLSv1.2' | 'TLSv1.3'

export type Answer = { accepted: true } | { accepted: false; reason: string } | { timeout: true }

/**
 * Whether `host` completes a handshake offering only `version`. A refusal is an alert or a closed connection; a server
 * that doesn't answer within the timeout tells nothing. `ca` adds trusted roots, for tests (the certificate isn't judged).
 */
export function offers(host: string, port: number, version: Version): Promise<Answer> {
  return new Promise(done => {
    const socket = connect({ host, port, servername: host, rejectUnauthorized: false, minVersion: version, maxVersion: version, timeout: TIMEOUT }, () => {
      done(socket.getProtocol() === version ? { accepted: true } : { accepted: false, reason: `negotiated ${socket.getProtocol()}` })
      socket.end()
    })
    socket.on('error', error => done({ accepted: false, reason: error.message.replace(/^error:[0-9a-f]+:[^:]*:[^:]*:/i, '') }))
    socket.on('timeout', () => {
      socket.destroy()
      done({ timeout: true })
    })
  })
}

/**
 * The server refuses TLS 1.0 and 1.1: a handshake offering only one of them fails, while one offering TLS 1.2 or 1.3
 * succeeds (else the site can't be reached and nothing is judged). `port` is for tests.
 */
export default async function legacyTls({ asset }: Context, port?: number): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const url = new URL(asset.url)
  if (url.protocol !== 'https:') return { state: 'fail', evidence: `${asset.url} is not served over HTTPS` }
  const host = url.hostname
  const at = port ?? (Number(url.port) || 443)
  const modern = await Promise.all([offers(host, at, 'TLSv1.3'), offers(host, at, 'TLSv1.2')])
  if (!modern.some(answer => 'accepted' in answer && answer.accepted))
    return { state: 'error', evidence: `${host} completed no TLS 1.2 or 1.3 handshake, so its old protocols can't be judged` }
  const accepted: string[] = []
  const refused: string[] = []
  for (const version of LEGACY) {
    const answer = await offers(host, at, version)
    if ('timeout' in answer) return { state: 'error', evidence: `${host} didn't answer a ${version} handshake within ${TIMEOUT / 1000} s` }
    if (answer.accepted) accepted.push(version)
    else refused.push(version)
  }
  const named = (list: string[]) => list.map(version => NAMES[version]).join(' and ')
  if (accepted.length > 0)
    return { state: 'fail', evidence: `${host} still accepts ${named(accepted)}, which RFC 8996 deprecates (SSL Labs caps the grade at B)` }
  return { state: 'pass', evidence: `${host} refuses ${named(refused)}` }
}
