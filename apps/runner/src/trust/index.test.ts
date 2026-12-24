import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type FakeRepo, fakeGithub, marks, sha } from '../testing/fixtures.ts'
import { type Admitted, commitOf, gate, type Known, readTrusted, trustPack, trustRepo, untrust, type Wanted } from './index.ts'
import type { Refusal } from '../api/index.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})
const folder = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runner-trust-'))
  dirs.push(dir)
  return dir
}

const SITE: FakeRepo = { id: 1, owner: 10, repo: 'acme/site', main: [sha('1'), sha('2')] }
const PACKS: FakeRepo = { id: 2, owner: 10, repo: 'acme/packs', main: [sha('3')] }
const site = (repo = 'acme/site'): Wanted => ({ kind: 'repo', repo })

/** Marked as they were, asked about as GitHub has them now: why each isn't let in, or `in`. */
async function asked(
  now: FakeRepo[],
  wanted: Wanted[],
  marked: [FakeRepo[], FakeRepo[]?] = [[SITE]],
): Promise<Partial<Refusal> & { why?: string[]; admitted?: Admitted }> {
  const dir = await folder()
  await marks(dir, ...marked)
  const answer = await gate(dir, fakeGithub(now).fetch).admit(wanted)
  return 'refusal' in answer ? { ...answer.refusal, why: answer.refusal.repos.map(one => one.why) } : { admitted: answer.admitted }
}

describe('a mark is of the repo GitHub knows, whatever it is called', () => {
  test('nothing is marked to begin with', async () => {
    const answer = await gate(await folder(), fakeGithub([SITE]).fetch).admit([site()])
    expect(answer).toMatchObject({ refusal: { reason: 'untrusted', repos: [{ repo: 'acme/site', why: 'not-marked' }] } })
  })
  test('a rename keeps it, under the old name and the new one', async () => {
    const renamed = { ...SITE, repo: 'acme/web', was: ['acme/site'] }
    for (const name of ['acme/site', 'Acme/Web']) {
      const { admitted } = await asked([renamed], [site(name)])
      expect(admitted!.repos.get(name.toLowerCase())).toMatchObject({ id: 1, repo: 'acme/web' })
    }
  })
  test('the old name in other hands is another repo', async () => {
    const taken: FakeRepo = { id: 9, owner: 90, repo: 'acme/site', main: [sha('9')] }
    expect((await asked([{ ...SITE, repo: 'acme/web', was: ['acme/site'] }, taken], [site()])).why).toEqual(['not-marked'])
  })
  test('a repo deleted and made again, and a fork, are others too', async () => {
    expect((await asked([{ ...SITE, id: 7 }], [site()])).why).toEqual(['not-marked'])
    expect((await asked([{ id: 8, owner: 80, repo: 'stranger/site', fork: true }], [site('stranger/site')])).why).toEqual(['not-marked'])
  })
  test('a transfer is asked about again: someone else decides what its code is', async () => {
    const { why, message } = await asked([{ ...SITE, owner: 66, repo: 'buyer/site', was: ['acme/site'] }], [site()])
    expect(why).toEqual(['owner-changed'])
    expect(message).toContain('buyer/site has another owner than when you marked it')
  })
})

test("a pack source is marked at a commit: a new one is asked about again, and a repo's mark isn't its packs'", async () => {
  const pack = (commit: string): Wanted => ({ kind: 'pack', repo: 'acme/packs', commit })
  const { admitted } = await asked([PACKS], [pack('3333333')], [[], [PACKS]])
  // the whole commit that was shown, for a short one
  expect(admitted!.packs.get('acme/packs')!.commit).toBe(sha('3'))
  expect((await asked([PACKS], [pack(sha('4'))], [[], [PACKS]])).why).toEqual(['new-commit'])
  expect((await asked([PACKS], [pack(sha('3')), pack(sha('4'))], [[], [PACKS]])).why).toEqual(['new-commit'])
  expect((await asked([PACKS], [pack(sha('3'))], [[PACKS]])).why).toEqual(['not-marked'])
  expect((await asked([PACKS], [site('acme/packs')], [[], [PACKS]])).why).toEqual(['not-marked'])
})

test('GitHub not knowing is no yes: the refusal says it may be worth another try, unless something is unmarked', async () => {
  expect(await asked([], [site()])).toMatchObject({ reason: 'unverified', why: ['unknown'] })
  expect(await asked([PACKS], [site(), site('acme/packs')])).toMatchObject({ reason: 'untrusted', why: ['unknown', 'not-marked'] })
  const dir = await folder()
  await marks(dir, [SITE])
  const down = gate(dir, () => Promise.reject(new Error('offline')))
  expect(await down.admit([site()])).toMatchObject({ refusal: { reason: 'unverified' } })
  // a name that would lead the question elsewhere is no name
  for (const name of ['../../user', 'acme/..', 'acme/site/../../user', 'acme']) {
    const github = fakeGithub([SITE])
    expect(await gate(dir, github.fetch).admit([site(name)])).toMatchObject({ refusal: { reason: 'unverified' } })
    expect(github.asked).toEqual([])
  }
})

test('a private repo is asked for with each sign-in there is', async () => {
  const dir = await folder()
  await marks(dir, [SITE])
  const { fetch } = fakeGithub([{ ...SITE, token: 'mine' }])
  expect(await gate(dir, fetch).admit([{ ...site(), tokens: ['of-the-run', undefined, 'mine'] }])).toHaveProperty('admitted')
  expect(await gate(dir, fetch).admit([{ ...site(), tokens: ['of-the-run'] }])).toMatchObject({ refusal: { reason: 'unverified' } })
})

