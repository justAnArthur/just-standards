import { beforeEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { GithubApi, type Installation, type Repo } from '../github/index.ts'
import {
  applyWebhook,
  assetsOf,
  businessesOf,
  businessFor,
  firstDelivery,
  NotAllowed,
  packsOf,
  packsPicked,
  pickRepos,
  renameBusiness,
  reposOf,
  roleIn,
  setContext,
  setPacks,
  syncInstallation,
  syncMemberships,
  upsertInstallation,
} from './index.ts'

const repo = (id: number, full_name: string, extra: Partial<Repo> = {}): Repo => ({
  id,
  full_name,
  private: true,
  archived: false,
  default_branch: 'main',
  homepage: null,
  ...extra,
})
const uteg: Installation = { id: 7, account: { id: 70, login: 'utegsk', type: 'Organization' }, suspended_at: null }

/** GitHub as a fixed set of installations, repos and org memberships. */
class FakeGithub extends GithubApi {
  installations: Record<number, Installation> = { 7: uteg }
  memberships: Record<string, { state: 'active' | 'pending'; role: 'admin' | 'member' }> = {}
  constructor(public repos: Record<number, Repo[]>) {
    super('http://unused')
  }
  override installation = async (id: number) => this.installations[id] ?? { ...uteg, id }
  override installationRepos = async (id: number) => this.repos[id] ?? []
  override orgMembership = async (token: string, _org: string) => this.memberships[token]
}

let db: Db
beforeEach(async () => {
  db = await memoryDb()
  for (const id of ['arthur', 'teammate', 'stranger']) await db.insert(schema.user).values({ id, name: id, email: `${id}@example.com` })
})

const setUp = async (repos = [repo(1, 'utegsk/www', { homepage: 'https://uteg.sk' }), repo(2, 'utegsk/api')]) => {
  const github = new FakeGithub({ 7: repos })
  await syncInstallation(db, github, 7)
  await syncMemberships(db, 'arthur', new Map([[7, 'owner']]))
  return github
}

describe('installations become businesses', () => {
  test('one business per installation, named and slugged after the account', async () => {
    await setUp()
    expect(await businessesOf(db, 'arthur')).toEqual([expect.objectContaining({ slug: 'utegsk', name: 'utegsk', account: 'utegsk', role: 'owner', assets: 0 })])
  })

  test('the redirect after install and the created webhook at once make one business', async () => {
    const ids = await Promise.all([upsertInstallation(db, uteg, true), upsertInstallation(db, uteg, false), upsertInstallation(db, uteg, true)])
    expect(new Set(ids).size).toBe(1)
    expect((await db.select().from(schema.business)).length).toBe(1)
  })

  test('two accounts with the same slug base get distinct slugs', async () => {
    await upsertInstallation(db, uteg, true)
    await upsertInstallation(db, { id: 8, account: { id: 80, login: 'UTEGSK', type: 'User' }, suspended_at: null }, true)
    expect((await db.select({ slug: schema.business.slug }).from(schema.business)).map(row => row.slug).sort()).toEqual(['utegsk', 'utegsk-2'])
  })

  test('syncing again marks repos it lost', async () => {
    const github = await setUp()
    github.repos[7] = [repo(1, 'utegsk/www')]
    await syncInstallation(db, github, 7)
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    expect((await reposOf(db, id)).map(r => r.fullName)).toEqual(['utegsk/www'])
  })

  test('a reinstall (new installation id) carries the business, its members and assets over', async () => {
    const github = await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await applyWebhook(db, github, { event: 'installation', action: 'deleted', installation: uteg })
    expect(await businessesOf(db, 'arthur')).toEqual([])
    const again = { ...uteg, id: 9 }
    github.installations[9] = again
    github.repos[9] = [repo(1, 'utegsk/www')]
    await syncInstallation(db, github, 9)
    await syncMemberships(db, 'arthur', new Map([[9, 'owner']]))
    const [only] = await businessesOf(db, 'arthur')
    expect(only).toMatchObject({ slug: 'utegsk', assets: 1 })
    expect((await reposOf(db, only!.id)).map(r => [r.fullName, r.picked])).toEqual([['utegsk/www', true]])
  })
})

describe('membership follows GitHub', () => {
  test('org admins own, active members are members, others get nothing', async () => {
    const github = new FakeGithub({})
    github.memberships = {
      admin: { state: 'active', role: 'admin' },
      member: { state: 'active', role: 'member' },
      invited: { state: 'pending', role: 'member' },
    }
    expect(await roleIn(github, 'admin', 1, uteg)).toBe('owner')
    expect(await roleIn(github, 'member', 1, uteg)).toBe('member')
    expect(await roleIn(github, 'invited', 1, uteg)).toBeUndefined()
    expect(await roleIn(github, 'collaborator', 1, uteg)).toBeUndefined()
  })

  test('a personal account belongs to its own user only', async () => {
    const mine: Installation = { id: 5, account: { id: 42, login: 'justAnArthur', type: 'User' }, suspended_at: null }
    const github = new FakeGithub({})
    expect(await roleIn(github, 't', 42, mine)).toBe('owner')
    expect(await roleIn(github, 't', 43, mine)).toBeUndefined()
  })

  test('losing access on GitHub removes the membership; outsiders never see the business', async () => {
    await setUp()
    await syncMemberships(db, 'teammate', new Map([[7, 'member']]))
    expect((await businessesOf(db, 'teammate'))[0]?.role).toBe('member')
    await syncMemberships(db, 'teammate', new Map())
    expect(await businessesOf(db, 'teammate')).toEqual([])
    expect(businessFor(db, 'stranger', 'utegsk')).rejects.toBeInstanceOf(NotAllowed)
  })
})

describe('picking repos', () => {
  test('picked repos become repo assets with the homepage as URL; unticking removes them', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1, 2])
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    expect((await assetsOf(db, id)).map(a => [a.slug, a.kind, a.repo, a.url])).toEqual([
      ['api', 'repo', 'utegsk/api', null],
      ['www', 'repo', 'utegsk/www', 'https://uteg.sk'],
    ])
    await pickRepos(db, 'arthur', 'utegsk', [1])
    expect((await assetsOf(db, id)).map(a => a.slug)).toEqual(['www'])
  })

  test('a double submit makes each asset once', async () => {
    await setUp()
    await Promise.all([pickRepos(db, 'arthur', 'utegsk', [1, 2]), pickRepos(db, 'arthur', 'utegsk', [1, 2])])
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    expect((await assetsOf(db, id)).length).toBe(2)
  })

  test('a repo the installation does not grant is ignored, and a non-member cannot pick', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1, 999])
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    expect((await assetsOf(db, id)).map(a => a.repoId)).toEqual([1])
    expect(pickRepos(db, 'stranger', 'utegsk', [2])).rejects.toBeInstanceOf(NotAllowed)
  })

  test('renaming changes the name, not the slug', async () => {
    await setUp()
    await renameBusiness(db, 'arthur', 'utegsk', '  UTEG  ')
    expect((await businessesOf(db, 'arthur'))[0]).toMatchObject({ slug: 'utegsk', name: 'UTEG' })
    expect(renameBusiness(db, 'arthur', 'utegsk', ' ')).rejects.toThrow()
  })
})

