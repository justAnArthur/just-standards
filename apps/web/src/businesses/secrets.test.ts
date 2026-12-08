import { expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { env, withEnv } from '../env/index.ts'
import { GithubApi } from '../github/index.ts'
import {
  assetsOf,
  bypassSecret,
  bypassSetFor,
  checkBypassOf,
  clearCheckBypass,
  mayManageBypass,
  opened,
  seal,
  StaleSecret,
  setCheckBypass,
  syncMemberships,
  unseal,
  upsertInstallation,
} from './index.ts'

/** The secret a run would get for the website at its URL now. */
const secretNow = async (db: Db, id: string) =>
  checkBypassOf(db, id, (await db.select({ url: schema.asset.url }).from(schema.asset).where(eq(schema.asset.id, id)))[0]?.url ?? undefined)

const KEY = { ASSET_SECRETS_KEY: 'k'.repeat(40) }

const URL_A = 'https://acme.com'

test('a sealed secret opens only for its own asset at its own URL, under its own key, unchanged', () => {
  const sealed = seal('acme-site-bypass-secret-0123456789', 'a', URL_A, env(KEY))
  expect(sealed).toStartWith('v2.')
  expect(sealed).not.toContain('acme-site-bypass')
  expect(unseal(sealed, 'a', URL_A, env(KEY))).toBe('acme-site-bypass-secret-0123456789')
  // two seals of one value differ: a fresh nonce each time
  expect(seal('acme-site-bypass-secret-0123456789', 'a', URL_A, env(KEY))).not.toBe(sealed)
  expect(() => unseal(sealed, 'b', URL_A, env(KEY))).toThrow(StaleSecret)
  // the URL exactly: another host, a path, a trailing slash or www. is another URL
  for (const other of ['https://attacker.example', 'https://acme.com/', 'https://www.acme.com', 'http://acme.com'])
    expect(() => unseal(sealed, 'a', other, env(KEY))).toThrow(StaleSecret)
  expect(opened(sealed, 'a', 'https://attacker.example', env(KEY))).toBeUndefined()
  expect(opened(sealed, 'a', URL_A, env(KEY))).toBe('acme-site-bypass-secret-0123456789')
  expect(() => unseal(sealed, 'a', URL_A, env({ ASSET_SECRETS_KEY: 'o'.repeat(40) }))).toThrow(StaleSecret)
  const [version, iv, bytes] = sealed.split('.')
  const flipped = Buffer.from(bytes!, 'base64url')
  flipped[0] = flipped[0]! ^ 1
  expect(() => unseal([version, iv, flipped.toString('base64url')].join('.'), 'a', URL_A, env(KEY))).toThrow(StaleSecret)
  // a v1 value, bound to the asset alone, no longer opens
  expect(opened(['v1', iv, bytes].join('.'), 'a', URL_A, env(KEY))).toBeUndefined()
})

test('production without ASSET_SECRETS_KEY neither keeps nor reads a secret', () => {
  const production = env({ VERCEL_ENV: 'production' })
  expect(() => seal('acme-site-bypass-secret-0123456789', 'a', URL_A, production)).toThrow('ASSET_SECRETS_KEY is not set')
  const sealed = seal('acme-site-bypass-secret-0123456789', 'a', URL_A, env(KEY))
  expect(() => unseal(sealed, 'a', URL_A, production)).toThrow('ASSET_SECRETS_KEY is not set')
  expect(() => opened(sealed, 'a', URL_A, production)).toThrow('ASSET_SECRETS_KEY is not set')
})

test('a bypass secret goes in a header: 16 to 256 visible characters, no spaces', () => {
  expect(bypassSecret('  abcdefghijklmnopqrstuvwxyz012345 ')).toBe('abcdefghijklmnopqrstuvwxyz012345')
  for (const bad of ['short', 'with a space in the middle of it', 'x'.repeat(257), 'line\nbreak-0123456789abc', 'ünïcödé-0123456789abcdef'])
    expect(() => bypassSecret(bad)).toThrow()
})

/** GitHub as each repo (by id): its owner, and the user tokens that are its admins. */
class FakeGithub extends GithubApi {
  asked = 0
  constructor(public repos: Record<number, { owner: string; admins: string[] }> = {}) {
    super('http://unused')
  }
  // as GitHub answers /repositories/{id}: the repo's owner and the token's permissions on it
  override repoAdminById = async (token: string, id: number, ownerLogin: string) => {
    this.asked++
    const repo = this.repos[id]
    return !!repo && repo.admins.includes(token) && repo.owner.toLowerCase() === ownerLogin.toLowerCase()
  }
}

async function setUp() {
  const db = await memoryDb()
  await db.insert(schema.user).values([
    { id: 'owner', name: 'o', email: 'o@example.com' },
    { id: 'member', name: 'm', email: 'm@example.com' },
    { id: 'admin', name: 'a', email: 'a@example.com' },
  ])
  const account = await upsertInstallation(db, { id: 1, account: { id: 1, login: 'acme', type: 'Organization' }, suspended_at: null }, true)
  for (const [user, role] of [
    ['owner', 'owner'],
    ['member', 'member'],
    ['admin', 'member'],
  ] as const)
    await syncMemberships(db, user, new Map([[1, role]]))
  await db.insert(schema.installationRepo).values([
    { id: 11, installationId: 1, fullName: 'acme/www', private: true },
    { id: 12, installationId: 1, fullName: 'acme/api', private: true },
  ])
  await db.insert(schema.business).values([
    { id: 'biz', accountId: account, slug: 'acme', name: 'acme' },
    { id: 'other', accountId: account, slug: 'other', name: 'other' },
  ])
  await db.insert(schema.asset).values([
    { id: 's', businessId: 'biz', slug: 'site', kind: 'website', name: 'acme.com', url: 'https://acme.com' },
    { id: 'r', businessId: 'biz', slug: 'www', kind: 'repo', name: 'www', repo: 'acme/www', repoId: 11 },
    { id: 'os', businessId: 'other', slug: 'site', kind: 'website', name: 'other.com', url: 'https://other.com' },
    { id: 'or', businessId: 'other', slug: 'api', kind: 'repo', name: 'api', repo: 'acme/api', repoId: 12 },
  ])
  const github = new FakeGithub({ 11: { owner: 'acme', admins: ['gho_admin'] }, 12: { owner: 'acme', admins: [] } })
  const tokenOf = (user: string) => async () => `gho_${user}`
  const scope = (id: string) => ({ id, role: 'member' as const, installationId: 1, account: { login: 'acme' } })
  return { db, github, tokenOf, scope }
}

test('an owner sets, replaces and removes a website’s secret; a plain member can’t; a repo has none; a page learns only that it is set', async () => {
  const { db, github, tokenOf } = await setUp()
  await expect(setCheckBypass(db, github, 'member', 'acme', 's', 'member-tries-this-secret-0123', tokenOf('member'))).rejects.toThrow(
    'only an owner of the account, or an admin of the business’s repo',
  )
  await expect(setCheckBypass(db, github, 'owner', 'acme', 'r', 'repo-gets-no-bypass-secret-01')).rejects.toThrow('no such website')
  expect(await bypassSetFor(db, ['s', 'r'])).toEqual(new Set())

  // an owner needs no GitHub
  await setCheckBypass(db, github, 'owner', 'acme', 's', 'first-bypass-secret-0123456789')
  await setCheckBypass(db, github, 'owner', 'acme', 's', 'second-bypass-secret-012345678')
  expect(github.asked).toBe(1)
  expect(await bypassSetFor(db, ['s', 'r'])).toEqual(new Set(['s']))
  expect(await secretNow(db, 's')).toBe('second-bypass-secret-012345678')
  expect(await secretNow(db, 'r')).toBeUndefined()
  expect(JSON.stringify(await db.select().from(schema.assetSecret))).not.toContain('bypass-secret')

  await expect(clearCheckBypass(db, github, 'member', 'acme', 's', tokenOf('member'))).rejects.toThrow('only an owner')
  await clearCheckBypass(db, github, 'owner', 'acme', 's')
  expect(await secretNow(db, 's')).toBeUndefined()
})

test('a member who is an admin of the business’s repo on GitHub sets and removes its websites’ secrets, and no other business’s', async () => {
  const { db, github, tokenOf, scope } = await setUp()
  expect(await mayManageBypass(db, github, scope('biz'), tokenOf('admin'))).toBe(true)
  await setCheckBypass(db, github, 'admin', 'acme', 's', 'repo-admin-bypass-secret-0123', tokenOf('admin'))
  expect(await secretNow(db, 's')).toBe('repo-admin-bypass-secret-0123')
  await clearCheckBypass(db, github, 'admin', 'acme', 's', tokenOf('admin'))
  expect(await secretNow(db, 's')).toBeUndefined()

  // admin of acme/www, not of acme/api: the other business stays an owner's
  expect(await mayManageBypass(db, github, scope('other'), tokenOf('admin'))).toBe(false)
  await expect(setCheckBypass(db, github, 'admin', 'other', 'os', 'not-their-business-secret-012', tokenOf('admin'))).rejects.toThrow('only an owner')
  // without a GitHub token, no admin
  await expect(setCheckBypass(db, github, 'admin', 'acme', 's', 'no-token-no-admin-secret-0123')).rejects.toThrow('only an owner')
})

test('junk: GitHub failing is no admin, through setCheckBypass and clearCheckBypass too', async () => {
  const { db, github, tokenOf, scope } = await setUp()
  github.repoAdminById = async () => Promise.reject(new Error('GitHub is down'))
  expect(await mayManageBypass(db, github, scope('biz'), tokenOf('admin'))).toBe(false)
  await expect(setCheckBypass(db, github, 'admin', 'acme', 's', 'github-is-down-secret-0123456', tokenOf('admin'))).rejects.toThrow('only an owner')
  await setCheckBypass(db, github, 'owner', 'acme', 's', 'owner-set-this-secret-01234567')
  await expect(clearCheckBypass(db, github, 'admin', 'acme', 's', tokenOf('admin'))).rejects.toThrow('only an owner')
  expect(await secretNow(db, 's')).toBe('owner-set-this-secret-01234567')
})

test('junk: a repo the installation no longer grants makes no one its admin here, and GitHub isn’t asked', async () => {
  const { db, github, tokenOf, scope } = await setUp()
  await db.update(schema.installationRepo).set({ removedAt: new Date() }).where(eq(schema.installationRepo.id, 11))
  expect(await mayManageBypass(db, github, scope('biz'), tokenOf('admin'))).toBe(false)
  await expect(setCheckBypass(db, github, 'admin', 'acme', 's', 'removed-repo-admin-secret-012', tokenOf('admin'))).rejects.toThrow('only an owner')
  expect(github.asked).toBe(0)
})

test('junk: an admin of a repo that now belongs to another owner (transferred, or renamed to another repo) is not admin here', async () => {
  const { db, github, tokenOf, scope } = await setUp()
  github.repos[11] = { owner: 'someone-else', admins: ['gho_admin'] }
  expect(await mayManageBypass(db, github, scope('biz'), tokenOf('admin'))).toBe(false)
  await expect(setCheckBypass(db, github, 'admin', 'acme', 's', 'owner-mismatch-secret-0123456', tokenOf('admin'))).rejects.toThrow('only an owner')
})

test('repoAdminById asks /repositories/{id} and holds the owner to the account’s login', async () => {
  const seen: string[] = []
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      seen.push(pathname)
      if (pathname === '/repositories/11') return Response.json({ id: 11, owner: { login: 'Acme' }, permissions: { admin: true } })
      if (pathname === '/repositories/12') return Response.json({ id: 12, owner: { login: 'acme' }, permissions: { admin: false } })
      return Response.json({ message: 'Not Found' }, { status: 404 })
    },
  })
  try {
    const api = new GithubApi(server.url.origin.replace(/\/$/, ''))
    expect(await api.repoAdminById('gho_admin', 11, 'acme')).toBe(true)
    expect(await api.repoAdminById('gho_admin', 11, 'someone-else')).toBe(false)
    expect(await api.repoAdminById('gho_admin', 12, 'acme')).toBe(false)
    expect(await api.repoAdminById('gho_admin', 13, 'acme')).toBe(false)
    expect(seen).toEqual(['/repositories/11', '/repositories/11', '/repositories/12', '/repositories/13'])
  } finally {
    server.stop(true)
  }
})

