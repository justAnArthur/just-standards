import { expect, test } from 'bun:test'
import { memoryDb, schema } from '../db/index.ts'
import { env } from '../env/index.ts'
import { GithubApi } from '../github/index.ts'
import {
  bypassSecret,
  bypassSetFor,
  checkBypassOf,
  clearCheckBypass,
  mayManageBypass,
  seal,
  setCheckBypass,
  syncMemberships,
  unseal,
  upsertInstallation,
} from './index.ts'

const KEY = { ASSET_SECRETS_KEY: 'k'.repeat(40) }

test('a sealed secret opens only for its own asset, under its own key, unchanged', () => {
  const sealed = seal('acme-site-bypass-secret-0123456789', 'a', env(KEY))
  expect(sealed).toStartWith('v1.')
  expect(sealed).not.toContain('acme-site-bypass')
  expect(unseal(sealed, 'a', env(KEY))).toBe('acme-site-bypass-secret-0123456789')
  // two seals of one value differ: a fresh nonce each time
  expect(seal('acme-site-bypass-secret-0123456789', 'a', env(KEY))).not.toBe(sealed)
  expect(() => unseal(sealed, 'b', env(KEY))).toThrow()
  expect(() => unseal(sealed, 'a', env({ ASSET_SECRETS_KEY: 'o'.repeat(40) }))).toThrow()
  const [version, iv, bytes] = sealed.split('.')
  const flipped = Buffer.from(bytes!, 'base64url')
  flipped[0] = flipped[0]! ^ 1
  expect(() => unseal([version, iv, flipped.toString('base64url')].join('.'), 'a', env(KEY))).toThrow()
})

test('production without ASSET_SECRETS_KEY neither keeps nor reads a secret', () => {
  const production = env({ VERCEL_ENV: 'production' })
  expect(() => seal('acme-site-bypass-secret-0123456789', 'a', production)).toThrow('ASSET_SECRETS_KEY is not set')
  expect(() => unseal(seal('acme-site-bypass-secret-0123456789', 'a', env(KEY)), 'a', production)).toThrow('ASSET_SECRETS_KEY is not set')
})

test('a bypass secret goes in a header: 16 to 256 visible characters, no spaces', () => {
  expect(bypassSecret('  abcdefghijklmnopqrstuvwxyz012345 ')).toBe('abcdefghijklmnopqrstuvwxyz012345')
  for (const bad of ['short', 'with a space in the middle of it', 'x'.repeat(257), 'line\nbreak-0123456789abc', 'ünïcödé-0123456789abcdef'])
    expect(() => bypassSecret(bad)).toThrow()
})

/** GitHub as the repos each user token is an admin of. */
class FakeGithub extends GithubApi {
  asked = 0
  constructor(public repoAdmins: Record<string, string[]> = {}) {
    super('http://unused')
  }
  override repoAdmin = async (token: string, repo: string) => {
    this.asked++
    return (this.repoAdmins[token] ?? []).includes(repo)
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
  await db.insert(schema.business).values([
    { id: 'biz', accountId: account, slug: 'acme', name: 'acme' },
    { id: 'other', accountId: account, slug: 'other', name: 'other' },
  ])
  await db.insert(schema.asset).values([
    { id: 's', businessId: 'biz', slug: 'site', kind: 'website', name: 'acme.com', url: 'https://acme.com' },
    { id: 'r', businessId: 'biz', slug: 'www', kind: 'repo', name: 'www', repo: 'acme/www' },
    { id: 'os', businessId: 'other', slug: 'site', kind: 'website', name: 'other.com', url: 'https://other.com' },
    { id: 'or', businessId: 'other', slug: 'api', kind: 'repo', name: 'api', repo: 'acme/api' },
  ])
  const github = new FakeGithub({ gho_admin: ['acme/www'], gho_member: [] })
  const tokenOf = (user: string) => async () => `gho_${user}`
  return { db, github, tokenOf }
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
  expect(await checkBypassOf(db, 's')).toBe('second-bypass-secret-012345678')
  expect(await checkBypassOf(db, 'r')).toBeUndefined()
  expect(JSON.stringify(await db.select().from(schema.assetSecret))).not.toContain('bypass-secret')

  await expect(clearCheckBypass(db, github, 'member', 'acme', 's', tokenOf('member'))).rejects.toThrow('only an owner')
  await clearCheckBypass(db, github, 'owner', 'acme', 's')
  expect(await checkBypassOf(db, 's')).toBeUndefined()
})

test('a member who is an admin of the business’s repo on GitHub sets and removes its websites’ secrets, and no other business’s', async () => {
  const { db, github, tokenOf } = await setUp()
  expect(await mayManageBypass(db, github, { id: 'biz', role: 'member' }, tokenOf('admin'))).toBe(true)
  await setCheckBypass(db, github, 'admin', 'acme', 's', 'repo-admin-bypass-secret-0123', tokenOf('admin'))
  expect(await checkBypassOf(db, 's')).toBe('repo-admin-bypass-secret-0123')
  await clearCheckBypass(db, github, 'admin', 'acme', 's', tokenOf('admin'))
  expect(await checkBypassOf(db, 's')).toBeUndefined()

  // admin of acme/www, not of acme/api: the other business stays an owner's
  expect(await mayManageBypass(db, github, { id: 'other', role: 'member' }, tokenOf('admin'))).toBe(false)
  await expect(setCheckBypass(db, github, 'admin', 'other', 'os', 'not-their-business-secret-012', tokenOf('admin'))).rejects.toThrow('only an owner')
  // without a GitHub token, no admin; a GitHub failure is no admin either
  await expect(setCheckBypass(db, github, 'admin', 'acme', 's', 'no-token-no-admin-secret-0123')).rejects.toThrow('only an owner')
  github.repoAdmin = async () => Promise.reject(new Error('GitHub is down'))
  expect(await mayManageBypass(db, github, { id: 'biz', role: 'member' }, tokenOf('admin'))).toBe(false)
})
