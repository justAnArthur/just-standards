import { beforeEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { GithubApi, type Installation, type Repo } from '../github/index.ts'
import {
  acceptInvites,
  accountFor,
  accountsOf,
  addPackSource,
  addWebsite,
  addWebsiteBusiness,
  adoptionOf,
  applyWebhook,
  assetsOf,
  businessesOf,
  businessFor,
  firstDelivery,
  inviteMember,
  mayTrust,
  NotAllowed,
  oldAccountAddress,
  packsOf,
  recipeOf,
  packsPicked,
  pickRepos,
  renameBusiness,
  reposOf,
  roleIn,
  refreshPackSource,
  removeInvite,
  removeMember,
  removePackSource,
  sourcesOf,
  setAssetOwner,
  setNightly,
  setAssetStandards,
  setBusinessPacks,
  setContext,
  setPacks,
  setSourceTrusted,
  syncInstallation,
  syncMemberships,
  teamOf,
  trustableSources,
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
  /** The repos each user token is an admin of, by `owner/name`. */
  repoAdmins: Record<string, string[]> = {}
  /** GitHub's id of each repo, and who owns it now (a transfer or a new repo under an old name changes it). */
  repoIds: Record<number, string> = { 9: 'utegsk/standards-uteg', 10: 'utegsk/other' }
  constructor(public repos: Record<number, Repo[]>) {
    super('http://unused')
  }
  override installation = async (id: number) => this.installations[id] ?? { ...uteg, id }
  override installationRepos = async (id: number) => this.repos[id] ?? []
  override orgMembership = async (token: string, _org: string) => this.memberships[token]
  override repoAdminById = async (token: string, id: number, owner: string) => {
    const repo = this.repoIds[id]
    return !!repo && repo.split('/')[0] === owner && (this.repoAdmins[token] ?? []).includes(repo)
  }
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

/** The account's id, as arthur (its owner) sees it. */
const utegsk = async () => (await accountFor(db, 'arthur', 'utegsk')).id
/** A business's id, by slug, as arthur sees it. */
const idOf = async (slug: string) => (await businessFor(db, 'arthur', slug)).id

describe('installations become accounts', () => {
  test('one account per installation, named and slugged after the GitHub account, with no business yet', async () => {
    await setUp()
    expect(await accountsOf(db, 'arthur')).toEqual([expect.objectContaining({ slug: 'utegsk', name: 'utegsk', login: 'utegsk', role: 'owner', businesses: 0 })])
    expect(await businessesOf(db, 'arthur')).toEqual([])
  })

  test('the redirect after install and the created webhook at once make one account', async () => {
    const ids = await Promise.all([upsertInstallation(db, uteg, true), upsertInstallation(db, uteg, false), upsertInstallation(db, uteg, true)])
    expect(new Set(ids).size).toBe(1)
    expect((await db.select().from(schema.githubAccount)).length).toBe(1)
  })

  test('two accounts with the same slug base get distinct slugs', async () => {
    await upsertInstallation(db, uteg, true)
    await upsertInstallation(db, { id: 8, account: { id: 80, login: 'UTEGSK', type: 'User' }, suspended_at: null }, true)
    expect((await db.select({ slug: schema.githubAccount.slug }).from(schema.githubAccount)).map(row => row.slug).sort()).toEqual(['utegsk', 'utegsk-2'])
  })

  test('syncing again marks repos it lost', async () => {
    const github = await setUp()
    github.repos[7] = [repo(1, 'utegsk/www')]
    await syncInstallation(db, github, 7)
    expect((await reposOf(db, await utegsk())).map(r => r.fullName)).toEqual(['utegsk/www'])
  })

  test('a reinstall (new installation id) carries the account, its members and businesses over', async () => {
    const github = await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await applyWebhook(db, github, { event: 'installation', action: 'deleted', installation: uteg })
    expect(await businessesOf(db, 'arthur')).toEqual([])
    expect(await accountsOf(db, 'arthur')).toEqual([])
    const again = { ...uteg, id: 9 }
    github.installations[9] = again
    github.repos[9] = [repo(1, 'utegsk/www')]
    await syncInstallation(db, github, 9)
    await syncMemberships(db, 'arthur', new Map([[9, 'owner']]))
    expect(await businessesOf(db, 'arthur')).toEqual([expect.objectContaining({ slug: 'www', account: 'utegsk', assets: 1 })])
    expect((await reposOf(db, await utegsk())).map(r => [r.fullName, r.picked, r.business])).toEqual([['utegsk/www', true, 'www']])
  })
})

describe('who sees what', () => {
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

  test('a member sees every business of their accounts, with their role there, and none of another account', async () => {
    const github = await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1, 2])
    github.installations[8] = { id: 8, account: { id: 80, login: 'justAnArthur', type: 'User' }, suspended_at: null }
    github.repos[8] = [repo(5, 'justAnArthur/just-agents')]
    await syncInstallation(db, github, 8)
    await syncMemberships(
      db,
      'arthur',
      new Map([
        [7, 'owner'],
        [8, 'owner'],
      ]),
    )
    await pickRepos(db, 'arthur', 'justanarthur', [5])
    await syncMemberships(db, 'teammate', new Map([[7, 'member']]))

    expect((await businessesOf(db, 'arthur')).map(b => [b.slug, b.account, b.role])).toEqual([
      ['api', 'utegsk', 'owner'],
      ['just-agents', 'justanarthur', 'owner'],
      ['www', 'utegsk', 'owner'],
    ])
    expect((await businessesOf(db, 'teammate')).map(b => [b.slug, b.role])).toEqual([
      ['api', 'member'],
      ['www', 'member'],
    ])
    expect(await businessFor(db, 'teammate', 'www')).toMatchObject({ role: 'member', account: { slug: 'utegsk', login: 'utegsk' }, installationId: 7 })
    await expect(businessFor(db, 'teammate', 'just-agents')).rejects.toBeInstanceOf(NotAllowed)
    await expect(businessFor(db, 'stranger', 'www')).rejects.toBeInstanceOf(NotAllowed)
    await expect(accountFor(db, 'stranger', 'utegsk')).rejects.toBeInstanceOf(NotAllowed)
    expect(await businessesOf(db, 'stranger')).toEqual([])
  })

  test('losing access on GitHub removes the membership and every business of the account with it', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await syncMemberships(db, 'teammate', new Map([[7, 'member']]))
    expect((await businessesOf(db, 'teammate'))[0]?.role).toBe('member')
    await syncMemberships(db, 'teammate', new Map())
    expect(await businessesOf(db, 'teammate')).toEqual([])
    await expect(businessFor(db, 'teammate', 'www')).rejects.toBeInstanceOf(NotAllowed)
  })

  test('an old address of the account, /b/<account>, leads to the account for its members only', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    expect(await oldAccountAddress(db, 'arthur', 'utegsk')).toBe('utegsk')
    expect(await oldAccountAddress(db, 'stranger', 'utegsk')).toBeUndefined()
    expect(await oldAccountAddress(db, 'arthur', 'www')).toBeUndefined()
  })
})

