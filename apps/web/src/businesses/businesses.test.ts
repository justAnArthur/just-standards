import { beforeEach, describe, expect, test } from 'bun:test'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { GithubApi, type Installation, type Repo } from '../github/index.ts'
import { applyWebhook, assetsOf, businessesOf, businessFor, joinReachable, NotAllowed, pickRepos, renameBusiness, reposOf, syncInstallation } from './index.ts'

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

/** GitHub as a fixed set of installations and repos. */
class FakeGithub extends GithubApi {
  constructor(public repos: Record<number, Repo[]>) {
    super('http://unused')
  }
  override installation = async (id: number) => ({ ...uteg, id })
  override installationRepos = async (id: number) => this.repos[id] ?? []
}

let db: Db
const users = ['arthur', 'teammate', 'stranger']
beforeEach(async () => {
  db = await memoryDb()
  for (const id of users) await db.insert(schema.user).values({ id, name: id, email: `${id}@example.com` })
})

const setUp = async (repos = [repo(1, 'utegsk/www', { homepage: 'https://uteg.sk' }), repo(2, 'utegsk/api')]) => {
  const github = new FakeGithub({ 7: repos })
  await syncInstallation(db, github, 7)
  await joinReachable(db, 'arthur', [uteg])
  return github
}

describe('installations become businesses', () => {
  test('one business per installation, named and slugged after the account', async () => {
    await setUp()
    const [only] = await businessesOf(db, 'arthur')
    expect(only).toMatchObject({ slug: 'utegsk', name: 'utegsk', account: 'utegsk', role: 'owner', assets: 0 })
  })

  test('syncing again keeps the one business and marks repos it lost', async () => {
    const github = await setUp()
    github.repos[7] = [repo(1, 'utegsk/www')]
    await syncInstallation(db, github, 7)
    expect((await businessesOf(db, 'arthur')).length).toBe(1)
    const { id } = await businessFor(db, 'arthur', 'utegsk')
    expect((await reposOf(db, id)).map(r => r.fullName)).toEqual(['utegsk/www'])
  })

  test('the first member owns it; the next who reaches the installation is a member; others see nothing', async () => {
    await setUp()
    await joinReachable(db, 'teammate', [uteg])
    expect((await businessesOf(db, 'teammate'))[0]?.role).toBe('member')
    expect(await businessesOf(db, 'stranger')).toEqual([])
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
    expect((await reposOf(db, id)).map(r => [r.fullName, r.picked])).toEqual([
      ['utegsk/api', false],
      ['utegsk/www', true],
    ])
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
  test('repos added and removed; a rename follows into the asset; an uninstall removes every repo', async () => {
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

    await applyWebhook(db, github, { event: 'installation', action: 'deleted', installation: uteg })
    expect(await reposOf(db, id)).toEqual([])
    expect((await businessesOf(db, 'arthur')).length).toBe(1)
  })

  test('a new installation creates its business', async () => {
    const github = new FakeGithub({ 7: [repo(1, 'utegsk/www')] })
    await applyWebhook(db, github, { event: 'installation', action: 'created', installation: uteg })
    await joinReachable(db, 'arthur', [uteg])
    expect((await businessesOf(db, 'arthur')).map(b => b.slug)).toEqual(['utegsk'])
  })
})
