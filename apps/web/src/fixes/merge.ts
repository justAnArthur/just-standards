// A fix run's pull request, read and merged by the GitHub App. A merge is a person's approval at the PR's head commit:
// used once, and only for the commit the independent review accepted; GitHub itself refuses the merge once the head
// moved (the merge names the head it expects).
//
// The run's record (its outcome, its reviews, its PR) comes from the machine of the member who started it, so what it
// says is bound to what the app knows on its own before anything is merged: the PR is in the asset's own repo, on a
// `standards/` branch into the default branch, opened during the run; and a member never approves their own run.
import { randomUUID } from 'node:crypto'
import type { MergeMethod, PullRequest } from '@justanarthur/modo-ui-standards'
import { and, eq, isNull, lt, sql } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'
import { GithubError, type GithubApi, type GithubPull } from '../github/index.ts'
import { withoutImages } from '../transcript/index.ts'
import { FixError, repoOfAsset } from './runs.ts'

const { fixRun, approval, asset, business, githubAccount, installationRepo, membership } = schema

/** The GitHub calls a merge makes, so tests can stand in for GitHub. */
export type PullsApi = Pick<GithubApi, 'installationToken' | 'repo' | 'pull' | 'pullFiles' | 'checkRuns' | 'mergePull' | 'deleteBranch'>

export const MERGE_METHODS = ['merge', 'squash', 'rebase'] as const

/** An approval left without a result this long (its merge never came back) may be taken over. */
const STRANDED_MS = 2 * 60_000

interface RunRecord {
  pr?: { url: string; number: number; state: 'open' | 'merged' | 'closed'; draft?: boolean }
  outcome?: 'accepted' | 'unreviewed' | 'rejected' | 'proposal'
  reviews?: { verdict: 'accept' | 'reject' | 'error'; sha?: string }[]
}

/** `owner/name` of a PR URL. */
const repoOf = (url: string) => url.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+$/)?.[1]

/**
 * The run, its record and PR, and how the App reaches the repo. The PR must be in the run's asset's repo (a website's
 * business's), whatever the record says.
 */
async function runPr(db: Db, businessId: string, runId: string) {
  const [found] = await db
    .select({ run: fixRun, asset, installationId: githubAccount.installationId })
    .from(fixRun)
    .innerJoin(business, eq(business.id, fixRun.businessId))
    .innerJoin(githubAccount, eq(githubAccount.id, business.accountId))
    .innerJoin(asset, eq(asset.id, fixRun.assetId))
    .where(and(eq(fixRun.id, runId), eq(fixRun.businessId, businessId)))
  if (!found) throw new FixError('no such run')
  const record = (found.run.record ?? {}) as RunRecord
  const pr = record.pr
  if (!pr || typeof pr.url !== 'string' || !Number.isInteger(pr.number)) throw new FixError('this run opened no pull request')
  const repo = await repoOfAsset(db, found.asset)
  if (!repo || repoOf(pr.url)?.toLowerCase() !== repo.toLowerCase() || !pr.url.endsWith(`/pull/${pr.number}`))
    throw new FixError('its pull request isn’t in the asset’s repo')
  if (!found.installationId) throw new FixError('the GitHub App isn’t installed on this business’s account any more')
  const [granted] = await db
    .select({ id: installationRepo.id })
    .from(installationRepo)
    .where(
      and(
        eq(installationRepo.installationId, found.installationId),
        sql`lower(${installationRepo.fullName}) = ${repo.toLowerCase()}`,
        isNull(installationRepo.removedAt),
      ),
    )
  if (!granted) throw new FixError(`the GitHub App can’t reach ${repo}: grant it the repo in the installation’s settings`)
  return { run: found.run, record, pr, repo, installationId: found.installationId, repoId: granted.id }
}

/** A token that reads one repo's pull requests, and its checks when the App may read them. */
async function readToken(api: PullsApi, installationId: number, repoId: number) {
  try {
    return await api.installationToken(installationId, { repositoryIds: [repoId], permissions: { pull_requests: 'read', checks: 'read' } })
  } catch (error) {
    if (!(error instanceof GithubError) || error.status !== 422) throw error
    return api.installationToken(installationId, { repositoryIds: [repoId], permissions: { pull_requests: 'read' } })
  }
}

/** The PR is the fix's: a `standards/` branch of the same repo into its default branch, opened since the run began. */
async function checkIsTheFix(api: PullsApi, repo: string, pull: GithubPull, startedAt: Date, token: string) {
  if (pull.head.repo?.full_name.toLowerCase() !== repo.toLowerCase()) throw new FixError('its branch lives in another repo')
  if (!pull.head.ref.startsWith('standards/')) throw new FixError('its branch isn’t a fix run’s (standards/…)')
  if (Date.parse(pull.created_at) < startedAt.getTime()) throw new FixError('the pull request is older than the run')
  const { default_branch } = await api.repo(repo, token)
  if (pull.base.ref !== default_branch) throw new FixError(`it merges into ${pull.base.ref}, not ${default_branch}`)
}