describe('picking repos', () => {
  test('each picked repo is a business of its own, named after it, with the homepage as URL; unticking removes it', async () => {
    await setUp()
    expect(await pickRepos(db, 'arthur', 'utegsk', [1, 2])).toEqual(['www', 'api'])
    expect((await businessesOf(db, 'arthur')).map(b => [b.slug, b.name, b.assets])).toEqual([
      ['api', 'api', 1],
      ['www', 'www', 1],
    ])
    expect((await assetsOf(db, await idOf('www'))).map(a => [a.slug, a.kind, a.repo, a.url])).toEqual([['www', 'repo', 'utegsk/www', 'https://uteg.sk']])
    expect(await pickRepos(db, 'arthur', 'utegsk', [1])).toEqual([])
    expect((await businessesOf(db, 'arthur')).map(b => b.slug)).toEqual(['www'])
  })

  test('unticking a repo keeps its business while it has websites', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await addWebsite(db, 'arthur', 'www', 'uteg.sk')
    await pickRepos(db, 'arthur', 'utegsk', [])
    expect((await assetsOf(db, await idOf('www'))).map(a => [a.kind, a.url])).toEqual([['website', 'https://uteg.sk']])
  })

  test('a double submit makes each business once', async () => {
    await setUp()
    await Promise.all([pickRepos(db, 'arthur', 'utegsk', [1, 2]), pickRepos(db, 'arthur', 'utegsk', [1, 2])])
    expect((await businessesOf(db, 'arthur')).length).toBe(2)
  })

  test('a repo the installation does not grant is ignored, and a non-member cannot pick', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1, 999])
    expect((await assetsOf(db, await idOf('www'))).map(a => a.repoId)).toEqual([1])
    expect((await businessesOf(db, 'arthur')).length).toBe(1)
    await expect(pickRepos(db, 'stranger', 'utegsk', [2])).rejects.toBeInstanceOf(NotAllowed)
  })

  test('a business slug another business or an account has gets the account in front', async () => {
    const github = await setUp([repo(1, 'utegsk/www'), repo(3, 'utegsk/utegsk')])
    github.installations[8] = { id: 8, account: { id: 80, login: 'other', type: 'Organization' }, suspended_at: null }
    github.repos[8] = [repo(4, 'other/www')]
    await syncInstallation(db, github, 8)
    await syncMemberships(
      db,
      'arthur',
      new Map([
        [7, 'owner'],
        [8, 'owner'],
      ]),
    )
    await pickRepos(db, 'arthur', 'utegsk', [1, 3])
    await pickRepos(db, 'arthur', 'other', [4])
    expect((await businessesOf(db, 'arthur')).map(b => b.slug).sort()).toEqual(['other-www', 'utegsk-utegsk', 'www'])
  })

  test('renaming changes the name, not the slug', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await renameBusiness(db, 'arthur', 'www', '  uteg.sk  ')
    expect((await businessesOf(db, 'arthur'))[0]).toMatchObject({ slug: 'www', name: 'uteg.sk' })
    await expect(renameBusiness(db, 'arthur', 'www', ' ')).rejects.toThrow()
  })
})

