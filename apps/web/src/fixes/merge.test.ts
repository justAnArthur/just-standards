import { beforeEach, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { GithubError, type GithubPull } from '../github/index.ts'
import { approvalsOf, approveAndMerge, covers, mayApprove, type PullsApi } from './index.ts'

let db: Db
const HEAD = 'a'.repeat(40)

beforeEach(async () => {
  db = await memoryDb()
  for (const id of ['owner', 'member', 'stranger']) await db.insert(schema.user).values({ id, name: id, email: `${id}@example.com` })
  await db.insert(schema.githubInstallation).values({ id: 7, accountId: 1, accountLogin: 'acme', accountType: 'Organization' })
  await db.insert(schema.installationRepo).values({ id: 51, installationId: 7, fullName: 'acme/site', private: true })
  await db.insert(schema.githubAccount).values({ id: 'acct', slug: 'acme', name: 'Acme', installationId: 7 })
  await db.insert(schema.business).values({ id: 'b1', accountId: 'acct', slug: 'acme', name: 'Acme' })
  await db.insert(schema.membership).values([
    { accountId: 'acct', userId: 'owner', role: 'owner' },
    { accountId: 'acct', userId: 'member', role: 'member' },
  ])
  await db.insert(schema.asset).values({ id: 'a1', businessId: 'b1', slug: 'site', kind: 'repo', name: 'acme/site', repo: 'acme/site' })
})

/** A finished run with a PR, reviewed at `reviewed`, ending `outcome`. */
async function run(outcome = 'accepted', reviewed = HEAD, items = ['seo/titles'], startedBy = 'owner', url = 'https://github.com/acme/site/pull/7') {
  const id = `run-${Math.random().toString(36).slice(2)}`
  await db.insert(schema.fixRun).values({
    id,
    businessId: 'b1',
    assetId: 'a1',
    items,
    workerId: 'default',
    preset: {},
    state: 'done',
    startedBy,
    createdAt: new Date(Date.now() - 60_000),
    record: {
      outcome,
      branch: 'standards/site-titles',
      pr: { url, number: 7, state: 'open' },
      reviews: [{ verdict: 'accept', sha: reviewed }],
    },
  })
  return id
}

/** GitHub, played: one open PR at HEAD; `merge` decides how the merge goes. */
function github(
  merge: () => Promise<{ merged: boolean; sha: string; message: string }> = async () => ({ merged: true, sha: 'm'.repeat(40), message: 'Merged' }),
) {
  const calls: { merged: { sha: string; method: string }[]; tokens: unknown[]; deleted: string[] } = { merged: [], tokens: [], deleted: [] }
  const pull: GithubPull = {
    number: 7,
    html_url: 'https://github.com/acme/site/pull/7',
    title: 'fix(seo): titles',
    body: '',
    state: 'open',
    draft: false,
    merged: false,
    mergeable: true,
    mergeable_state: 'clean',
    head: { sha: HEAD, ref: 'standards/site-titles', repo: { full_name: 'acme/site' } },
    base: { ref: 'main' },
    additions: 3,
    deletions: 1,
    changed_files: 1,
    created_at: new Date(Date.now() + 1000).toISOString(),
  }
  const api: PullsApi = {
    installationToken: async (_id, narrow) => (calls.tokens.push(narrow), 'ghs_x'),
    repo: async () => ({ id: 51, full_name: 'acme/site', private: true, default_branch: 'main' }),
    pull: async () => ({ ...pull }),
    pullFiles: async () => [],
    checkRuns: async () => [],
    mergePull: async (_repo, _n, sha, method) => {
      calls.merged.push({ sha, method })
      const done = await merge()
      pull.merged = true
      return done
    },
    deleteBranch: async (_repo, branch) => void calls.deleted.push(branch),
  }
  return { api, calls, pull }
}

test('who may approve: owners, and members for the items they were allowed', async () => {
  expect(covers('*', 'seo/titles')).toBe(true)
  expect(covers('seo/*', 'seo/titles')).toBe(true)
  expect(covers('seo/*', 'seo-x/titles')).toBe(false)
  expect(covers('seo/titles', 'seo/titles')).toBe(true)
  expect(await mayApprove(db, 'owner', 'b1', ['seo/titles', 'repo/readme'])).toBe(true)
  expect(await mayApprove(db, 'member', 'b1', ['seo/titles'])).toBe(false)
  await db.update(schema.membership).set({ canApprove: ['seo/*'] })
  expect(await mayApprove(db, 'member', 'b1', ['seo/titles'])).toBe(true)
  expect(await mayApprove(db, 'member', 'b1', ['seo/titles', 'repo/readme'])).toBe(false)
  expect(await mayApprove(db, 'stranger', 'b1', ['seo/titles'])).toBe(false)
})

test('approve and merge: the head the review accepted, merged by the App with that head required, once', async () => {
  const id = await run()
  const { api, calls } = github()
  await expect(approveAndMerge(db, api, 'member', 'b1', id, 'squash')).rejects.toThrow(/may not approve/)
  // A member allowed the item still never approves a run they started.
  await db
    .update(schema.membership)
    .set({ canApprove: ['*'] })
    .where(eq(schema.membership.userId, 'member'))
  await expect(approveAndMerge(db, api, 'member', 'b1', await run('accepted', HEAD, ['seo/titles'], 'member'), 'squash')).rejects.toThrow(
    /you started this fix/,
  )
  expect(await approveAndMerge(db, api, 'owner', 'b1', id, 'squash')).toEqual({ sha: 'm'.repeat(40) })
  expect(calls.merged).toEqual([{ sha: HEAD, method: 'squash' }])
  // The merge token asks for write; the read token for nothing more than the repo.
  expect(calls.tokens).toEqual([
    { repositoryIds: [51], permissions: { pull_requests: 'read', checks: 'read' } },
    { repositoryIds: [51], permissions: { contents: 'write', pull_requests: 'write' } },
  ])
  expect(calls.deleted).toEqual(['standards/site-titles'])
  const [row] = await db.select().from(schema.fixRun).where(eq(schema.fixRun.id, id))
  expect((row!.record as { pr: { state: string } }).pr.state).toBe('merged')
  expect(await approvalsOf(db, id)).toEqual([expect.objectContaining({ headSha: HEAD, approvedBy: 'owner', result: 'merged' })])
  await expect(approveAndMerge(db, api, 'owner', 'b1', id, 'squash')).rejects.toThrow(/merged already/)
})

test('refused: commits after the review, no accepted review, a proposal', async () => {
  const { api, calls } = github()
  await expect(approveAndMerge(db, api, 'owner', 'b1', await run('accepted', 'b'.repeat(40)), 'merge')).rejects.toThrow(/after the review/)
  await expect(approveAndMerge(db, api, 'owner', 'b1', await run('unreviewed'), 'merge')).rejects.toThrow(/only accepted fixes/)
  await expect(approveAndMerge(db, api, 'owner', 'b1', await run('rejected'), 'merge')).rejects.toThrow(/rejected/)
  await expect(approveAndMerge(db, api, 'owner', 'b1', await run('proposal'), 'merge')).rejects.toThrow(/nothing to merge/)
  // The record comes from a member's machine: a PR elsewhere, a branch that isn't a fix's, an older PR are refused.
  await expect(
    approveAndMerge(db, api, 'owner', 'b1', await run('accepted', HEAD, ['seo/titles'], 'owner', 'https://github.com/acme/payments/pull/7'), 'merge'),
  ).rejects.toThrow(/asset’s repo/)
  const notFix = github()
  notFix.api.pull = async () => ({ ...notFix.pull, head: { ...notFix.pull.head, ref: 'release' } })
  await expect(approveAndMerge(db, notFix.api, 'owner', 'b1', await run(), 'merge')).rejects.toThrow(/standards\//)
  const old = github()
  old.api.pull = async () => ({ ...old.pull, created_at: '2020-01-01T00:00:00Z' })
  await expect(approveAndMerge(db, old.api, 'owner', 'b1', await run(), 'merge')).rejects.toThrow(/older than the run/)
  const blocked = github()
  blocked.api.pull = async () => ({ ...blocked.pull, mergeable_state: 'blocked' })
  await expect(approveAndMerge(db, blocked.api, 'owner', 'b1', await run(), 'merge')).rejects.toThrow(/branch protection/)
  await expect(approveAndMerge(db, api, 'owner', 'b1', await run(), 'octopus' as 'merge')).rejects.toThrow(/merge, squash or rebase/)
  expect(calls.merged).toEqual([])
})

test('an approval is used once: a merge GitHub turns down spends it; GitHub failing spends nothing', async () => {
  const moved = await run()
  const refused = github(async () => {
    throw new GithubError(409, 'GitHub PUT /merge: 409 {"message":"Head branch was modified. Review and try the merge again."}')
  })
  await expect(approveAndMerge(db, refused.api, 'owner', 'b1', moved, 'squash')).rejects.toThrow(/pushed after this approval/)
  await expect(approveAndMerge(db, refused.api, 'owner', 'b1', moved, 'squash')).rejects.toThrow(/approved once already/)
  expect(refused.calls.merged).toHaveLength(1)

  const flaky = await run()
  let fail = true
  const down = github(async () => {
    if (fail) {
      fail = false
      throw new GithubError(502, 'GitHub PUT /merge: 502 Bad Gateway')
    }
    return { merged: true, sha: 'n'.repeat(40), message: 'Merged' }
  })
  await expect(approveAndMerge(db, down.api, 'owner', 'b1', flaky, 'merge')).rejects.toThrow(/try again/)
  expect(await approvalsOf(db, flaky)).toEqual([])
  expect(await approveAndMerge(db, down.api, 'owner', 'b1', flaky, 'merge')).toEqual({ sha: 'n'.repeat(40) })

  // The App without write access: nothing spent, and the owner is told what to grant.
  const noAccess = github()
  noAccess.api.installationToken = async (_id, narrow) => {
    if (narrow?.permissions?.contents === 'write')
      throw new GithubError(422, 'GitHub POST /access_tokens: 422 {"message":"The permissions requested are not granted to this installation."}')
    return 'ghs_x'
  }
  const third = await run()
  await expect(approveAndMerge(db, noAccess.api, 'owner', 'b1', third, 'merge')).rejects.toThrow(/Contents and Pull requests write/)
  expect(await approvalsOf(db, third)).toEqual([])

  // GitHub won't merge yet (405, a check still running): nothing spent, the same commit can be approved again.
  const fourth = await run()
  let pending = true
  const later = github(async () => {
    if (pending) {
      pending = false
      throw new GithubError(405, 'GitHub PUT /merge: 405 {"message":"Required status check is expected."}')
    }
    return { merged: true, sha: 'p'.repeat(40), message: 'Merged' }
  })
  await expect(approveAndMerge(db, later.api, 'owner', 'b1', fourth, 'merge')).rejects.toThrow(/won’t merge it yet/)
  expect(await approveAndMerge(db, later.api, 'owner', 'b1', fourth, 'merge')).toEqual({ sha: 'p'.repeat(40) })

  // An approval whose merge never came back (the server died) is taken over after a while.
  const stranded = await run()
  await db.insert(schema.approval).values({
    id: 'x',
    runId: stranded,
    repo: 'acme/site',
    pr: 7,
    headSha: HEAD,
    method: 'merge',
    approvedBy: 'owner',
    createdAt: new Date(Date.now() - 60_000),
  })
  await expect(approveAndMerge(db, github().api, 'owner', 'b1', stranded, 'merge')).rejects.toThrow(/approved once already/)
  await db
    .update(schema.approval)
    .set({ createdAt: new Date(Date.now() - 5 * 60_000) })
    .where(eq(schema.approval.id, 'x'))
  expect(await approveAndMerge(db, github().api, 'owner', 'b1', stranded, 'merge')).toEqual({ sha: 'm'.repeat(40) })
})

test('only an owner sets which fixes a member may approve, as pack/item, pack/* or *', async () => {
  const { setCanApprove } = await import('../businesses/index.ts')
  // businessFor wants a live installation the business belongs to: here it has one (id 7).
  await setCanApprove(db, 'owner', 'acme', 'member', ['seo/*', ' website/icons ', '', 'seo/*'])
  const [row] = await db.select().from(schema.membership).where(eq(schema.membership.userId, 'member'))
  expect(row!.canApprove).toEqual(['seo/*', 'website/icons'])
  await expect(setCanApprove(db, 'owner', 'acme', 'member', ['seo'])).rejects.toThrow(/pack\/item/)
  await expect(setCanApprove(db, 'member', 'acme', 'member', ['*'])).rejects.toThrow(/owner/)
})
