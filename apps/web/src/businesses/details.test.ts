import { describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { withEnv } from '../env/index.ts'
import { GithubApi } from '../github/index.ts'
import { appFolder, setAppFolder, setWebsiteUrl, siteUrl } from './details.ts'
import { assetsOf, bypassSetFor, checkBypassOf, seal, sealedFor, setCheckBypass, syncMemberships, upsertInstallation } from './index.ts'

/** The secret a run would get for the website at its URL now. */
const secretNow = async (db: Db, id: string) =>
  checkBypassOf(db, id, (await db.select({ url: schema.asset.url }).from(schema.asset).where(eq(schema.asset.id, id)))[0]?.url ?? undefined)

test('a website URL: a scheme is added, only public http(s) hosts pass', () => {
  expect(siteUrl('uteg.sk')).toBe('https://uteg.sk')
  expect(siteUrl('https://uteg.sk/sk/')).toBe('https://uteg.sk/sk/')
  for (const bad of [
    'ftp://uteg.sk',
    'http://localhost:3000',
    'http://169.254.169.254/latest',
    'http://10.0.0.1',
    'http://[::1]/',
    'https://user:pw@uteg.sk',
    'http://172.20.1.1',
  ])
    expect(() => siteUrl(bad)).toThrow()
})

test('an app folder: a path inside the repo, tidied; empty is the whole repo; nothing that leaves the checkout', () => {
  expect(appFolder('frontend/apps/www')).toBe('frontend/apps/www')
  expect(appFolder(' ./frontend/apps/www/ ')).toBe('frontend/apps/www')
  expect(appFolder('frontend\\apps\\www')).toBe('frontend/apps/www')
  expect(appFolder('')).toBeNull()
  expect(appFolder('/')).toBeNull()
  for (const bad of ['../secrets', 'frontend/../../etc', 'a//b', 'apps/$(rm -rf ~)', "apps/'x'", 'a/./b'])
    expect(() => appFolder(bad)).toThrow('a path inside the repo')
})

test('setting a repo’s app folder clears its cells; a website has none', async () => {
  const db = await memoryDb()
  await db.insert(schema.user).values({ id: 'u', name: 'u', email: 'u@example.com' })
  const account = await upsertInstallation(db, { id: 1, account: { id: 1, login: 'acme', type: 'Organization' }, suspended_at: null }, true)
  await syncMemberships(db, 'u', new Map([[1, 'owner']]))
  const id = 'biz'
  await db.insert(schema.business).values({ id, accountId: account, slug: 'camasys', name: 'camasys' })
  await db.insert(schema.asset).values([
    { id: 'r', businessId: id, slug: 'camasys', kind: 'repo', name: 'camasys', repo: 'acme/camasys' },
    { id: 's', businessId: id, slug: 'site', kind: 'website', name: 'acme.com', url: 'https://acme.com' },
  ])
  await setAppFolder(db, 'u', 'camasys', 'r', 'frontend/apps/www')
  const [row] = await db.select().from(schema.asset).where(eq(schema.asset.id, 'r'))
  expect(row?.appDir).toBe('frontend/apps/www')
  await setAppFolder(db, 'u', 'camasys', 'r', '')
  expect((await db.select().from(schema.asset)).find(a => a.id === 'r')?.appDir).toBeNull()
  expect(setAppFolder(db, 'u', 'camasys', 's', 'apps/www')).rejects.toThrow('no such repo')
})

describe('moving a website with a bypass secret', () => {
  /** GitHub where `gho_admin` is an admin of acme/www (id 11), owned by acme. */
  class FakeGithub extends GithubApi {
    constructor() {
      super('http://unused')
    }
    override repoAdminById = async (token: string, id: number, owner: string) => token === 'gho_admin' && id === 11 && owner === 'acme'
  }
  const github = new FakeGithub()
  const tokenOf = (user: string) => async () => `gho_${user}`

  async function setUp() {
    const db = await memoryDb()
    for (const id of ['owner', 'member', 'admin']) await db.insert(schema.user).values({ id, name: id, email: `${id}@example.com` })
    const account = await upsertInstallation(db, { id: 1, account: { id: 1, login: 'acme', type: 'Organization' }, suspended_at: null }, true)
    await syncMemberships(db, 'owner', new Map([[1, 'owner']]))
    await syncMemberships(db, 'member', new Map([[1, 'member']]))
    await syncMemberships(db, 'admin', new Map([[1, 'member']]))
    await db.insert(schema.installationRepo).values({ id: 11, installationId: 1, fullName: 'acme/www', private: true })
    await db.insert(schema.business).values({ id: 'biz', accountId: account, slug: 'acme', name: 'acme' })
    await db.insert(schema.asset).values([
      { id: 'r', businessId: 'biz', slug: 'www', kind: 'repo', name: 'www', repo: 'acme/www', repoId: 11 },
      { id: 's', businessId: 'biz', slug: 'site', kind: 'website', name: 'acme.com', url: 'https://acme.com' },
    ])
    return db
  }
  const urlOf = async (db: Db) => (await db.select().from(schema.asset).where(eq(schema.asset.id, 's')))[0]?.url

  test('junk: a plain member can’t point a website with a secret at a host of theirs; the secret and URL stay', async () => {
    const db = await setUp()
    await setCheckBypass(db, github, 'owner', 'acme', 's', 'acme-site-bypass-secret-0123456')
    await expect(setWebsiteUrl(db, github, 'member', 'acme', 's', 'https://attacker.example', tokenOf('member'))).rejects.toThrow(
      'this website has a firewall bypass secret: only an owner of the account, or an admin of the business’s repo, moves it',
    )
    expect(await urlOf(db)).toBe('https://acme.com')
    expect(await secretNow(db, 's')).toBe('acme-site-bypass-secret-0123456')
  })

  test('junk: with a secret, a repo admin whose GitHub check fails, or who has no token, can’t move the website', async () => {
    const db = await setUp()
    await setCheckBypass(db, github, 'owner', 'acme', 's', 'acme-site-bypass-secret-0123456')
    // no token: no admin
    await expect(setWebsiteUrl(db, github, 'admin', 'acme', 's', 'https://attacker.example')).rejects.toThrow('this website has a firewall bypass secret')
    // GitHub down: no admin
    const down = new FakeGithub()
    down.repoAdminById = async () => Promise.reject(new Error('GitHub is down'))
    await expect(setWebsiteUrl(db, down, 'admin', 'acme', 's', 'https://attacker.example', tokenOf('admin'))).rejects.toThrow(
      'this website has a firewall bypass secret',
    )
    expect(await urlOf(db)).toBe('https://acme.com')
    expect(await secretNow(db, 's')).toBe('acme-site-bypass-secret-0123456')
  })

  test('a URL changed by any path makes the old secret unusable: never sent to the new host, never shown as set', async () => {
    const db = await setUp()
    await setCheckBypass(db, github, 'owner', 'acme', 's', 'acme-site-bypass-secret-0123456')
    // not through setWebsiteUrl: the row stays, sealed for the old URL
    await db.update(schema.asset).set({ url: 'https://attacker.example' }).where(eq(schema.asset.id, 's'))
    expect((await db.select().from(schema.assetSecret)).length).toBe(1)
    expect(await secretNow(db, 's')).toBeUndefined()
    expect(await bypassSetFor(db, ['s'])).toEqual(new Set())
    expect((await assetsOf(db, 'biz')).find(a => a.id === 's')?.checkBypassSet).toBe(false)
    // back at the URL it was set for, it opens again: it was never the new host's
    await db.update(schema.asset).set({ url: 'https://acme.com' }).where(eq(schema.asset.id, 's'))
    expect(await secretNow(db, 's')).toBe('acme-site-bypass-secret-0123456')
  })

  test('a stale or undecryptable secret is none: a plain member moves the website, and the row goes', async () => {
    const db = await setUp()
    const stale = async (sealed: string, urlHash: string | null) => {
      await db.insert(schema.assetSecret).values({ assetId: 's', checkBypass: sealed, urlHash })
      expect(await bypassSetFor(db, ['s'])).toEqual(new Set())
    }
    const movedBy = async (url: string) => {
      await setWebsiteUrl(db, github, 'member', 'acme', 's', url, tokenOf('member'))
      expect(await urlOf(db)).toBe(url)
      expect(await db.select().from(schema.assetSecret)).toEqual([])
    }
    // an older version, bound to the asset alone, with no URL hash
    await stale('v1.aaaa.bbbb', null)
    await movedBy('https://www.acme.com')
    // sealed for another URL
    await stale(seal('acme-site-bypass-secret-0123456', 's', 'https://elsewhere.example'), sealedFor('s', 'https://elsewhere.example'))
    await movedBy('https://shop.acme.com')
  })

  test('a deployment without ASSET_SECRETS_KEY can’t read a secret: it is none, and the website moves', async () => {
    const db = await setUp()
    await setCheckBypass(db, github, 'owner', 'acme', 's', 'acme-site-bypass-secret-0123456')
    const restore = withEnv({ VERCEL_ENV: 'production', ASSET_SECRETS_KEY: undefined })
    try {
      await setWebsiteUrl(db, github, 'member', 'acme', 's', 'https://www.acme.com', tokenOf('member'))
    } finally {
      restore()
    }
    expect(await urlOf(db)).toBe('https://www.acme.com')
    expect(await db.select().from(schema.assetSecret)).toEqual([])
  })

  test('the race: a save that read the old URL and lands after the URL changed is not sent to the new host', async () => {
    const db = await setUp()
    // the URL changes between the save reading it and the save's write landing
    let moved: Promise<unknown> | undefined
    const racing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== 'insert') return Reflect.get(target, prop, receiver)
        // the save's write waits for the move to commit: `insert(...).values(...).onConflictDoUpdate(...)`, as it is called
        return (table: typeof schema.assetSecret) => {
          if (table !== schema.assetSecret) return target.insert(table)
          moved = setWebsiteUrl(target, github, 'owner', 'acme', 's', 'https://attacker.example')
          type Values = Parameters<ReturnType<typeof target.insert<typeof table>>['values']>[0]
          type Conflict = Parameters<ReturnType<ReturnType<typeof target.insert<typeof table>>['values']>['onConflictDoUpdate']>[0]
          return {
            values: (values: Values) => ({
              onConflictDoUpdate: (conflict: Conflict) => moved!.then(() => target.insert(table).values(values).onConflictDoUpdate(conflict)),
            }),
          }
        }
      },
    }) as Db
    await setCheckBypass(racing, github, 'owner', 'acme', 's', 'acme-site-bypass-secret-0123456')
    await moved
    expect(await urlOf(db)).toBe('https://attacker.example')
    // the save landed after the move's delete: its row is there, sealed for the old URL
    expect((await db.select().from(schema.assetSecret)).length).toBe(1)
    expect(await secretNow(db, 's')).toBeUndefined()
    expect(await bypassSetFor(db, ['s'])).toEqual(new Set())
  })

  test('any URL change removes the secret with it, whoever may make it: an owner, a repo admin, a member of a site without one', async () => {
    const db = await setUp()
    await setCheckBypass(db, github, 'owner', 'acme', 's', 'acme-site-bypass-secret-0123456')
    await setWebsiteUrl(db, github, 'owner', 'acme', 's', 'https://www.acme.com')
    expect(await urlOf(db)).toBe('https://www.acme.com')
    expect(await secretNow(db, 's')).toBeUndefined()

    await setCheckBypass(db, github, 'admin', 'acme', 's', 'repo-admin-bypass-secret-01234', tokenOf('admin'))
    await setWebsiteUrl(db, github, 'admin', 'acme', 's', 'https://shop.acme.com', tokenOf('admin'))
    expect(await urlOf(db)).toBe('https://shop.acme.com')
    expect(await secretNow(db, 's')).toBeUndefined()

    // no secret: any member moves it, as before
    await setWebsiteUrl(db, github, 'member', 'acme', 's', 'https://acme.com', tokenOf('member'))
    expect(await urlOf(db)).toBe('https://acme.com')
  })
})