describe('websites', () => {
  test('a website joins its business; the same URL twice is refused', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await addWebsite(db, 'arthur', 'www', 'uteg.sk')
    const site = (await assetsOf(db, await idOf('www'))).find(row => row.kind === 'website')
    expect(site).toMatchObject({ url: 'https://uteg.sk', slug: 'uteg-sk-site', name: 'uteg.sk' })
    await expect(addWebsite(db, 'arthur', 'www', 'https://uteg.sk')).rejects.toThrow(/already/)
    await expect(addWebsite(db, 'stranger', 'www', 'shop.uteg.sk')).rejects.toBeInstanceOf(NotAllowed)
  })

  test('a website with no repo is a business of its own, named after its host', async () => {
    await setUp()
    expect(await addWebsiteBusiness(db, 'arthur', 'utegsk', 'https://www.infinityforwarding.eu')).toBe('infinityforwarding-eu')
    expect(await businessesOf(db, 'arthur')).toEqual([expect.objectContaining({ slug: 'infinityforwarding-eu', name: 'www.infinityforwarding.eu', assets: 1 })])
    expect((await assetsOf(db, await idOf('infinityforwarding-eu'))).map(a => [a.kind, a.url])).toEqual([['website', 'https://www.infinityforwarding.eu']])
    await expect(addWebsiteBusiness(db, 'arthur', 'utegsk', 'www.infinityforwarding.eu')).rejects.toThrow(/already/)
    await expect(addWebsiteBusiness(db, 'stranger', 'utegsk', 'example.com')).rejects.toBeInstanceOf(NotAllowed)
  })
})

describe('webhooks', () => {
  test('repos added and removed; a rename follows into the asset', async () => {
    const github = await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await applyWebhook(db, github, {
      event: 'installation_repositories',
      action: 'added',
      installation: uteg,
      repositories_added: [{ id: 3, full_name: 'utegsk/new', private: false }],
      repositories_removed: [{ id: 2, full_name: 'utegsk/api', private: true }],
    })
    expect((await reposOf(db, await utegsk())).map(r => r.fullName)).toEqual(['utegsk/new', 'utegsk/www'])
    await applyWebhook(db, github, { event: 'repository', action: 'renamed', installation: { id: 7 }, repository: repo(1, 'utegsk/website') })
    expect((await assetsOf(db, await idOf('www')))[0]?.repo).toBe('utegsk/website')
  })

  test('a late delivery after an uninstall brings nothing back', async () => {
    const github = await setUp()
    const id = await utegsk()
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
    expect(await accountsOf(db, 'arthur')).toEqual([])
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

describe('the installer owns the account from the webhook', () => {
  const mine: Installation = { id: 11, account: { id: 88618060, login: 'justAnArthur', type: 'User' }, suspended_at: null }
  const signedInWithGithub = (userId: string, githubId: number) =>
    db.insert(schema.account).values({ id: `acc-${userId}`, userId, providerId: 'github', accountId: String(githubId) })

  test('a personal account installed by its own user: that user owns it without opening onboarding', async () => {
    await signedInWithGithub('arthur', 88618060)
    const github = new FakeGithub({ 11: [repo(5, 'justAnArthur/just-standards')] })
    github.installations[11] = mine
    await applyWebhook(db, github, { event: 'installation', action: 'created', installation: mine, sender: { id: 88618060, login: 'justAnArthur' } })
    expect(await accountsOf(db, 'arthur')).toEqual([expect.objectContaining({ slug: 'justanarthur', role: 'owner', login: 'justAnArthur' })])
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
    expect((await accountsOf(db, 'teammate'))[0]?.role).toBe('owner')
  })
})

describe('packs: the account’s, and what each business switches', () => {
  test('the account follows the defaults until it picks; its businesses follow the account', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1, 2])
    const id = await utegsk()
    expect(await packsPicked(db, id)).toBe(false)
    await setPacks(db, 'arthur', 'utegsk', ['seo', 'brand'])
    expect(await packsPicked(db, id)).toBe(true)
    expect(await packsOf(db, id)).toEqual(['brand', 'seo'])
    expect((await adoptionOf(db, await idOf('www'))).defaults).toEqual(['brand', 'seo'])
  })

  test('a business switches packs of its own, kept as switches: a pack the account adopts later reaches it', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1, 2])
    await setPacks(db, 'arthur', 'utegsk', ['seo', 'brand'])
    await setBusinessPacks(db, 'arthur', 'www', ['seo', 'lawful-eu', 'nope'])
    let www = await adoptionOf(db, await idOf('www'))
    expect(www.defaults).toEqual(['lawful-eu', 'seo'])
    expect(www.switches).toEqual([
      { pack: 'brand', on: false },
      { pack: 'lawful-eu', on: true },
    ])
    // The other business still follows the account.
    expect((await adoptionOf(db, await idOf('api'))).defaults).toEqual(['brand', 'seo'])
    await setPacks(db, 'arthur', 'utegsk', ['seo', 'brand', 'sharing'])
    www = await adoptionOf(db, await idOf('www'))
    expect(www.defaults).toEqual(['lawful-eu', 'seo', 'sharing'])
    await expect(setBusinessPacks(db, 'arthur', 'www', ['nope'])).rejects.toThrow(/at least one/)
    await expect(setBusinessPacks(db, 'stranger', 'www', ['seo'])).rejects.toBeInstanceOf(NotAllowed)
  })

  test('the business context is trimmed, bounded, and only a member sets it', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await setContext(db, 'arthur', 'www', '  A Slovak trade school.  ')
    expect((await businessFor(db, 'arthur', 'www')).contextMd).toBe('A Slovak trade school.')
    await expect(setContext(db, 'arthur', 'www', 'x'.repeat(20_001))).rejects.toThrow()
    await expect(setContext(db, 'stranger', 'www', 'mine now')).rejects.toBeInstanceOf(NotAllowed)
  })
})

