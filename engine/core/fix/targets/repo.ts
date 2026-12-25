// A fix run's target when the asset has a repo: a worktree of its checkout, and a pull request checked on its preview.
import { existsSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { type AiBudget, installDeps, installFolder, managerOf } from '../../checks/index.ts'
import { env } from '../../env/index.ts'
import { ghBin, run, RunError } from '../../shell/index.ts'
import { type Asset, expandHome, type Preview, type Review, type RunRecord, type Workspace } from '../../workspace/index.ts'
import { labelPr } from '../labels.ts'
import { hasPreviews, previewUrl, readsSite } from '../preview.ts'
import { PULL_REQUEST } from '../prompt.ts'
import { review } from '../review.ts'
import { createWorktree, previewOf } from '../runs.ts'
import { type Delivered, type FixTarget, stillFails } from './target.ts'

export type RepoAsset = Asset & { path: string; repo: string }

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/g
/** The label a PR gets when two reviews rejected it: kept for reference while a person decides. */
const PROPOSAL_LABEL = 'std:proposal'
/** Reading its PR's checks and their logs. */
const PR_TOOLS = ['Bash(gh pr checks *)', 'Bash(gh run view *)']

/** How long to wait for a preview deployment of the PR's head, in a repo that has deployments. */
const PREVIEW_WAIT_MS = 10 * 60_000

/** The run's items on the preview of its PR's head commit, waiting a while for the deployment. */
async function verify(ws: Workspace, asset: RepoAsset, record: RunRecord, judges: AiBudget, signal?: AbortSignal) {
  const head = await run([ghBin(), 'pr', 'view', record.pr!.url, '--json', 'headRefOid'], record.worktree)
  const sha = head.ok ? (JSON.parse(head.stdout) as { headRefOid?: string }).headRefOid : undefined
  if (!sha) return record.preview
  // the deployment is waited for before anything is checked: each check of the code asks its judge again
  if (asset.url && readsSite(ws, record) && (await hasPreviews(asset.repo))) {
    const deadline = Date.now() + PREVIEW_WAIT_MS
    while (Date.now() < deadline && !signal?.aborted && !(await previewUrl(asset.repo, sha))) await Bun.sleep(previewPollMs())
  }
  // a stopped run asks no judge any more
  return signal?.aborted ? record.preview : previewOf(ws, record, sha, judges)
}

const previewPollMs = () => env().STANDARDS_PREVIEW_POLL_MS

/** A proposal run's worktree and branch, once it is over: nothing in them to keep. */
async function removeWorktree(checkout: string, worktree: string, branch: string) {
  await run(['git', 'worktree', 'remove', '--force', worktree], checkout)
  await run(['git', 'worktree', 'prune'], checkout)
  await run(['git', 'branch', '-D', '--end-of-options', branch], checkout)
}

async function findPr(text: string, branch: string, worktree: string): Promise<RunRecord['pr']> {
  const url = [...text.matchAll(PR_URL)].at(-1)
  if (url) return { url: url[0], number: Number(url[1]), state: 'open' }
  try {
    const listed = await run([ghBin(), 'pr', 'list', '--head', branch, '--json', 'url,number'], worktree)
    const [pr] = listed.ok ? (JSON.parse(listed.stdout) as { url: string; number: number }[]) : []
    return pr && { url: pr.url, number: pr.number, state: 'open' }
  } catch {
    return undefined
  }
}

async function markDraft(pr: NonNullable<RunRecord['pr']>, cwd: string) {
  const undone = await run([ghBin(), 'pr', 'ready', pr.url, '--undo'], cwd)
  if (undone.ok || /already.*draft/i.test(undone.stderr)) pr.draft = true
}

/** The message that sends a worker back: what still fails, `where`, what is still to be done `within`, and how it hands over what it does `next`. */
export function failingBack(preview: Preview, where: string, within: string, next: string, missing: string[] = []) {
  const failing = preview.results.filter(stillFails)
  return [
    `These standards still fail on ${where} (${preview.url ?? 'its worktree'}, commit ${preview.sha.slice(0, 7)}):`,
    '',
    ...failing.map(r => `- \`${r.item}\`: ${r.evidence}`),
    '',
    ...(missing.length
      ? [
          'You named these as missing:',
          '',
          ...missing.map(line => `- ${line}`),
          '',
          `\`missing\` is only for what a person must give: a secret, a paid account, a legal fact that is neither on the site nor in the business context. A change that is large, touches many files, needs a framework detail looked up, or "deserves a PR of its own" is work, not missing: do it now, ${within}.`,
          '',
        ]
      : []),
    `${next} If only a person can fix one, say exactly what they must give in \`missing\`.`,
  ].join('\n')
}

/** The message that sends a rejected fix back to its worker: the reviewer's reasons, once. */
export function rejectedBack(review: Review, what: string, next: string) {
  return [
    `An independent reviewer rejected the change (attempt ${review.attempt}). The check passes, but the change has to be a real solution. Its reasons:`,
    '',
    ...review.reasons.map(reason => `- ${reason.rule}${reason.file ? ` in \`${reason.file}${reason.line ? `:${reason.line}` : ''}\`` : ''}: ${reason.why}`),
    '',
    `${next} This is the last attempt: a second reject turns the ${what} into a proposal for a person. If the right fix is not yours to make (another layer owns it), call \`propose\` instead.`,
  ].join('\n')
}

const deliveredAs = (preview?: Preview): Delivered =>
  preview?.results.length && !preview.note?.startsWith('no preview deployment') ? { state: 'checked', preview } : { state: 'waiting', preview }

/** The asset's folder in its repo, `''` for the root: its path may name an app of a monorepo. */
const appDirOf = async (checkout: string) => (await revParse('--show-prefix', checkout)).replace(/\/$/, '')
export const topOf = (checkout: string) => revParse('--show-toplevel', checkout)

async function revParse(what: string, checkout: string) {
  const said = await run(['git', 'rev-parse', what], checkout)
  if (!said.ok) throw new RunError(`git rev-parse ${what} in ${checkout}: ${said.stderr}`)
  return said.stdout.trim()
}

/** A worktree of the asset's checkout, and its dependencies: what a fix in a repo starts from, wherever its change goes. */
export function repoFiles(asset: RepoAsset, { fetch = true }: { fetch?: boolean } = {}) {
  const checkout = expandHome(asset.path)
  return {
    checkout,
    open: (async (name, { base, signal, accept }) => {
      const app_dir = (existsSync(checkout) && (await appDirOf(checkout))) || undefined
      // the worktree is of the whole repo, beside the others of its root
      const root = app_dir ? await topOf(checkout) : checkout
      const { branch, worktree } = await createWorktree(root, name, base, signal, fetch)
      const folder = join(worktree, app_dir ?? '')
      try {
        if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new RunError(`${asset.repo} has no folder ${app_dir} where the run starts from`)
        await accept(folder)
      } catch (error) {
        await removeWorktree(root, worktree, branch)
        throw error
      }
      const base_sha = (await run(['git', 'rev-parse', 'HEAD'], worktree)).stdout.trim() || undefined
      return { checkout: root, worktree, branch, base_sha, ...(app_dir ? { app_dir } : {}) }
    }) satisfies FixTarget['open'],

    // Without dependencies the worker can't run the repo's typecheck or tests, and finds out only from CI. Its install
    // scripts run: the worker gets the repo as its developers have it (a generated client, a built workspace package).
    async install(worktree: string, signal?: AbortSignal) {
      const at = installFolder(join(worktree, await appDirOf(checkout)), worktree) ?? worktree
      const setup = await installDeps(at, { scripts: true, signal })
      const dir = relative(worktree, at)
      return { at, setup: setup && dir ? { ...setup, dir } : setup }
    },
  }
}

export function repoTarget(ws: Workspace, asset: RepoAsset): FixTarget {
  const files = repoFiles(asset)
  const { checkout } = files
  return {
    delivery: PULL_REQUEST,
    open: files.open,

    async prepare(worktree, signal) {
      const { at, setup } = await files.install(worktree, signal)
      return { setup, session: { allow: [...PR_TOOLS, ...(managerOf(at)?.tools ?? [])] } }
    },

    finished: finish => !!finish?.pr_url,

    delivered: ({ worktree }) => revParse('HEAD', worktree),

    review: (record, options) => review(ws, record, options),

    async deliver(record, { finish, said, proposed, check, judges, signal }) {
      // A PR given to `finish` wins over one in the text; a run that proposes may still have opened one for another item.
      record.pr ??= await findPr(finish?.pr_url ?? said, record.branch, record.worktree)
      if (!record.pr || proposed) return { state: 'nothing' }
      // The labels say which standards the PR touches; after it is merged and deployed, only those are checked again.
      if (!record.rounds && !record.reviews) await labelPr(record.pr.url, ws, record.items, record.worktree)
      if (!check) return { state: 'nothing' }
      return deliveredAs(await verify(ws, asset, record, judges, signal))
    },

    sendBack: why =>
      'review' in why
        ? rejectedBack(why.review, 'pull request', 'Fix it on the same branch, push, wait for the checks, and call `finish` again with the same PR URL.')
        : failingBack(
            why.preview,
            "the PR's preview",
            'in this PR',
            'Fix them on the same branch, push, wait for the checks again, and call `finish` again with the same PR URL.',
            why.missing,
          ),

    kept: ({ pr }) => `The pull request ${pr?.url ?? ''} stays as a draft for reference.`,

    async setAside({ pr, worktree, branch, outcome }) {
      if (outcome === 'rejected' && pr) await markDraft(pr, worktree)
      // A proposal run leaves no branch to keep: its worktree goes.
      if (!pr && outcome === 'proposal') await removeWorktree(checkout, worktree, branch)
    },

    async settle({ pr, worktree, outcome, missing }, failing) {
      if (outcome === 'proposal') {
        // the PR a second reject leaves stays, as a draft, for reference
        if (pr) await markProposal(pr, worktree)
        return undefined
      }
      if (!pr) return 'no pull request'
      // A PR that still needs a person, still fails on its preview, or was rejected, reads as a draft, whatever the worker opened.
      if (missing?.length || failing.length || outcome === 'rejected') await markDraft(pr, worktree)
      return undefined
    },
  }
}

async function markProposal(pr: NonNullable<RunRecord['pr']>, cwd: string) {
  await markDraft(pr, cwd)
  await run(
    [ghBin(), 'label', 'create', PROPOSAL_LABEL, '--color', 'D93F0B', '--description', 'just-standards: rejected twice, a person decides', '--force'],
    cwd,
  )
  await run([ghBin(), 'pr', 'edit', pr.url, '--add-label', PROPOSAL_LABEL], cwd)
}
