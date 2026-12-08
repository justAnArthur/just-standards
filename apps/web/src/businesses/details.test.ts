import { expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { memoryDb, schema } from '../db/index.ts'
import { appFolder, setAppFolder, siteUrl } from './details.ts'
import { syncMemberships, upsertInstallation } from './index.ts'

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