describe('webhooks', () => {
  test('repos added and removed; a rename follows into the asset', async () => {
    const github = await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    await applyWebhook(db, github, {
      event: 'installation_repositories',
      action: 'added',
      installation: uteg,
      repositories_added: [{ id: 3, full_name: 'utegsk/new', private: false }],
      repositories_removed: [{ id: 2, full_name: 'utegsk/api', private: true }],
    })
    expect((await reposOf(db, id)).map(r => r.fullName)).toEqual(['utegsk/new', 'utegsk/www'])
    await applyWebhook(db, github, { event: 'repository', action: 'renamed', installation: { id: 7 }, repository: repo(1, 'utegsk/website') })
    expect((await assetsOf(db, id))[0]?.repo).toBe('utegsk/website')
  })

  test('a late delivery after an uninstall brings nothing back', async () => {
    const github = await setUp()
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    await applyWebhook(db, github, { event: 'installation', action: 'deleted', installation: uteg })
    await applyWebhook(db, github, { event: 'installation', action: 'suspend', installation: uteg })
    await applyWebhook(db, github, {
      event: 'installation_repositories',
      action: 'added',
      installation: uteg,
      repositories_added: [{ id: 4, full_name: 'utegsk/late', private: false }],
      repositories_removed: [],
    })
    await applyWebhook(db, github, { event: 'repository', action: 'edited', installation: { id: 7 }, repository: repo(1, 'utegsk/www') })
    expect(await reposOf(db, id)).toEqual([])
    expect(await businessesOf(db, 'arthur')).toEqual([])
  })

  test("a removal from one installation doesn't touch the repo under another", async () => {
    const github = await setUp()
    github.installations[8] = { id: 8, account: { id: 80, login: 'other', type: 'Organization' }, suspended_at: null }
    github.repos[8] = [repo(1, 'other/www')]
    await syncInstallation(db, github, 8)
    await applyWebhook(db, github, {
      event: 'installation_repositories',
      action: 'removed',
      installation: uteg,
      repositories_added: [],
      repositories_removed: [{ id: 1, full_name: 'utegsk/www', private: true }],
    })
    const [row] = await db.select().from(schema.installationRepo).where(eqId(1))
    expect(row).toMatchObject({ installationId: 8, removedAt: null })
  })

  test('a delivery id is applied once', async () => {
    expect(await firstDelivery(db, 'd-1', 'installation')).toBe(true)
    expect(await firstDelivery(db, 'd-1', 'installation')).toBe(false)
  })
})

