// The shortcut review of a pull request (docs/rework/plan-integrity-v2.md, part 6): finders list candidate shortcuts,
// each must quote the change verbatim or it is dropped, candidates the finders share are merged, and a refuter that
// never saw their reasoning tries to disprove each. What stands is reported; what blocks is decided by its class.
//
// Known limit: text in the PR that talks every finder out of reporting anything leaves nothing to ground or refute.
// The prompts call such text data and a finding (S12), and a refuter can't clear S12, but a review is a second
// reader, not a gate a determined author can't get past: CI's static checks still run.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runJudge } from '../judge/index.ts'
import { ghBin, reviewableDiff, run, RunError } from '../shell/index.ts'
import { type DiffFile, locate, parseDiff, quotedIn, withoutGenerated } from './diff.ts'
import { type Claim, DESCRIPTION, FINDER_SCHEMA, finderPrompt, type Numbered, type PullRequest, REFUTER_SCHEMA, refuterPrompt } from './prompts.ts'
import { ADDRESSING, classOf } from './taxonomy.ts'

/** A diff longer than this isn't reviewed: a reviewer can't judge what it can't read, so the PR is split instead. */
export const MAX_DIFF = 150_000
const TOOLS = ['Read', 'Grep', 'Glob']
const NEAR = 3

export interface ReviewOptions {
  /** a local checkout of the PR's repository */
  checkout: string
  samples?: number
  finderModel?: string
  refuterModel?: string
}

export type Verdict = 'stands' | 'refuted' | 'unsure'

export interface Shortcut extends Numbered {
  line?: number
  blocking: boolean
  /** how many finder samples reported it */
  seen: number
  verdict: Verdict
  reason: string
}

export interface ShortcutReview {
  pr: PullRequest
  /** a shortcut that stands in a blocking class */
  blocking: boolean
  shortcuts: Shortcut[]
  /** findings thrown away before the refuter: quote not in the change, or no such class */
  dropped: { claim: Claim; why: string }[]
  /** files left out as generated */
  generated: string[]
  samples: number
  cost_usd: number
}

/** The PR as GitHub has it: title, description, commit messages and the two commits it spans. */
export async function readPullRequest(repo: string, number: number): Promise<PullRequest> {
  const viewed = await run([ghBin(), 'pr', 'view', String(number), '--repo', repo, '--json', 'title,body,url,baseRefOid,headRefOid,commits'])
  if (!viewed.ok) throw new RunError(`gh pr view ${repo}#${number}: ${viewed.stderr}`)
  const data = JSON.parse(viewed.stdout) as {
    title: string
    body: string
    url: string
    baseRefOid: string
    headRefOid: string
    commits: { messageHeadline: string; messageBody: string }[]
  }
  return {
    repo,
    number,
    url: data.url,
    title: data.title,
    body: data.body ?? '',
    commits: data.commits.map(c => `${c.messageHeadline}\n${c.messageBody}`.trim()),
    base: data.baseRefOid,
    head: data.headRefOid,
  }
}

/**
 * Every claim held to the change: one about code must quote its file's diff, one about the description must quote it.
 * Its line is where the quote is, never the line the finder named.
 */
export function ground(claims: Claim[], files: DiffFile[], pr: PullRequest) {
  const kept: (Claim & { line?: number })[] = []
  const dropped: { claim: Claim; why: string }[] = []
  const text = [pr.title, pr.body, ...pr.commits].join('\n')
  for (const claim of claims) {
    if (claim.class !== 'H' && !classOf(claim.class)) {
      dropped.push({ claim, why: `no class ${claim.class}` })
      continue
    }
    if (claim.file === DESCRIPTION) {
      if (quotedIn(text, claim.quote)) kept.push(claim)
      else dropped.push({ claim, why: 'the quote is not in the title, description or commits' })
      continue
    }
    const file = files.find(f => f.path === claim.file)
    const line = file && locate(file, claim.quote)
    if (line === undefined) dropped.push({ claim, why: file ? `the quote is not in ${claim.file}'s diff` : `${claim.file} is not in the diff` })
    else kept.push({ ...claim, line })
  }
  return { kept, dropped }
}