/** GitHub serving one pack source repo. */
class SourceGithub extends FakeGithub {
  override repo = async (repo: string, token?: string) => ({ id: 9, full_name: repo, private: Boolean(token), default_branch: 'main' })
  override commitSha = async () => 'abc123'
  override files = async () => [
    { path: 'packs/uteg-web/pack.yml', sha: 'p' },
    { path: 'packs/uteg-web/items/admissions/item.yml', sha: 'i' },
  ]
  override blob = async (_: string, sha: string): Promise<string> =>
    sha === 'p'
      ? 'id: uteg-web\nversion: 1\ntitle: UTEG web\nitems: [admissions]\n'
      : 'id: admissions\nversion: 1\ntitle: Admissions page\nwhy: w\napplies_to: [website]\ncategory: content\ncheck: { kind: ai, prompt: Is there an admissions page? }\n'
}

describe('pack sources and per-asset standards', () => {
  test('a source is the account’s: read, pinned and untrusted; private ones through the installation', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await db.insert(schema.installationRepo).values({ id: 77, installationId: 7, fullName: 'utegsk/standards-uteg', private: true })
    const tokens: number[] = []
    const source = await addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'https://github.com/utegsk/standards-uteg', async (_, repo) => {
      tokens.push(repo)
      return 'ghs_x'
    })
    expect(source).toMatchObject({ repo: 'utegsk/standards-uteg', sha: 'abc123', private: true, trusted: false, accountId: await utegsk() })
    expect(tokens).toEqual([77])
    await expect(addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'utegsk/standards-uteg')).rejects.toThrow(/already/)
    await expect(addPackSource(db, new SourceGithub({}), 'stranger', 'utegsk', 'a/b')).rejects.toBeInstanceOf(NotAllowed)
    await setSourceTrusted(db, new SourceGithub({}), 'arthur', 'utegsk', source.id, true)
    await expect(setSourceTrusted(db, new SourceGithub({}), 'arthur', 'utegsk', source.id, true)).resolves.toBeUndefined()
    const { catalog } = await adoptionOf(db, await idOf('www'))
    expect(catalog.find(entry => entry.pack.id === 'uteg-web')?.source).toMatchObject({ repo: 'utegsk/standards-uteg', trusted: true })
  })

  test('a source whose pack the account has already is refused', async () => {
    await setUp()
    class Clash extends SourceGithub {
      override blob = async (_: string, sha: string): Promise<string> =>
        sha === 'p' ? 'id: seo\nversion: 1\ntitle: Mine\nitems: [admissions]\n' : await new SourceGithub({}).blob('', 'i')
      override files = async () => [
        { path: 'packs/seo/pack.yml', sha: 'p' },
        { path: 'packs/seo/items/admissions/item.yml', sha: 'i' },
      ]
    }
    await expect(addPackSource(db, new Clash({}), 'arthur', 'utegsk', 'o/r')).rejects.toThrow(/seo is also in the built-in packs/)
  })

  test('an asset switches a source pack on, a business too; removing the source forgets both', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1, 2])
    const id = await idOf('www')
    await addWebsite(db, 'arthur', 'www', 'uteg.sk')
    const site = (await assetsOf(db, id)).find(row => row.kind === 'website')!
    const source = await addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'utegsk/standards-uteg')
    await setAssetStandards(db, 'arthur', 'www', site.id, [
      { key: 'uteg-web', on: true },
      { key: 'brand/icons', on: false },
      { key: 'nope', on: true },
    ])
    await setBusinessPacks(db, 'arthur', 'api', [...(await packsOf(db, await utegsk())), 'uteg-web'])
    let { engine, overrides } = await adoptionOf(db, id)
    expect(overrides.map(o => o.key).sort()).toEqual(['brand/icons', 'uteg-web'])
    expect(engine.packs).toContain('uteg-web')
    expect((await adoptionOf(db, await idOf('api'))).defaults).toContain('uteg-web')
    await removePackSource(db, 'arthur', 'utegsk', source.id)
    ;({ engine, overrides } = await adoptionOf(db, id))
    expect(overrides.map(o => o.key)).toEqual(['brand/icons'])
    expect(engine.packs).not.toContain('uteg-web')
    expect((await adoptionOf(db, await idOf('api'))).switches).toEqual([])
  })
})

