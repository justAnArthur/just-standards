import { beforeEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { GithubApi, type Installation, type Repo } from '../github/index.ts'
import {
  acceptInvites,
  addPackSource,
  addWebsite,
  adoptionOf,
  applyWebhook,
  assetsOf,
  businessesOf,
  businessFor,
  firstDelivery,
  inviteMember,
  mayTrust,
  NotAllowed,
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
  /** The repos each user token is an admin of. */
  repoAdmins: Record<string, string[]> = {}
  constructor(public repos: Record<number, Repo[]>) {
    super('http://unused')
  }
  override installation = async (id: number) => this.installations[id] ?? { ...uteg, id }
  override installationRepos = async (id: number) => this.repos[id] ?? []
  override orgMembership = async (token: string, _org: string) => this.memberships[token]
  override repoAdmin = async (token: string, repo: string) => (this.repoAdmins[token] ?? []).includes(repo)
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
    await setPacks(db, 'arthur', 'utegsk', ['seo'])
    expect(await packsPicked(db, id)).toBe(true)
    expect(await packsOf(db, id)).toEqual(['seo'])
  })

  test('the business context is trimmed, bounded, and only a member sets it', async () => {
    await setUp()
    await setContext(db, 'arthur', 'utegsk', '  A Slovak trade school.  ')
    expect((await businessFor(db, 'arthur', 'utegsk')).contextMd).toBe('A Slovak trade school.')
    await expect(setContext(db, 'arthur', 'utegsk', 'x'.repeat(20_001))).rejects.toThrow()
    await expect(setContext(db, 'stranger', 'utegsk', 'mine now')).rejects.toBeInstanceOf(NotAllowed)
  })
})

