// The shortcut review of a pull request (docs/rework/plan-integrity-v2.md, part 6): finders list candidate shortcuts,
// each must quote the change verbatim or it is dropped, candidates the finders share are merged, and a refuter that
// never saw their reasoning tries to disprove each. What stands is reported; what blocks is decided by its class.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runJudge } from '../judge/index.ts'
import { ghBin, reviewableDiff, run, RunError } from '../shell/index.ts'
import { type DiffFile, locate, parseDiff, quotedIn, withoutGenerated } from './diff.ts'
import { type Claim, DESCRIPTION, FINDER_SCHEMA, finderPrompt, type Numbered, type PullRequest, REFUTER_SCHEMA, refuterPrompt } from './prompts.ts'
import { classOf } from './taxonomy.ts'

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

/** Claims from several samples, one per class and place: a claim within a few lines of another of its class is the same. */
export function merge(samples: (Claim & { line?: number })[][]) {
  const merged: (Claim & { line?: number; seen: number })[] = []
  for (const sample of samples) {
    const counted = new Set<number>()
    for (const claim of sample) {
      const same = merged.findIndex(m => m.class === claim.class && m.file === claim.file && Math.abs((m.line ?? 0) - (claim.line ?? 0)) <= NEAR)
      if (same === -1) merged.push({ ...claim, seen: 1 })
      // one sample reporting the same thing twice counts once
      else if (!counted.has(same)) merged[same]!.seen++
      counted.add(same === -1 ? merged.length - 1 : same)
    }
  }
  return merged
}

/** Reviews a pull request for shortcuts. Throws when it can't review it (gh, git, too large, a judge that failed). */
export async function reviewPullRequest(repo: string, number: number, options: ReviewOptions): Promise<ShortcutReview> {
  const samples = options.samples ?? 2
  const pr = await readPullRequest(repo, number)
  const top = await run(['git', 'rev-parse', '--show-toplevel'], options.checkout)
  if (!top.ok) throw new RunError(`${options.checkout} is not a git checkout`)
  const root = top.stdout.trim()
  // the PR's head and base, whatever is checked out: pull/N/head reaches forks too
  const fetched = await run(['git', 'fetch', '--quiet', 'origin', pr.base, `pull/${number}/head`], root)
  if (!fetched.ok) throw new RunError(`git fetch in ${root}: ${fetched.stderr}`)
  const raw = await reviewableDiff(`${pr.base}...${pr.head}`, root)
  if (!raw.ok) throw new RunError(`git diff: ${raw.stderr}`)
  const { diff: text, generated } = withoutGenerated(raw.stdout)
  if (!text.trim()) throw new RunError(`${repo}#${number} changes nothing but lockfiles and generated files`)
  if (text.length > MAX_DIFF)
    throw new RunError(`${repo}#${number}'s diff is ${text.length} characters without generated files, over ${MAX_DIFF}: split it so it can be reviewed`)
  const diff = { stdout: text }
  const files = parseDiff(diff.stdout)

  // the change applied, outside the repo's folder, so neither judge reaches anything but what it reviews
  const head = join(await mkdtemp(join(tmpdir(), 'standards-shortcuts-')), 'head')
  const added = await run(['git', 'worktree', 'add', '--detach', head, pr.head], root)
  if (!added.ok) throw new RunError(`git worktree add: ${added.stderr}`)
  let cost = 0
  try {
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
      verdicts = new Map(refuted.output.verdicts.map(v => [v.id, { verdict: v.verdict, reason: v.reason }]))
    }
    const shortcuts: Shortcut[] = numbered.map(claim => {
      // a claim the refuter skipped was never tested: unsure, not a pass
      const { verdict, reason } = verdicts.get(claim.id) ?? { verdict: 'unsure' as const, reason: 'the refuter gave no verdict' }
      return { ...claim, verdict, reason, blocking: verdict === 'stands' && Boolean(classOf(claim.class)?.blocking) }
    })
    return { pr, blocking: shortcuts.some(s => s.blocking), shortcuts, dropped, generated, samples, cost_usd: cost }
  } finally {
    await run(['git', 'worktree', 'remove', '--force', head], root)
    await rm(join(head, '..'), { recursive: true, force: true })
  }
}