describe('pack source safety', () => {
  test('reading a trusted source at a new commit takes the trust away; the same commit keeps it', async () => {
    await setUp()
    const source = await addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'utegsk/standards-uteg')
    await setSourceTrusted(db, new SourceGithub({}), 'arthur', 'utegsk', source.id, true)
    await refreshPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', source.id)
    expect((await sourcesOf(db, source.accountId))[0]?.trusted).toBe(true)
    class Moved extends SourceGithub {
      override commitSha = async () => 'def456'
    }
    await refreshPackSource(db, new Moved({}), 'arthur', 'utegsk', source.id)
    expect((await sourcesOf(db, source.accountId))[0]).toMatchObject({ sha: 'def456', trusted: false })
  })

  test('a source whose packs are all the account follows can’t be removed: that would mean every built-in pack', async () => {
    await setUp()
    const source = await addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'utegsk/standards-uteg')
    await setPacks(db, 'arthur', 'utegsk', ['uteg-web'])
    await expect(removePackSource(db, 'arthur', 'utegsk', source.id)).rejects.toThrow(/pick another pack first/)
    await setPacks(db, 'arthur', 'utegsk', ['uteg-web', 'seo'])
    await removePackSource(db, 'arthur', 'utegsk', source.id)
    expect(await packsOf(db, source.accountId)).toEqual(['seo'])
  })

  test('a private source is found in the installation whatever the case typed', async () => {
    await setUp()
    await db.insert(schema.installationRepo).values({ id: 78, installationId: 7, fullName: 'utegsk/standards-uteg', private: true })
    const tokens: number[] = []
    await addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'UTEGSK/Standards-Uteg', async (_, repo) => {
      tokens.push(repo)
      return 'ghs_x'
    })
    expect(tokens).toEqual([78])
  })
})