/** GitHub's word on checks, as the PR pane reads them. */
const checkOf = (run: { name: string; status: string; conclusion: string | null }) => ({
  name: run.name,
  state: run.status.toUpperCase(),
  conclusion: (run.conclusion ?? '').toUpperCase(),
})

/** A fix run's pull request as the PR pane shows it, read with a token for that one repo. */
export async function fixPullRequest(db: Db, api: PullsApi, businessId: string, runId: string): Promise<PullRequest> {
  const { run, repo, pr, installationId, repoId } = await runPr(db, businessId, runId)
  const token = await readToken(api, installationId, repoId)
  const pull = await api.pull(repo, pr.number, token)
  await checkIsTheFix(api, repo, pull, run.createdAt, token)
  const [files, checks] = await Promise.all([api.pullFiles(repo, pr.number, token), api.checkRuns(repo, pull.head.sha, token)])
  return {
    number: pull.number,
    url: pull.html_url,
    title: pull.title,
    state: pull.merged ? 'MERGED' : pull.state === 'closed' ? 'CLOSED' : 'OPEN',
    isDraft: pull.draft,
    mergeable: pull.mergeable === null ? 'UNKNOWN' : pull.mergeable ? 'MERGEABLE' : 'CONFLICTING',
    mergeStateStatus: pull.mergeable_state.toUpperCase(),
    reviewDecision: '',
    checks: checks.map(checkOf),
    additions: pull.additions,
    deletions: pull.deletions,
    changedFiles: pull.changed_files,
    files: files.map(f => ({ path: f.filename, additions: f.additions, deletions: f.deletions })),
    body: withoutImages(pull.body ?? ''),
  }
}

/** Whether `pattern` (`pack/item`, `pack/*`, `*`) covers `item`. */
export const covers = (pattern: string, item: string) =>
  pattern === '*' || pattern === item || (pattern.endsWith('/*') && item.startsWith(pattern.slice(0, -1)))

/**
 * Who may approve a merge of a run's items: an owner, or a member allowed every one of them (`canApprove`) who didn't
 * start the run (its review ran on the starter's own machine).
 */
export async function mayApprove(db: Db, userId: string, businessId: string, items: string[], startedBy?: string | null): Promise<boolean> {
  const [member] = await db
    .select({ role: membership.role, canApprove: membership.canApprove })
    .from(membership)
    .innerJoin(business, eq(business.accountId, membership.accountId))
    .where(and(eq(business.id, businessId), eq(membership.userId, userId)))
  if (!member) return false
  if (member.role === 'owner') return true
  if (startedBy === userId) return false
  return items.every(item => member.canApprove.some(pattern => covers(pattern, item)))
}

const OUTCOME_REFUSAL: Record<string, string> = {
  unreviewed: 'no independent review accepted this change: only accepted fixes merge from the app',
  rejected: 'the independent review rejected this change',
  proposal: 'this run is a proposal for a person to decide: there is nothing to merge',
}

/** Why GitHub wouldn't merge it yet: refused before an approval is spent. */
const NOT_READY: Record<string, string> = {
  dirty: 'it conflicts with the base branch: resolve that on GitHub first',
  behind: 'it is behind the base branch: update the branch on GitHub first',
  blocked: 'branch protection blocks it: a required check or review is missing',
  unknown: 'GitHub is still working out whether it can merge: try again in a moment',
}

/** The refusal of a merge GitHub turned down, in words; whether it spends the approval. */
function mergeRefusal(error: unknown): { why: string; spent: boolean } {
  if (error instanceof GithubError) {
    if (error.status === 409) return { why: 'a commit was pushed after this approval: start a new fix run, or merge it on GitHub yourself', spent: true }
    if (error.status === 405) return { why: `GitHub won’t merge it yet: ${githubMessage(error)}`, spent: false }
    if (error.status >= 500) return { why: 'GitHub didn’t answer: try again', spent: false }
    return { why: `GitHub refused: ${githubMessage(error)}`, spent: false }
  }
  return { why: `couldn’t reach GitHub: ${error instanceof Error ? error.message : String(error)}`, spent: false }
}

const githubMessage = (error: GithubError) => error.message.match(/"message":"([^"]+)"/)?.[1] ?? error.message