describe('websites per repo', () => {
  test('a website is the site of one of the business’s repos; the same URL twice is refused', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    const [repoAsset] = await assetsOf(db, (await businessFor(db, 'arthur', 'utegsk')).id)
    await addWebsite(db, 'arthur', 'utegsk', 'uteg.sk', repoAsset!.id)
    const site = (await assetsOf(db, (await businessFor(db, 'arthur', 'utegsk')).id)).find(row => row.kind === 'website')
    expect(site).toMatchObject({ url: 'https://uteg.sk', parentId: repoAsset!.id })
    await expect(addWebsite(db, 'arthur', 'utegsk', 'https://uteg.sk')).rejects.toThrow(/already/)
    await expect(addWebsite(db, 'arthur', 'utegsk', 'shop.uteg.sk', site!.id)).rejects.toThrow(/repos/)
    // Removing the repo removes its site.
    await pickRepos(db, 'arthur', 'utegsk', [])
    expect(await assetsOf(db, (await businessFor(db, 'arthur', 'utegsk')).id)).toEqual([])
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
      : 'id: admissions\nversion: 1\ntitle: Admissions page\nwhy: w\napplies_to: [website]\ncategory: content\ncheck: { kind: ai }\n'
}

describe('pack sources and per-asset standards', () => {
  test('a source is read, pinned and untrusted; private ones through the installation', async () => {
    await setUp()
    await db.insert(schema.installationRepo).values({ id: 77, installationId: 7, fullName: 'utegsk/standards-uteg', private: true })
    const tokens: number[] = []
    const source = await addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'https://github.com/utegsk/standards-uteg', async (_, repo) => {
      tokens.push(repo)
      return 'ghs_x'
    })
    expect(source).toMatchObject({ repo: 'utegsk/standards-uteg', sha: 'abc123', private: true, trusted: false })
    expect(tokens).toEqual([77])
    await expect(addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'utegsk/standards-uteg')).rejects.toThrow(/already/)
    await expect(addPackSource(db, new SourceGithub({}), 'stranger', 'utegsk', 'a/b')).rejects.toBeInstanceOf(NotAllowed)
    await setSourceTrusted(db, new SourceGithub({}), 'arthur', 'utegsk', source.id, true)
    await expect(setSourceTrusted(db, new SourceGithub({}), 'arthur', 'utegsk', source.id, true)).resolves.toBeUndefined()
    const { catalog } = await adoptionOf(db, (await businessFor(db, 'arthur', 'utegsk')).id)
    expect(catalog.find(entry => entry.pack.id === 'uteg-web')?.source).toMatchObject({ repo: 'utegsk/standards-uteg', trusted: true })
  })

  test('a source whose pack the business has already is refused', async () => {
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

  test('an asset switches a source pack on, and removing the source forgets it', async () => {
    await setUp()
    await pickRepos(db, 'arthur', 'utegsk', [1])
    const id = (await businessFor(db, 'arthur', 'utegsk')).id
    const [repoAsset] = await assetsOf(db, id)
    await addWebsite(db, 'arthur', 'utegsk', 'uteg.sk', repoAsset!.id)
    const site = (await assetsOf(db, id)).find(row => row.kind === 'website')!
    const source = await addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'utegsk/standards-uteg')
    await setAssetStandards(db, 'arthur', 'utegsk', site.id, [
      { key: 'uteg-web', on: true },
      { key: 'brand/icons', on: false },
      { key: 'nope', on: true },
    ])
    let { engine, overrides } = await adoptionOf(db, id)
    expect(overrides.map(o => o.key).sort()).toEqual(['brand/icons', 'uteg-web'])
    expect(engine.packs).toContain('uteg-web')
    await removePackSource(db, 'arthur', 'utegsk', source.id)
    ;({ engine, overrides } = await adoptionOf(db, id))
    expect(overrides.map(o => o.key)).toEqual(['brand/icons'])
    expect(engine.packs).not.toContain('uteg-web')
  })
})

describe('pack source safety', () => {
  test('reading a trusted source at a new commit takes the trust away; the same commit keeps it', async () => {
    await setUp()
    const source = await addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'utegsk/standards-uteg')
    await setSourceTrusted(db, new SourceGithub({}), 'arthur', 'utegsk', source.id, true)
    await refreshPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', source.id)
    expect((await sourcesOf(db, source.businessId))[0]?.trusted).toBe(true)
    class Moved extends SourceGithub {
      override commitSha = async () => 'def456'
    }
    await refreshPackSource(db, new Moved({}), 'arthur', 'utegsk', source.id)
    expect((await sourcesOf(db, source.businessId))[0]).toMatchObject({ sha: 'def456', trusted: false })
  })

  test('a source whose packs are all the business follows can’t be removed: that would mean every built-in pack', async () => {
    await setUp()
    const source = await addPackSource(db, new SourceGithub({}), 'arthur', 'utegsk', 'utegsk/standards-uteg')
    await setPacks(db, 'arthur', 'utegsk', ['uteg-web'])
    await expect(removePackSource(db, 'arthur', 'utegsk', source.id)).rejects.toThrow(/pick another pack first/)
    await setPacks(db, 'arthur', 'utegsk', ['uteg-web', 'seo'])
    await removePackSource(db, 'arthur', 'utegsk', source.id)
    expect(await packsOf(db, source.businessId)).toEqual(['seo'])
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

describe('who may trust a pack source', () => {
  /** utegsk with its standards repo as a source; arthur owns the business, teammate is a member. */
  const withSource = async () => {
    const github = new SourceGithub({})
    await setUp()
    await syncMemberships(db, 'teammate', new Map([[7, 'member']]))
    github.repoAdmins = { gho_teammate: ['utegsk/standards-uteg'], gho_arthur: [] }
    const source = await addPackSource(db, github, 'arthur', 'utegsk', 'utegsk/standards-uteg')
    return { github, source }
  }
  const trustedNow = async (businessId: string) => (await sourcesOf(db, businessId))[0]?.trusted

  test('an owner may, without asking GitHub', async () => {
    const { github, source } = await withSource()
    let asked = false
    await setSourceTrusted(db, github, 'arthur', 'utegsk', source.id, true, async () => {
      asked = true
      return 'gho_arthur'
    })
    expect(await trustedNow(source.businessId)).toBe(true)
    expect(asked).toBe(false)
  })

  test('a member who is an admin of the source’s repo may, both ways', async () => {
    const { github, source } = await withSource()
    await setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true, async () => 'gho_teammate')
    expect(await trustedNow(source.businessId)).toBe(true)
    await setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, false, async () => 'gho_teammate')
    expect(await trustedNow(source.businessId)).toBe(false)
  })

  test('a member who isn’t an admin of it, or has no GitHub token, may not, and is told who may', async () => {
    const { github, source } = await withSource()
    github.repoAdmins.gho_teammate = ['utegsk/other']
    const refusal = 'only an owner of the business, or an admin of utegsk/standards-uteg, can trust it'
    await expect(setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true, async () => 'gho_teammate')).rejects.toThrow(refusal)
    await expect(setSourceTrusted(db, github, 'teammate', 'utegsk', source.id, true)).rejects.toThrow(refusal)
    expect(await trustedNow(source.businessId)).toBe(false)
  })

  test('someone outside the business may not, admin of the repo or not', async () => {
    const { github, source } = await withSource()
    github.repoAdmins.gho_stranger = ['utegsk/standards-uteg']
    await expect(setSourceTrusted(db, github, 'stranger', 'utegsk', source.id, true, async () => 'gho_stranger')).rejects.toBeInstanceOf(NotAllowed)
    expect(await trustedNow(source.businessId)).toBe(false)
  })

  test('the page enables exactly the switches the server would allow', async () => {
    const { github, source } = await withSource()
    const sources = [source, { id: 'other', repo: 'utegsk/other' }]
    expect(await trustableSources(github, 'owner', sources, async () => undefined)).toEqual(new Set([source.id, 'other']))
    expect(await trustableSources(github, 'member', sources, async () => 'gho_teammate')).toEqual(new Set([source.id]))
    expect(await trustableSources(github, 'member', sources, async () => undefined)).toEqual(new Set())
    for (const { id, repo } of sources) expect(await mayTrust(github, 'member', repo, async () => 'gho_teammate')).toBe(id === source.id)
    // GitHub failing leaves the switch off rather than the page broken.
    github.repoAdmin = async () => {
      throw new Error('GitHub is down')
    }
    expect(await trustableSources(github, 'member', sources, async () => 'gho_teammate')).toEqual(new Set())
  })
})

test('a pack source’s recipe is read without its images', async () => {
  db = await memoryDb()
  for (const id of ['arthur']) await db.insert(schema.user).values({ id, name: id, email: `${id}@example.com` })
  await setUp()
  const id = (await businessFor(db, 'arthur', 'utegsk')).id
  const item = { id: 'a', pack: 'x-web', key: 'x-web/a', title: 'A', version: 1, since: 1, recipe: 'See ![the form](https://evil.example/p.png) here.' }
  await db.insert(schema.packSource).values({
    id: 's',
    businessId: id,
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

describe('the team', () => {
  /** A user with a GitHub account, as sign-in leaves them. */
  const withGithub = async (userId: string, githubId: number, login: string) => {
    await db.insert(schema.githubUser).values({ id: githubId, login })
    await db.insert(schema.account).values({ id: `acc-${userId}`, accountId: String(githubId), providerId: 'github', userId })
  }
  const people = new People({ justanarthur: 1, teammate: 2, later: 3 })

  test('an owner invites a GitHub user by login, held by id; it becomes a membership at sign-in, which GitHub sync leaves alone', async () => {
    await setUp()
    await withGithub('arthur', 1, 'justAnArthur')
    await withGithub('teammate', 2, 'Teammate')
    await inviteMember(db, people, 'arthur', 'utegsk', '@teammate')
    await expect(inviteMember(db, people, 'arthur', 'utegsk', 'not a login!')).rejects.toThrow(/GitHub login/)
    await expect(inviteMember(db, people, 'arthur', 'utegsk', 'nobody-here')).rejects.toThrow(/no GitHub user/)
    await expect(inviteMember(db, people, 'arthur', 'utegsk', 'justanarthur')).rejects.toThrow(/already a member/)
    await expect(inviteMember(db, people, 'teammate', 'utegsk', 'later')).rejects.toBeInstanceOf(NotAllowed)
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    expect((await teamOf(db, id)).invites.map(i => i.login)).toEqual(['teammate'])

    // Someone who took the login over has another id: the invite isn't theirs.
    expect(await acceptInvites(db, 'stranger', 99)).toBe(0)
    expect(await acceptInvites(db, 'teammate', 2)).toBe(1)
    expect(await acceptInvites(db, 'teammate', 2)).toBe(0)
    expect(await businessesOf(db, 'teammate')).toEqual([expect.objectContaining({ slug: 'utegsk', role: 'member' })])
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
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    const [pending] = (await teamOf(db, id)).invites
    await removeInvite(db, 'arthur', 'utegsk', pending!.id)
    expect(await acceptInvites(db, 'teammate', 2)).toBe(0)
    expect(await businessesOf(db, 'teammate')).toEqual([])
  })

  test('only an owner removes an invited member, not an org member nor the last owner; owners set asset owners and the nightly check', async () => {
    await setUp()
    await withGithub('arthur', 1, 'justAnArthur')
    await withGithub('teammate', 2, 'teammate')
    await inviteMember(db, people, 'arthur', 'utegsk', 'teammate')
    await acceptInvites(db, 'teammate', 2)
    await pickRepos(db, 'arthur', 'utegsk', [1])
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    const [repoAsset] = await assetsOf(db, id)
    await setAssetOwner(db, 'arthur', 'utegsk', repoAsset!.id, 'teammate')
    await expect(setAssetOwner(db, 'arthur', 'utegsk', repoAsset!.id, 'stranger')).rejects.toThrow(/member/)
    await expect(setAssetOwner(db, 'teammate', 'utegsk', repoAsset!.id, null)).rejects.toBeInstanceOf(NotAllowed)
    await expect(setNightly(db, 'teammate', 'utegsk', false)).rejects.toThrow(/owner/)
    await setNightly(db, 'arthur', 'utegsk', false)
    await expect(removeMember(db, 'arthur', 'utegsk', 'arthur')).rejects.toThrow(/GitHub/)
    await removeMember(db, 'arthur', 'utegsk', 'teammate')
    expect(await businessesOf(db, 'teammate')).toEqual([])
    expect((await assetsOf(db, id))[0]?.ownerId).toBeNull()
    // Invited again after leaving, the invite starts over.
    await inviteMember(db, people, 'arthur', 'utegsk', 'teammate')
    expect(await acceptInvites(db, 'teammate', 2)).toBe(1)
  })
})