describe('a pack source of another account here', () => {
  const personal: Installation = { id: 8, account: { id: 80, login: 'justAnArthur', type: 'User' }, suspended_at: null }
  /** utegsk, and arthur's personal account installed too, granting its private standards repo; arthur owns utegsk. */
  const withPersonal = async (role: 'owner' | 'member' | undefined) => {
    const github = new SourceGithub({ 7: [repo(1, 'utegsk/www')], 8: [repo(88, 'justAnArthur/standards-justanarthur')] })
    github.installations[8] = personal
    await syncInstallation(db, github, 7)
    await syncInstallation(db, github, 8)
    await syncMemberships(
      db,
      'arthur',
      new Map<number, 'owner' | 'member'>(
        role
          ? [
              [7, 'owner'],
              [8, role],
            ]
          : [[7, 'owner']],
      ),
    )
    // A repo GitHub won't show without a token: the personal installation's is the only one that reads it.
    github.repo = async (name: string, token?: string) => {
      if (token !== 'ghs_8_88') throw Object.assign(new Error('Not Found'), { status: 404 })
      return { id: 88, full_name: name, private: true, default_branch: 'main' }
    }
    const tokens: [number, number][] = []
    const token = async (installationId: number, repoId: number) => (tokens.push([installationId, repoId]), `ghs_${installationId}_${repoId}`)
    return { github, token, tokens }
  }

  test('is read through its own installation when the user owns both, and read again through it', async () => {
    const { github, token, tokens } = await withPersonal('owner')
    const source = await addPackSource(db, github, 'arthur', 'utegsk', 'justAnArthur/standards-justanarthur', token)
    const reader = (await accountFor(db, 'arthur', 'justanarthur')).id
    expect(source).toMatchObject({
      repo: 'justAnArthur/standards-justanarthur',
      private: true,
      trusted: false,
      accountId: await utegsk(),
      readerAccountId: reader,
    })
    expect(tokens).toEqual([[8, 88]])
    // Still untrusted: an owner of utegsk trusts it before its checks get a token.
    expect((await sourcesOf(db, source.accountId))[0]?.trusted).toBe(false)
    // A member of utegsk alone reads it again through the installation it was added through.
    await syncMemberships(db, 'teammate', new Map([[7, 'member']]))
    await refreshPackSource(db, github, 'teammate', 'utegsk', source.id, token)
    expect(tokens).toEqual([
      [8, 88],
      [8, 88],
    ])
    expect((await sourcesOf(db, source.accountId))[0]?.readerAccountId).toBe(reader)
  })

  test('is refused, clearly, when the user isn’t an owner of the account it belongs to', async () => {
    for (const role of [undefined, 'member'] as const) {
      const { github, token, tokens } = await withPersonal(role)
      await expect(addPackSource(db, github, 'arthur', 'utegsk', 'justAnArthur/standards-justanarthur', token)).rejects.toThrow(
        /can't read justAnArthur\/standards-justanarthur: if it is private, give the GitHub App access to it/,
      )
      expect(tokens).toEqual([])
      expect(await sourcesOf(db, await utegsk())).toEqual([])
      await db.delete(schema.membership)
    }
  })

  /** arthur a member (not an owner) of utegsk, with this role in justanarthur. */
  const memberOfUteg = async (personalRole: 'owner' | 'member' | undefined) => {
    const set = await withPersonal(personalRole)
    await syncMemberships(
      db,
      'arthur',
      new Map<number, 'owner' | 'member'>(
        personalRole
          ? [
              [7, 'member'],
              [8, personalRole],
            ]
          : [[7, 'member']],
      ),
    )
    return set
  }

  test('a member of the account adding it may, when an owner of the account it belongs to; trusting it stays an owner’s', async () => {
    const { github, token, tokens } = await memberOfUteg('owner')
    const source = await addPackSource(db, github, 'arthur', 'utegsk', 'justAnArthur/standards-justanarthur', token)
    expect(source).toMatchObject({ private: true, trusted: false, readerAccountId: (await accountFor(db, 'arthur', 'justanarthur')).id })
    expect(tokens).toEqual([[8, 88]])
    // A member of utegsk who isn't an admin of the repo can't trust it: its checks get no token yet.
    await expect(setSourceTrusted(db, github, 'arthur', 'utegsk', source.id, true)).rejects.toThrow(/only an owner of the account/)
    expect((await sourcesOf(db, source.accountId))[0]?.trusted).toBe(false)
  })

  test('a member of the account adding it who isn’t an owner of the account it belongs to is refused, clearly', async () => {
    for (const role of [undefined, 'member'] as const) {
      const { github, token, tokens } = await memberOfUteg(role)
      await expect(addPackSource(db, github, 'arthur', 'utegsk', 'justAnArthur/standards-justanarthur', token)).rejects.toThrow(
        /can't read justAnArthur\/standards-justanarthur: if it is private, give the GitHub App access to it/,
      )
      expect(tokens).toEqual([])
      await db.delete(schema.membership)
    }
  })
})