const eqId = (id: number) => eq(schema.installationRepo.id, id)

describe('the installer owns the business from the webhook', () => {
  const mine: Installation = { id: 11, account: { id: 88618060, login: 'justAnArthur', type: 'User' }, suspended_at: null }
  const signedInWithGithub = (userId: string, githubId: number) =>
    db.insert(schema.account).values({ id: `acc-${userId}`, userId, providerId: 'github', accountId: String(githubId) })

  test('a personal account installed by its own user: that user owns it without opening onboarding', async () => {
    await signedInWithGithub('arthur', 88618060)
    const github = new FakeGithub({ 11: [repo(5, 'justAnArthur/just-standards')] })
    github.installations[11] = mine
    await applyWebhook(db, github, { event: 'installation', action: 'created', installation: mine, sender: { id: 88618060, login: 'justAnArthur' } })
    expect(await businessesOf(db, 'arthur')).toEqual([expect.objectContaining({ slug: 'justanarthur', role: 'owner', account: 'justAnArthur' })])
  })

  test('an installer who never signed in here, or someone else on a personal account, gets nothing', async () => {
    await signedInWithGithub('teammate', 2)
    const github = new FakeGithub({ 11: [] })
    github.installations[11] = mine
    await applyWebhook(db, github, { event: 'installation', action: 'created', installation: mine, sender: { id: 2, login: 'teammate' } })
    await applyWebhook(db, github, { event: 'installation', action: 'created', installation: mine, sender: { id: 3, login: 'nobody' } })
    expect(await db.select().from(schema.membership)).toEqual([])
  })

  test("an org's installer owns it", async () => {
    await signedInWithGithub('teammate', 2)
    const github = new FakeGithub({ 7: [] })
    await applyWebhook(db, github, { event: 'installation', action: 'created', installation: uteg, sender: { id: 2, login: 'teammate' } })
    expect((await businessesOf(db, 'teammate'))[0]?.role).toBe('owner')
  })
})

describe('setting a business up', () => {
  test('packs follow the defaults until picked', async () => {
    await setUp()
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    expect(await packsPicked(db, id)).toBe(false)
    await setPacks(db, 'arthur', 'utegsk', ['website'])
    expect(await packsPicked(db, id)).toBe(true)
    expect(await packsOf(db, id)).toEqual(['website'])
  })

  test('the business context is trimmed, bounded, and only a member sets it', async () => {
    await setUp()
    await setContext(db, 'arthur', 'utegsk', '  A Slovak trade school.  ')
    expect((await businessFor(db, 'arthur', 'utegsk')).contextMd).toBe('A Slovak trade school.')
    await expect(setContext(db, 'arthur', 'utegsk', 'x'.repeat(20_001))).rejects.toThrow()
    await expect(setContext(db, 'stranger', 'utegsk', 'mine now')).rejects.toBeInstanceOf(NotAllowed)
  })
})