test("a commit is the repo's own when its default branch has it: not a fork's pull request, nor one GitHub never saw", async () => {
  const repo: Known = { id: 1, owner: 10, repo: 'acme/site', defaultBranch: 'main', fork: false }
  const dir = await folder()
  await marks(dir, [SITE])
  const { stands } = gate(dir, fakeGithub([{ ...SITE, others: [sha('f')] }]).fetch)
  const owns = async (...asked: Parameters<typeof stands>) => (await stands(...asked)) === undefined
  expect(await owns(repo, sha('2'), [])).toBe(true)
  expect(await owns(repo, sha('1'), [])).toBe(true)
  for (const commit of [sha('f'), sha('e'), '', 'main', sha('2').slice(0, 12)]) expect([commit, await owns(repo, commit, [])]).toEqual([commit, false])
})

test('the marks are in a file of their own only this user reads; a damaged one trusts nothing and is left as it is', async () => {
  const dir = await folder()
  const repo = (id: number, name: string): Known => ({ id, owner: 10, repo: name, defaultBranch: 'main', fork: false })
  await trustRepo(dir, repo(1, 'acme/site'), new Date(0))
  await trustRepo(dir, repo(1, 'acme/web'), new Date(0))
  await trustPack(dir, repo(2, 'acme/packs'), sha('3'), new Date(0))
  await trustPack(dir, repo(2, 'acme/packs'), sha('4'), new Date(0))
  expect((await stat(join(dir, 'trusted.json'))).mode & 0o777).toBe(0o600)
  const { repos, packs } = await readTrusted(dir)
  expect(repos.map(one => one.repo)).toEqual(['acme/web'])
  expect(packs.map(one => one.commit)).toEqual([sha('4')])
  expect((await untrust(dir, 'repos', 'ACME/web'))?.id).toBe(1)
  expect(await untrust(dir, 'repos', 'acme/web')).toBeUndefined()
  expect((await readTrusted(dir)).packs).toHaveLength(1)

  const whole = JSON.parse(await readFile(join(dir, 'trusted.json'), 'utf8')) as object
  expect(whole).toHaveProperty('version', 1)
  // of a later version, or saying something this one doesn't know: not read as if it said less
  for (const other of [
    { ...whole, version: 2 },
    { ...whole, only: 'fixes' },
    { repos: [], packs: [] },
  ]) {
    await writeFile(join(dir, 'trusted.json'), JSON.stringify(other))
    await expect(readTrusted(dir)).rejects.toThrow('is damaged')
  }
  await writeFile(join(dir, 'trusted.json'), '{ "repos": "all" }')
  const { fetch } = fakeGithub([SITE])
  expect(await gate(dir, fetch).admit([site()])).toMatchObject({
    refusal: { reason: 'untrusted', message: expect.stringContaining('trusted.json is damaged') },
  })
  await expect(trustRepo(dir, repo(1, 'acme/site'), new Date(0))).rejects.toThrow('is damaged')
})

describe('asked again right before the code runs, by the repo’s number', () => {
  const repo: Known = { id: 1, owner: 10, repo: 'acme/site', defaultBranch: 'main', fork: false }
  test('a name that leads to another repo by then is not asked', async () => {
    const dir = await folder()
    await marks(dir, [SITE])
    // renamed since, and a stranger's repo has its name, with the commit in its main branch
    const stranger: FakeRepo = { id: 9, owner: 90, repo: 'acme/site', main: [sha('9')] }
    const { stands } = gate(dir, fakeGithub([{ ...SITE, repo: 'acme/web' }, stranger]).fetch)
    expect(await stands(repo, sha('9'), [])).toContain("isn't in the main branch of acme/web")
    expect(await stands(repo, sha('2'), [])).toBeUndefined()
  })
  test('a name that changes hands between two questions is not asked either', async () => {
    const dir = await folder()
    await marks(dir, [SITE])
    const github = fakeGithub([SITE])
    const swapped: typeof github.fetch = async (url, init) => {
      const answer = await github.fetch(url, init)
      github.repos.splice(0, 1, { ...SITE, repo: 'acme/web' }, { id: 9, owner: 90, repo: 'acme/site', main: [sha('9')] })
      return answer
    }
    expect(await gate(dir, swapped).stands(repo, sha('9'), [])).toContain("isn't in the main branch")
  })
  test('the owner and the mark are checked too, and GitHub not answering is a no', async () => {
    const dir = await folder()
    await marks(dir, [SITE])
    expect(await gate(dir, fakeGithub([{ ...SITE, owner: 66 }]).fetch).stands(repo, sha('2'), [])).toContain('has another owner')
    expect(await gate(dir, () => Promise.reject(new Error('offline'))).stands(repo, sha('2'), [])).toContain("couldn't tell")
    await marks(dir, [])
    expect(await gate(dir, fakeGithub([SITE]).fetch).stands(repo, sha('2'), [])).toContain("isn't marked any more")
  })
})

test('what a stranger wrote in a commit is shown without characters that rewrite the terminal', async () => {
  const commit = { sha: sha('3'), commit: { message: 'fix\u001b[2K\u001b[1Aok\u202e\nmore', author: { name: 'A\u0007da\r', date: '2026-01-01T00:00:00Z' } } }
  const fetch = async () => Response.json(commit)
  const shown = await commitOf({ id: 2, owner: 10, repo: 'acme/packs', defaultBranch: 'main', fork: false }, sha('3'), { fetch, tokens: [] })
  expect(shown).toMatchObject({ title: 'fix[2K[1Aok', author: 'Ada' })
})