test('a page knows whether a secret is set for the URL now without the key: no decryption, no failure', async () => {
  const { db, github } = await setUp()
  await setCheckBypass(db, github, 'owner', 'acme', 's', 'acme-site-bypass-secret-0123456')
  const restore = withEnv({ VERCEL_ENV: 'production', ASSET_SECRETS_KEY: undefined })
  try {
    expect(await bypassSetFor(db, ['s'])).toEqual(new Set(['s']))
    expect((await assetsOf(db, 'biz')).find(a => a.id === 's')?.checkBypassSet).toBe(true)
    // a run, though, can't read it without the key, and says why
    await expect(checkBypassOf(db, 's', 'https://acme.com')).rejects.toThrow('ASSET_SECRETS_KEY is not set')
  } finally {
    restore()
  }
  // stored before URL hashes (or sealed for another URL): not set
  await db.update(schema.assetSecret).set({ urlHash: null })
  expect(await bypassSetFor(db, ['s'])).toEqual(new Set())
  expect((await assetsOf(db, 'biz')).find(a => a.id === 's')?.checkBypassSet).toBe(false)
})

test('a run opens the secret for the URL its request visits, never a URL read again', async () => {
  const { db, github } = await setUp()
  await setCheckBypass(db, github, 'owner', 'acme', 's', 'acme-site-bypass-secret-0123456')
  expect(await checkBypassOf(db, 's', 'https://acme.com')).toBe('acme-site-bypass-secret-0123456')
  expect(await checkBypassOf(db, 's', 'https://attacker.example')).toBeUndefined()
  expect(await checkBypassOf(db, 's', undefined)).toBeUndefined()
})