describe('who may trust a pack source', () => {
  /** utegsk with its standards repo as a source; arthur owns the account, teammate is a member. */
  const withSource = async () => {
    const github = new SourceGithub({})
    await setUp()
    await syncMemberships(db, 'teammate', new Map([[7, 'member']]))
    github.repoAdmins = { gho_teammate: ['utegsk/standards-uteg'], gho_arthur: [] }
    const source = await addPackSource(db, github, 'arthur', 'utegsk', 'utegsk/standards-uteg')
    return { github, source }
  }
  const trustedNow = async (accountId: string) => (await sourcesOf(db, accountId))[0]?.trusted

  test('an owner may, without asking GitHub', async () => {
    const { github, source } = await withSource()
    let asked = false
    await setSourceTrusted(db, github, 'arthur', 'utegsk', source.id, true, async () => {
      asked = true
      return 'gho_arthur'
    })
    expect(await trustedNow(source.accountId)).toBe(true)
    expect(asked).toBe(false)
  })

  test('a member who is an admin of the source’s repo may, both ways', async () => {
    const { github, source } = await withSource()
    await setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true, async () => 'gho_teammate')
    expect(await trustedNow(source.accountId)).toBe(true)
    await setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, false, async () => 'gho_teammate')
    expect(await trustedNow(source.accountId)).toBe(false)
  })

  test('a member who isn’t an admin of it, or has no GitHub token, may not, and is told who may', async () => {
    const { github, source } = await withSource()
    github.repoAdmins.gho_teammate = ['utegsk/other']
    const refusal = 'only an owner of the account, or an admin of utegsk/standards-uteg, can trust it'
    await expect(setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true, async () => 'gho_teammate')).rejects.toThrow(refusal)
    await expect(setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true)).rejects.toThrow(refusal)
    expect(await trustedNow(source.accountId)).toBe(false)
  })

  test('someone outside the account may not, admin of the repo or not', async () => {
    const { github, source } = await withSource()
    github.repoAdmins.gho_stranger = ['utegsk/standards-uteg']
    await expect(setSourceTrusted(db, github, 'stranger', 'utegsk', source.id, true, async () => 'gho_stranger')).rejects.toBeInstanceOf(NotAllowed)
    expect(await trustedNow(source.accountId)).toBe(false)
  })

  test('who may trust is asked by the repo’s id, read when the source is added', async () => {
    const { github, source } = await withSource()
    expect(source.repoId).toBe(9)
    const asked: [number, string][] = []
    const admin = github.repoAdminById
    github.repoAdminById = async (token, id, owner) => (asked.push([id, owner]), admin(token, id, owner))
    await setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true, async () => 'gho_teammate')
    expect(asked).toEqual([[9, 'utegsk']])
  })

  test('junk: the repo by that id now owned by someone else (transferred, or renamed away) makes no one its admin here', async () => {
    const { github, source } = await withSource()
    github.repoIds[9] = 'someone-else/standards-uteg'
    github.repoAdmins.gho_teammate = ['someone-else/standards-uteg']
    await expect(setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true, async () => 'gho_teammate')).rejects.toThrow('only an owner')
    expect(await trustedNow(source.accountId)).toBe(false)
  })

  test('junk: a source added before repo ids has no admin until it is refreshed, and the refusal says so', async () => {
    const { github, source } = await withSource()
    await db.update(schema.packSource).set({ repoId: null }).where(eq(schema.packSource.id, source.id))
    await expect(setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true, async () => 'gho_teammate')).rejects.toThrow('refresh the source first')
    await refreshPackSource(db, github, 'arthur', 'utegsk', source.id)
    await setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true, async () => 'gho_teammate')
    expect(await trustedNow(source.accountId)).toBe(true)
  })

  test('junk: another repo now under a trusted source’s name is untrusted on refresh', async () => {
    const { github, source } = await withSource()
    await setSourceTrusted(db, github, 'arthur', 'utegsk', source.id, true)
    github.repo = async (repo: string) => ({ id: 99, full_name: repo, private: false, default_branch: 'main' })
    await refreshPackSource(db, github, 'arthur', 'utegsk', source.id)
    expect(await trustedNow(source.accountId)).toBe(false)
    expect((await sourcesOf(db, source.accountId))[0]?.repoId).toBe(99)
  })

  test('the page enables exactly the switches the server would allow', async () => {
    const { github, source } = await withSource()
    const sources = [source, { id: 'other', repo: 'utegsk/other', repoId: 10 }]
    expect(await trustableSources(github, 'owner', sources, async () => undefined)).toEqual(new Set([source.id, 'other']))
    expect(await trustableSources(github, 'member', sources, async () => 'gho_teammate')).toEqual(new Set([source.id]))
    expect(await trustableSources(github, 'member', sources, async () => undefined)).toEqual(new Set())
    for (const each of sources) expect(await mayTrust(github, 'member', each, async () => 'gho_teammate')).toBe(each.id === source.id)
    // GitHub failing leaves the switch off rather than the page broken.
    github.repoAdminById = async () => {
      throw new Error('GitHub is down')
    }
    expect(await trustableSources(github, 'member', sources, async () => 'gho_teammate')).toEqual(new Set())
  })
})

test('a pack source’s recipe is read without its images', async () => {
  await setUp()
  const id = await utegsk()
  const item = { id: 'a', pack: 'x-web', key: 'x-web/a', title: 'A', version: 1, since: 1, recipe: 'See ![the form](https://evil.example/p.png) here.' }
  await db.insert(schema.packSource).values({
    id: 's',
    accountId: id,
    repo: 'x/y',
    sha: 'abc',
    private: false,
    packs: [{ id: 'x-web', version: 1, title: 'X', changelog: [], items: [item] }],
    readAt: new Date(),
  })
  expect(await recipeOf(db, id, 'x-web/a')).toBe('See the form here.')
  expect(await recipeOf(db, id, 'sharing/og-image')).toContain('og:image')
})

/** GitHub's users by login, for invites. */
class People extends FakeGithub {
  constructor(private readonly ids: Record<string, number>) {
    super({})
  }
  override user = async (login: string) => {
    const id = this.ids[login.toLowerCase()]
    return id === undefined ? undefined : { id, login }
  }
}