/** The write token for the merge; a refusal means the App lacks the permission (or this installation hasn't accepted it). */
async function writeToken(api: PullsApi, installationId: number, repoId: number) {
  try {
    return await api.installationToken(installationId, { repositoryIds: [repoId], permissions: { contents: 'write', pull_requests: 'write' } })
  } catch (error) {
    if (error instanceof GithubError && (error.status === 422 || error.status === 403))
      throw new FixError('the GitHub App may not merge here: an owner gives it Contents and Pull requests write access, and the installation accepts them')
    throw error
  }
}

/**
 * Approve and merge: the person's approval of the PR at its head commit, used at once by the App's merge. Refused
 * unless the run ended accepted, the PR is the fix's, its head is the commit the review accepted, GitHub can merge it,
 * and the person may approve. Each head commit is approved once: a merge GitHub turns down for a pushed commit spends
 * it; GitHub failing spends nothing.
 */
export async function approveAndMerge(
  db: Db,
  api: PullsApi,
  userId: string,
  businessId: string,
  runId: string,
  method: MergeMethod,
  now = new Date(),
): Promise<{ sha: string }> {
  if (!MERGE_METHODS.includes(method)) throw new FixError('merge, squash or rebase')
  const { run, record, pr, repo, installationId, repoId } = await runPr(db, businessId, runId)
  if (run.state !== 'done') throw new FixError('the run hasn’t ended well: nothing to merge')
  if (record.outcome !== 'accepted') throw new FixError(OUTCOME_REFUSAL[record.outcome ?? ''] ?? 'the run has no verdict from a review')
  if (!(await mayApprove(db, userId, businessId, run.items, run.startedBy)))
    throw new FixError(
      run.startedBy === userId
        ? 'you started this fix: another member, or an owner, approves it'
        : `you may not approve fixes of ${run.items.join(', ')}: an owner can allow you in the team settings`,
    )

  const read = await readToken(api, installationId, repoId)
  const pull = await api.pull(repo, pr.number, read)
  if (pull.merged) throw new FixError('it is merged already')
  if (pull.state !== 'open') throw new FixError('the pull request is closed')
  if (pull.draft) throw new FixError('it is a draft: mark it ready for review on GitHub first')
  await checkIsTheFix(api, repo, pull, run.createdAt, read)
  const reviewed = record.reviews?.filter(review => review.verdict === 'accept').at(-1)?.sha
  if (!reviewed || reviewed !== pull.head.sha)
    throw new FixError('commits were pushed after the review accepted it: start a new fix run, or merge it on GitHub yourself')
  const notReady = NOT_READY[pull.mergeable_state]
  if (notReady) throw new FixError(notReady)

  // One approval per run and head; one left without a result (its merge never came back) is taken over after a while.
  const id = randomUUID()
  let [approved] = await db
    .insert(approval)
    .values({ id, runId, repo, pr: pr.number, headSha: pull.head.sha, method, approvedBy: userId, createdAt: now })
    .onConflictDoNothing()
    .returning()
  if (!approved)
    [approved] = await db
      .update(approval)
      .set({ id, method, approvedBy: userId, createdAt: now })
      .where(
        and(
          eq(approval.runId, runId),
          eq(approval.headSha, pull.head.sha),
          isNull(approval.usedAt),
          lt(approval.createdAt, new Date(now.getTime() - STRANDED_MS)),
        ),
      )
      .returning()
  if (!approved) throw new FixError('this commit was approved once already: start a new fix run, or merge it on GitHub yourself')

  let merged: { sha: string }
  try {
    const write = await writeToken(api, installationId, repoId)
    merged = await api.mergePull(repo, pr.number, pull.head.sha, method, write)
    // The fix's own branch, as GitHub names it, has done its job.
    await api.deleteBranch(repo, pull.head.ref, write).catch(() => {})
  } catch (error) {
    const { why, spent } = error instanceof FixError ? { why: error.message, spent: false } : mergeRefusal(error)
    if (spent) await db.update(approval).set({ usedAt: now, result: why }).where(eq(approval.id, id))
    else await db.delete(approval).where(eq(approval.id, id))
    throw new FixError(why)
  }
  await db.transaction(async tx => {
    await tx.update(approval).set({ usedAt: now, result: 'merged', mergedSha: merged.sha }).where(eq(approval.id, id))
    await tx
      .update(fixRun)
      .set({ record: { ...(run.record as object), pr: { ...pr, state: 'merged' } } })
      .where(eq(fixRun.id, runId))
  })
  return { sha: merged.sha }
}

/** A run's approvals, newest first: who approved which commit, and how the merge went. */
export async function approvalsOf(db: Db, runId: string) {
  return db
    .select({ headSha: approval.headSha, method: approval.method, approvedBy: schema.user.name, at: approval.createdAt, result: approval.result })
    .from(approval)
    .leftJoin(schema.user, eq(schema.user.id, approval.approvedBy))
    .where(eq(approval.runId, runId))
    .orderBy(sql`${approval.createdAt} desc`)
}