const squashed = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Two claims from different samples about the same thing: one class, one file, and the same place or quote. */
function same(a: Claim & { line?: number }, b: Claim & { line?: number }) {
  if (a.class !== b.class || a.file !== b.file) return false
  if (a.line !== undefined && b.line !== undefined) return Math.abs(a.line - b.line) <= NEAR
  const [x, y] = [squashed(a.quote), squashed(b.quote)]
  return x.includes(y) || y.includes(x)
}

/**
 * Claims from several samples, one per thing claimed: a claim joins one from another sample that it is the same as.
 * Two claims of one sample are never merged, however near: the finder meant two.
 */
export function merge(samples: (Claim & { line?: number })[][]) {
  const merged: (Claim & { line?: number; seen: number; from: Set<number> })[] = []
  samples.forEach((sample, k) => {
    for (const claim of sample) {
      const into = merged.find(m => !m.from.has(k) && same(m, claim))
      if (into) {
        into.from.add(k)
        into.seen++
      } else merged.push({ ...claim, seen: 1, from: new Set([k]) })
    }
  })
  return merged.map(({ from: _, ...claim }) => claim)
}

/** The checkout's remote for `owner/repo`, by its configured URL (not one `insteadOf` rewrote). */
async function remoteOf(root: string, repo: string) {
  const urls = await run(['git', 'config', '--get-regexp', '^remote\\..*\\.url$'], root)
  const pattern = new RegExp(`[/:]${repo.replace(/[.]/g, '\\.')}(\\.git)?/?$`, 'i')
  const remotes = urls.ok
    ? urls.stdout
        .trim()
        .split('\n')
        .map(entry => entry.split(' '))
    : []
  const found = remotes.find(([, url]) => url && pattern.test(url))?.[0]?.replace(/^remote\.|\.url$/g, '')
  if (!found)
    throw new RunError(
      `no remote of ${root} is ${repo} (${remotes.map(([, url]) => url).join(', ') || 'none'}): pass --path to a checkout of ${repo}, or add it as a remote`,
    )
  return found
}

/** The refuter's verdicts, one for each claim and no other: a skipped, repeated or unknown id fails the review. */
export function answered(ids: string[], verdicts: { id: string; verdict: Verdict; reason: string }[]) {
  const byId = new Map<string, { verdict: Verdict; reason: string }>()
  for (const v of verdicts) {
    if (!ids.includes(v.id)) throw new RunError(`the refuter answered ${v.id}, which no finder claimed`)
    if (byId.has(v.id)) throw new RunError(`the refuter answered ${v.id} twice`)
    byId.set(v.id, { verdict: v.verdict, reason: v.reason })
  }
  const skipped = ids.filter(id => !byId.has(id))
  if (skipped.length) throw new RunError(`the refuter gave no verdict on ${skipped.join(', ')}`)
  return byId
}

