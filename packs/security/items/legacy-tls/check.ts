import { createServer } from 'node:net'
import { connect } from 'node:tls'
import type { Context, Outcome } from 'just-standards/sdk'

const TIMEOUT = 15_000
/** The versions RFC 8996 deprecates: a server must not accept them. SSL 3 and older the client can't speak at all. */
export const LEGACY = ['TLSv1', 'TLSv1.1'] as const
const NAMES: Record<string, string> = { TLSv1: 'TLS 1.0', 'TLSv1.1': 'TLS 1.1' }
type Version = (typeof LEGACY)[number] | 'TLSv1.2' | 'TLSv1.3'

/** The record-layer version a ClientHello offering only this version carries as its client_version (RFC 5246 §7.4.1.2). */
const WIRE: Record<Version, number> = { TLSv1: 0x0301, 'TLSv1.1': 0x0302, 'TLSv1.2': 0x0303, 'TLSv1.3': 0x0303 }

/** The server's answer to a handshake offering only one version; `unknown` (a timeout, the checker's network) judges nothing. */
export type Answer = { accepted: true } | { accepted: false; reason: string } | { unknown: string }

/**
 * How a failed handshake reads: the server refused the version (a TLS alert such as protocol_version or
 * handshake_failure, or the connection closed on the ClientHello), or undefined when the failure may be the checker's own
 * (no protocols available, unsupported protocol, a timeout, its network), which says nothing about the server.
 */
export function refusal(error: { code?: string; message: string }) {
  const code = error.code ?? ''
  if (/^ERR_SSL_\w*_ALERT_/.test(code))
    return code
      .replace(/^ERR_SSL_\w*_ALERT_/, '')
      .toLowerCase()
      .replaceAll('_', ' ')
  if (code === 'ECONNRESET') return 'connection closed on the ClientHello'
}

/**
 * Whether `host` completes a handshake offering only `version`. The certificate isn't verified
 * (rejectUnauthorized: false): only the protocol version is probed, and no data is sent over the connection.
 */
export function offers(host: string, port: number, version: Version): Promise<Answer> {
  return new Promise(done => {
    const socket = connect({ host, port, servername: host, rejectUnauthorized: false, minVersion: version, maxVersion: version, timeout: TIMEOUT }, () => {
      done(socket.getProtocol() === version ? { accepted: true } : { accepted: false, reason: `negotiated ${socket.getProtocol()}` })
      socket.end()
    })
    socket.on('error', (error: Error & { code?: string }) => {
      const reason = refusal(error)
      done(reason ? { accepted: false, reason } : { unknown: error.message })
    })
    socket.on('timeout', () => {
      socket.destroy()
      done({ unknown: `no answer within ${TIMEOUT / 1000} s` })
    })
  })
}

/**
 * Whether this checker's TLS client can offer `version` at all: OpenSSL 3 and BoringSSL builds may drop TLS 1.0 and 1.1,
 * and then every server would seem to refuse them. Captures the ClientHello the client sends to a local listener and
 * reads its client_version; a client that can't offer the version sends nothing.
 */
export function canOffer(version: Version): Promise<boolean> {
  return new Promise(done => {
    const listener = createServer(socket => {
      socket.once('data', (hello: Buffer) => {
        // a TLS record of type handshake (22) holding a ClientHello (1): its client_version follows the 4-byte header
        done(hello[0] === 22 && hello[5] === 1 && hello.length >= 11 && hello.readUInt16BE(9) === WIRE[version])
        socket.destroy()
        listener.close()
      })
    })
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address() as { port: number }
      const client = connect({ host: '127.0.0.1', port, minVersion: version, maxVersion: version, timeout: TIMEOUT })
      client.on('error', () => undefined)
      client.on('close', () => {
        listener.close()
        done(false)
      })
      client.on('timeout', () => client.destroy())
    })
  })
}

/**
 * The server refuses TLS 1.0 and 1.1: a handshake offering only one of them fails, while one offering TLS 1.2 or 1.3
 * succeeds (else the site can't be reached and nothing is judged). A checker whose client can't offer TLS 1.0 or 1.1
 * reports an error rather than a pass. `port` and `client` are for tests.
 */
export default async function legacyTls(
  { asset }: Context,
  port?: number,
  client: (version: (typeof LEGACY)[number]) => Promise<boolean> = canOffer,
): Promise<Outcome> {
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
    if (!(await client(version)))
      return { state: 'error', evidence: `this checker's TLS client can't offer ${NAMES[version]}, so it can't tell whether ${host} accepts it` }
    const answer = await offers(host, at, version)
    if ('unknown' in answer) return { state: 'error', evidence: `${host}'s answer to a ${NAMES[version]} handshake says nothing (${answer.unknown})` }
    if (answer.accepted) accepted.push(version)
    else refused.push(version)
  }
  const named = (list: string[]) => list.map(version => NAMES[version]).join(' and ')
  if (accepted.length > 0)
    return { state: 'fail', evidence: `${host} still accepts ${named(accepted)}, which RFC 8996 deprecates (SSL Labs caps the grade at B)` }
  return { state: 'pass', evidence: `${host} refuses ${named(refused)}` }
}
