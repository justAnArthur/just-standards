import { describe, expect, test } from 'bun:test'
import { createHmac, createVerify, generateKeyPairSync } from 'node:crypto'
import { appJwt, GithubApi, parseEvent, verifySignature } from './index.ts'

describe('the App JWT', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()

  test('is RS256, issued by the App, backdated a minute, valid 9 minutes, and verifies', () => {
    const jwt = appJwt({ appId: '123', privateKey: pem }, 1_000_000_000)
    const [header, payload, signature] = jwt.split('.') as [string, string, string]
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toEqual({ iat: 999_940, exp: 1_000_540, iss: '123' })
    expect(createVerify('RSA-SHA256').update(`${header}.${payload}`).verify(publicKey, Buffer.from(signature, 'base64url'))).toBe(true)
  })

  test('takes a key with escaped newlines, as env files hold it', () => {
    expect(() => appJwt({ appId: '1', privateKey: pem.replace(/\n/g, '\\n') })).not.toThrow()
  })
})

describe('webhooks', () => {
  const body = '{"action":"created"}'
  const sign = (secret: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

  test('a delivery signed with the secret passes; anything else fails', () => {
    expect(verifySignature('s3cret', body, sign('s3cret'))).toBe(true)
    expect(verifySignature('s3cret', body, sign('other'))).toBe(false)
    expect(verifySignature('s3cret', body, null)).toBe(false)
    expect(verifySignature('s3cret', `${body} `, sign('s3cret'))).toBe(false)
  })

  test('only installation, installation_repositories and repository events are read', () => {
    expect(parseEvent('installation', body)).toEqual({ event: 'installation', action: 'created' } as never)
    expect(parseEvent('push', body)).toBeUndefined()
    expect(parseEvent(null, body)).toBeUndefined()
  })
})

test('lists every page of the user installations', async () => {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const page = Number(new URL(request.url).searchParams.get('page'))
      expect(request.headers.get('authorization')).toBe('Bearer user-token')
      const count = page === 1 ? 100 : 3
      return Response.json({ installations: Array.from({ length: count }, (_, i) => ({ id: page * 1000 + i })) })
    },
  })
  try {
    const all = await new GithubApi(`http://localhost:${server.port}`).userInstallations('user-token')
    expect(all).toHaveLength(103)
  } finally {
    server.stop()
  }
})

test('a repo admin is told by the repo’s permissions, as the user, by its id and owner; a repo they can’t see is not theirs', async () => {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      expect(request.headers.get('authorization')).toBe('Bearer user-token')
      const path = new URL(request.url).pathname
      if (path === '/repositories/1')
        return Response.json({ id: 1, full_name: 'utegsk/standards-uteg', owner: { login: 'utegsk' }, permissions: { admin: true, push: true } })
      if (path === '/repositories/2')
        return Response.json({ id: 2, full_name: 'utegsk/www', owner: { login: 'utegsk' }, permissions: { admin: false, push: true } })
      return Response.json({ message: 'Not Found' }, { status: 404 })
    },
  })
  try {
    const api = new GithubApi(`http://localhost:${server.port}`)
    expect(await api.repoAdminById('user-token', 1, 'utegsk')).toBe(true)
    expect(await api.repoAdminById('user-token', 1, 'UTEGSK')).toBe(true)
    expect(await api.repoAdminById('user-token', 1, 'someone-else')).toBe(false)
    expect(await api.repoAdminById('user-token', 2, 'utegsk')).toBe(false)
    expect(await api.repoAdminById('user-token', 3, 'utegsk')).toBe(false)
  } finally {
    server.stop()
  }
})