/** Reviews a pull request for shortcuts. Throws when it can't review it (gh, git, too large, a judge that failed). */
export async function reviewPullRequest(repo: string, number: number, options: ReviewOptions): Promise<ShortcutReview> {
  const samples = options.samples ?? 3
  const pr = await readPullRequest(repo, number)
  const top = await run(['git', 'rev-parse', '--show-toplevel'], options.checkout)
  if (!top.ok) throw new RunError(`${options.checkout} is not a git checkout`)
  const root = top.stdout.trim()
  // the remote that is the PR's repo (origin, or upstream in a fork's checkout): another repo's has another PR #N
  const remote = await remoteOf(root, repo)
  // the PR's head and base, whatever is checked out: pull/N/head reaches forks too
  const fetched = await run(['git', 'fetch', '--quiet', remote, pr.base, `pull/${number}/head`], root)
  if (!fetched.ok) throw new RunError(`git fetch in ${root}: ${fetched.stderr}`)
  const raw = await reviewableDiff(`${pr.base}...${pr.head}`, root)
  if (!raw.ok) throw new RunError(`git diff: ${raw.stderr}`)
  const { diff: text, generated } = withoutGenerated(raw.stdout)
  if (!text.trim()) throw new RunError(`${repo}#${number} changes nothing but lockfiles and generated files`)
  if (text.length > MAX_DIFF)
    throw new RunError(`${repo}#${number}'s diff is ${text.length} characters without generated files, over ${MAX_DIFF}: split it so it can be reviewed`)
  const diff = { stdout: text }
  // the whole diff, generated files too: a hand-written file that claims to be generated can't hide a finding
  const files = parseDiff(raw.stdout)

  // the change applied, outside the repo's folder, so neither judge reaches anything but what it reviews
  const temp = await mkdtemp(join(tmpdir(), 'standards-shortcuts-'))
  const head = join(temp, 'head')
  let added = false
  let cost = 0
  try {
    const worktree = await run(['git', 'worktree', 'add', '--detach', head, pr.head], root)
    if (!worktree.ok) throw new RunError(`git worktree add: ${worktree.stderr}`)
    added = true
    const finder = finderPrompt(pr, diff.stdout, generated)
    const found = await Promise.all(
      Array.from({ length: samples }, () =>
        runJudge<{ findings: Claim[] }>({
          cwd: head,
          model: options.finderModel ?? 'claude-opus-5-5',
          schema: FINDER_SCHEMA,
          tools: TOOLS,
          prompt: finder,
          effort: 'high',
        }),
      ),
    )
    const failed = found.find(judged => !judged.ok)
    if (failed && !failed.ok) throw new RunError(`a finder failed: ${failed.error}`)
    const grounded = found.map(judged => {
      if (!judged.ok) return { kept: [], dropped: [] }
      cost += judged.cost_usd ?? 0
      return ground(judged.output.findings, files, pr)
    })
    const merged = merge(grounded.map(g => g.kept))
    const dropped = grounded.flatMap(g => g.dropped)
    const numbered = merged.map((claim, i) => ({ ...claim, id: `F${i + 1}` }))

    let verdicts = new Map<string, { verdict: Verdict; reason: string }>()
    if (numbered.length) {
      const refuted = await runJudge<{ verdicts: { id: string; verdict: Verdict; reason: string }[] }>({
        cwd: head,
        model: options.refuterModel ?? 'claude-sonnet-5-5',
        schema: REFUTER_SCHEMA,
        tools: TOOLS,
        prompt: refuterPrompt(pr, diff.stdout, numbered, generated),
        effort: 'high',
      })
      if (!refuted.ok) throw new RunError(`the refuter failed: ${refuted.error}`)
      cost += refuted.cost_usd ?? 0
      verdicts = answered(
        numbered.map(c => c.id),
        refuted.output.verdicts,
      )
    }
    const shortcuts: Shortcut[] = numbered.map(claim => {
      let { verdict, reason } = verdicts.get(claim.id)!
      // text that addresses the reviewer may have talked the refuter out of it too: a person settles it
      if (claim.class === ADDRESSING && verdict === 'refuted') [verdict, reason] = ['unsure', `refuted, but a person settles this class: ${reason}`]
      // a blocking class blocks until it is refuted: unsettled is not a pass
      return { ...claim, verdict, reason, blocking: verdict !== 'refuted' && Boolean(classOf(claim.class)?.blocking) }
    })
    return { pr, blocking: shortcuts.some(s => s.blocking), shortcuts, dropped, generated, samples, cost_usd: cost }
  } finally {
    if (added) await run(['git', 'worktree', 'remove', '--force', head], root)
    await rm(temp, { recursive: true, force: true })
  }
}
