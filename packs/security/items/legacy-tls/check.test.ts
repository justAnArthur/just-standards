import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createTcpServer } from 'node:net'
import { createServer, type Server } from 'node:tls'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from 'just-standards/sdk'
import legacyTls, { canOffer, offers, refusal } from './check.ts'

const hasOpenssl = Bun.which('openssl') !== null
let dir = ''
const servers: Server[] = []
const ports: Record<'modern' | 'legacy' | 'old', number> = { modern: 0, legacy: 0, old: 0 }

/** A TLS server that speaks the versions from `min` to `max`. */
function listen(key: Buffer, cert: Buffer, minVersion: 'TLSv1' | 'TLSv1.2', maxVersion: 'TLSv1' | 'TLSv1.3') {
  const server = createServer({ key, cert, minVersion, maxVersion }, socket => socket.end())
  servers.push(server)
  return new Promise<number>(done => server.listen(0, '127.0.0.1', () => done((server.address() as { port: number }).port)))
}

beforeAll(async () => {
  if (!hasOpenssl) return
  dir = await mkdtemp(join(tmpdir(), 'standards-legacy-tls-'))
  const [key, cert] = [join(dir, 'k.pem'), join(dir, 'c.pem')]
  Bun.spawnSync(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '30', '-subj', '/CN=localhost'])
  const [k, c] = [Buffer.from(await Bun.file(key).arrayBuffer()), Buffer.from(await Bun.file(cert).arrayBuffer())]
  ports.modern = await listen(k, c, 'TLSv1.2', 'TLSv1.3')
  ports.legacy = await listen(k, c, 'TLSv1', 'TLSv1.3')
  ports.old = await listen(k, c, 'TLSv1', 'TLSv1')
})
afterAll(async () => {
  for (const server of servers) server.close()
  if (dir) await rm(dir, { recursive: true, force: true })
})
const run = (port: number, client?: (version: 'TLSv1' | 'TLSv1.1') => Promise<boolean>) =>
  legacyTls({ asset: { id: 'site', kind: 'website', url: 'https://localhost/' } } as Context, port, client)

describe.skipIf(!hasOpenssl)('against local TLS servers', () => {
  test('a server of TLS 1.2 and 1.3 only passes', async () => {
    expect(await offers('localhost', ports.modern, 'TLSv1.3')).toEqual({ accepted: true })
    expect(await run(ports.modern)).toEqual({ state: 'pass', evidence: 'localhost refuses TLS 1.0 and TLS 1.1' })
  })

  test('junk: a server that negotiates TLS 1.3 with a modern client but still accepts 1.0 and 1.1 fails', async () => {
    expect(await run(ports.legacy)).toEqual({
      state: 'fail',
      evidence: 'localhost still accepts TLS 1.0 and TLS 1.1, which RFC 8996 deprecates (SSL Labs caps the grade at B)',
    })
  })

  test("junk: a checker whose client can't offer TLS 1.0 or 1.1 reports an error, not a pass", async () => {
    expect(await run(ports.modern, async version => version !== 'TLSv1')).toEqual({
      state: 'error',
      evidence: "this checker's TLS client can't offer TLS 1.0, so it can't tell whether localhost accepts it",
    })
  })

  test('a server with no TLS 1.2 or 1.3 is an error here: security/tls fails it', async () => {
    expect((await run(ports.old)).state).toBe('error')
  })
})

test('an http:// site fails', async () => {
  expect((await legacyTls({ asset: { id: 'site', kind: 'website', url: 'http://localhost/' } } as Context)).state).toBe('fail')
})

test('only a server alert or a closed connection is a refusal; a local or network failure is not', () => {
  expect(refusal({ code: 'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION', message: '' })).toBe('protocol version')
  expect(refusal({ code: 'ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE', message: '' })).toBe('handshake failure')
  expect(refusal({ code: 'ECONNRESET', message: '' })).toBe('connection closed on the ClientHello')
  for (const code of ['ERR_SSL_NO_PROTOCOLS_AVAILABLE', 'ERR_SSL_UNSUPPORTED_PROTOCOL', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', undefined])
    expect(refusal({ code, message: 'x' })).toBeUndefined()
})

test("the check reads the client's own ClientHello to know which versions it can offer", async () => {
  expect(await canOffer('TLSv1.2')).toBe(true)
})

test('a server that closes the connection on the ClientHello refuses it', async () => {
  const closer = createTcpServer(socket => socket.destroy())
  await new Promise<void>(done => closer.listen(0, done))
  try {
    expect(await offers('localhost', (closer.address() as { port: number }).port, 'TLSv1.2')).toEqual({
      accepted: false,
      reason: 'connection closed on the ClientHello',
    })
  } finally {
    closer.close()
  }
})
