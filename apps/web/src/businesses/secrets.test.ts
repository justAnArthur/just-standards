import { expect, test } from 'bun:test'
import { memoryDb, schema } from '../db/index.ts'
import { env } from '../env/index.ts'
import { bypassSecret, bypassSetFor, checkBypassOf, clearCheckBypass, seal, setCheckBypass, syncMemberships, unseal, upsertInstallation } from './index.ts'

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

test('an owner sets, replaces and removes a website’s secret; a member can’t; a repo has none; a page learns only that it is set', async () => {
  const db = await memoryDb()
  await db.insert(schema.user).values([
    { id: 'owner', name: 'o', email: 'o@example.com' },
    { id: 'member', name: 'm', email: 'm@example.com' },
  ])
  const account = await upsertInstallation(db, { id: 1, account: { id: 1, login: 'acme', type: 'Organization' }, suspended_at: null }, true)
  await syncMemberships(db, 'owner', new Map([[1, 'owner']]))
  await syncMemberships(db, 'member', new Map([[1, 'member']]))
  await db.insert(schema.business).values({ id: 'biz', accountId: account, slug: 'acme', name: 'acme' })
  await db.insert(schema.asset).values([
    { id: 's', businessId: 'biz', slug: 'site', kind: 'website', name: 'acme.com', url: 'https://acme.com' },
    { id: 'r', businessId: 'biz', slug: 'www', kind: 'repo', name: 'www', repo: 'acme/www' },
  ])

  await expect(setCheckBypass(db, 'member', 'acme', 's', 'member-tries-this-secret-0123')).rejects.toThrow('only an owner')
  await expect(setCheckBypass(db, 'owner', 'acme', 'r', 'repo-gets-no-bypass-secret-01')).rejects.toThrow('no such website')
  expect(await bypassSetFor(db, ['s', 'r'])).toEqual(new Set())

  await setCheckBypass(db, 'owner', 'acme', 's', 'first-bypass-secret-0123456789')
  await setCheckBypass(db, 'owner', 'acme', 's', 'second-bypass-secret-012345678')
  expect(await bypassSetFor(db, ['s', 'r'])).toEqual(new Set(['s']))
  expect(await checkBypassOf(db, 's')).toBe('second-bypass-secret-012345678')
  expect(await checkBypassOf(db, 'r')).toBeUndefined()
  expect(JSON.stringify(await db.select().from(schema.assetSecret))).not.toContain('bypass-secret')

  await expect(clearCheckBypass(db, 'member', 'acme', 's')).rejects.toThrow('only an owner')
  await clearCheckBypass(db, 'owner', 'acme', 's')
  expect(await checkBypassOf(db, 's')).toBeUndefined()
})