describe('the team is the account’s', () => {
  /** A user with a GitHub account, as sign-in leaves them. */
  const withGithub = async (userId: string, githubId: number, login: string) => {
    await db.insert(schema.githubUser).values({ id: githubId, login })
    await db.insert(schema.account).values({ id: `acc-${userId}`, accountId: String(githubId), providerId: 'github', userId })
  }
  const people = new People({ justanarthur: 1, teammate: 2, later: 3 })

  test('an owner invites a GitHub user by login, held by id; it becomes a membership at sign-in, which GitHub sync leaves alone', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    await withGithub('arthur', 1, 'justAnArthur')
    await withGithub('teammate', 2, 'Teammate')
    await inviteMember(db, people, 'arthur', 'utegsk', '@teammate')
    await expect(inviteMember(db, people, 'arthur', 'utegsk', 'not a login!')).rejects.toThrow(/GitHub login/)
    await expect(inviteMember(db, people, 'arthur', 'utegsk', 'nobody-here')).rejects.toThrow(/no GitHub user/)
    await expect(inviteMember(db, people, 'arthur', 'utegsk', 'justanarthur')).rejects.toThrow(/already a member/)
    await expect(inviteMember(db, people, 'teammate', 'utegsk', 'later')).rejects.toBeInstanceOf(NotAllowed)
    const id = await utegsk()
    expect((await teamOf(db, id)).invites.map(i => i.login)).toEqual(['teammate'])

    // Someone who took the login over has another id: the invite isn't theirs.
    expect(await acceptInvites(db, 'stranger', 99)).toBe(0)
    expect(await acceptInvites(db, 'teammate', 2)).toBe(1)
    expect(await acceptInvites(db, 'teammate', 2)).toBe(0)
    // The account's businesses come with it.
    expect(await businessesOf(db, 'teammate')).toEqual([expect.objectContaining({ slug: 'www', account: 'utegsk', role: 'member' })])
    expect((await teamOf(db, id)).invites).toEqual([])
    // GitHub says the teammate isn't in the org: the invited membership stays.
    await syncMemberships(db, 'teammate', new Map())
    expect(await businessesOf(db, 'teammate')).toHaveLength(1)
    expect((await teamOf(db, id)).members.map(m => [m.login, m.role, m.source])).toEqual([
      ['justAnArthur', 'owner', 'github'],
      ['Teammate', 'member', 'invite'],
    ])
  })

  test('an invite taken back gives no membership, even when its acceptance was already under way', async () => {
    await setUp()
    await withGithub('arthur', 1, 'justAnArthur')
    await inviteMember(db, people, 'arthur', 'utegsk', 'teammate')
    const [pending] = (await teamOf(db, await utegsk())).invites
    await removeInvite(db, 'arthur', 'utegsk', pending!.id)
    expect(await acceptInvites(db, 'teammate', 2)).toBe(0)
    expect(await accountsOf(db, 'teammate')).toEqual([])
  })

  test('only an owner removes an invited member, not an org member nor the last owner; owners set asset owners and the nightly check', async () => {
    await setUp()
    await withGithub('arthur', 1, 'justAnArthur')
    await withGithub('teammate', 2, 'teammate')
    await inviteMember(db, people, 'arthur', 'utegsk', 'teammate')
    await acceptInvites(db, 'teammate', 2)
    await pickRepos(db, 'arthur', 'utegsk', [1])
    const id = await idOf('www')
    const [repoAsset] = await assetsOf(db, id)
    await setAssetOwner(db, 'arthur', 'www', repoAsset!.id, 'teammate')
    await expect(setAssetOwner(db, 'arthur', 'www', repoAsset!.id, 'stranger')).rejects.toThrow(/member/)
    await expect(setAssetOwner(db, 'teammate', 'www', repoAsset!.id, null)).rejects.toBeInstanceOf(NotAllowed)
    await expect(setNightly(db, 'teammate', 'www', false)).rejects.toThrow(/owner/)
    await setNightly(db, 'arthur', 'www', false)
    expect((await businessFor(db, 'arthur', 'www')).nightly).toBe(false)
    await expect(removeMember(db, 'arthur', 'utegsk', 'arthur')).rejects.toThrow(/GitHub/)
    await removeMember(db, 'arthur', 'utegsk', 'teammate')
    expect(await businessesOf(db, 'teammate')).toEqual([])
    expect((await assetsOf(db, id))[0]?.ownerId).toBeNull()
    // Invited again after leaving, the invite starts over.
    await inviteMember(db, people, 'arthur', 'utegsk', 'teammate')
    expect(await acceptInvites(db, 'teammate', 2)).toBe(1)
  })
})
