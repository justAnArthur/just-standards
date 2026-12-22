// The shortcut review of a pull request: finders list candidate shortcuts, each must quote the change verbatim or it is
// set aside, candidates the finders share are grouped, and a refuter that never saw their reasoning tries to disprove
// each claim. What stands is reported; what blocks is decided by its class.
//
// The change is untrusted: it is read out of git's objects and never checked out, and the judges get no tools (context.ts).
//
// Known limits. Text in the PR that talks every finder out of reporting anything leaves nothing to ground or refute: the
// prompts call such text data and a finding (S12), and a refuter can't clear S12, but a review is a second reader, not a
// gate a determined author can't get past: CI's static checks still run. The refuter is one run, so a finding that not
// every finder reported is cleared by one model's word; one that all of them reported in a blocking class isn't. With one sample there are no
// others to agree: a single refuter can then clear a blocking finding.
import { tmpdir } from 'node:os'
import { remoteEnv } from '../env/index.ts'
import { judgeBin, runJudge, type JudgeOptions } from '../judge/index.ts'
import { changedPaths, ghBin, reviewableDiff, run, RunError, untrustedGit } from '../shell/index.ts'
import { baseFiles, repoContext } from './context.ts'
import { type DiffFile, locate, namedBy, parseDiff, quotedIn, squash, withoutGenerated } from './diff.ts'
import {
  type Claim,
  DESCRIPTION,
  FINDER_SCHEMA,
  finderPrompt,
  type Material,
  type Numbered,
  type PullRequest,
  REFUTER_SCHEMA,
  refuterPrompt,
  type Unread,
} from './prompts.ts'
import { ADDRESSING, classOf } from './taxonomy.ts'

/** A diff longer than this isn't reviewed: a reviewer can't judge what it can't read, so the PR is split instead. */
export const MAX_DIFF = 150_000
/** The most one review may spend and take, unless its caller says otherwise. */
export const MAX_USD = 10
export const MAX_MINUTES = 30
const NEAR = 3

export interface ReviewOptions {
  /** a local checkout of the PR's repository */
  checkout: string
  samples?: number
  finderModel?: string
  refuterModel?: string
  /** the most the review may spend, USD: split evenly over its judges, the refuter getting what the finders left */
  maxUsd?: number
  /** how long the whole review may take */
  timeoutMs?: number
  /** stops the review, its judges included */
  signal?: AbortSignal
}

export type Verdict = 'stands' | 'refuted' | 'unsure'

/** One finder's words about a shortcut, and what the refuter made of them. */
export interface JudgedClaim {
  id: string
  quote: string
  why: string
  fix: string
  verdict: Verdict
  reason: string
}

export interface Shortcut {
  id: string
  class: string
  file: string
  line?: number
  blocking: boolean
  /** how many finder samples reported it */
  seen: number
  /** it stands when any of its claims does, and is refuted only when all of them are */
  verdict: Verdict
  /** why a refuted one is left to a person all the same */
  kept?: string
  /** every different thing the finders said of this place: two problems on one line are two claims */
  claims: JudgedClaim[]
}

/** A finding the refuter never got: its quote isn't in the change, or its class isn't one. */
export interface Dropped {
  claim: Claim
  why: string
  /** its class blocks or is none we know, so it is unsettled, not cleared: nobody could check it */
  blocking: boolean
}

export interface ShortcutReview {
  pr: PullRequest
  /** a finding of a blocking class that isn't refuted, a dropped one included, or a file that may be code and can't be read */
  blocking: boolean
  shortcuts: Shortcut[]
  dropped: Dropped[]
  /** changed files no judge read */
  unread: Unread[]
  /** edited files the judges saw in the diff only, not in full */
  diffOnly: string[]
  samples: number
  cost_usd: number
  /** the part of `cost_usd` claude never reported: a judge that didn't say counts at all it was given */
  unreported_usd: number
}

/** A review that came to no answer, with what it cost up to then: its judges are paid all the same. */
export class ReviewFailed extends RunError {
  constructor(
    message: string,
    readonly cost_usd: number,
    /** the part of `cost_usd` claude never reported: judges stopped or garbled, each at all it was given */
    readonly unreported_usd: number,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

/** What a review's judges cost: what they reported, and for each that runs or never said, the most it was given. */
interface Meter {
  reported: number
  /** one entry for each judge that runs or never said: its limit */
  unsaid: Set<{ usd: number }>
}
const unreportedOf = (meter: Meter) => [...meter.unsaid].reduce((sum, { usd }) => sum + usd, 0)

/** The PR as GitHub has it: title, description, commit messages and the two commits it spans. */
export async function readPullRequest(repo: string, number: number, signal?: AbortSignal): Promise<PullRequest> {
  const viewed = await run([ghBin(), 'pr', 'view', String(number), '--repo', repo, '--json', 'title,body,url,baseRefOid,headRefOid,commits'], undefined, signal)
  if (!viewed.ok) throw new RunError(`gh pr view ${repo}#${number}: ${viewed.stderr}`)
  const data = JSON.parse(viewed.stdout) as {
    title: string
    body: string
    url: string
    baseRefOid: string
    headRefOid: string
    commits: { messageHeadline: string; messageBody: string }[]
  }
  for (const oid of [data.baseRefOid, data.headRefOid])
    if (!/^[0-9a-f]{40,64}$/.test(oid)) throw new RunError(`gh pr view ${repo}#${number}: ${oid} is no commit`)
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
  const kept: Grounded[] = []
  const dropped: Dropped[] = []
  const text = [pr.title, pr.body, ...pr.commits].join('\n')
  for (const given of claims) {
    // `S2 fail-open` and `s2` mean S2
    const claim = { ...given, class: given.class.trim().split(/[^\w]/)[0]!.toUpperCase() }
    // a class that isn't one may have been meant as one that blocks
    const drop = (why: string) => dropped.push({ claim, why, blocking: classOf(claim.class)?.blocking ?? claim.class !== 'H' })
    if (claim.class !== 'H' && !classOf(claim.class)) {
      drop(`no class ${claim.class}`)
      continue
    }
    if (claim.file === DESCRIPTION) {
      if (quotedIn(text, claim.quote)) kept.push(claim)
      else drop('the quote is not in the title, description or commits')
      continue
    }
    // a file that became a symlink has two parts in a diff
    const parts = files.filter(file => namedBy(file, claim.file))
    const at = parts.map(file => ({ path: file.path, line: locate(file, claim.quote) })).find(found => found.line !== undefined)
    if (at) kept.push({ ...claim, file: at.path, line: at.line })
    else drop(parts.length ? `the quote is not in ${parts[0]!.path}'s diff` : `${claim.file} is not in the diff`)
  }
  return { kept, dropped }
}

type Grounded = Claim & { line?: number }

/** Two claims from different samples about one place: one class, one file, and near lines or one quote in the other. */
function near(a: Grounded, b: Grounded) {
  if (a.class !== b.class || a.file !== b.file) return false
  if (a.line !== undefined && b.line !== undefined) return Math.abs(a.line - b.line) <= NEAR
  const [x, y] = [squash(a.quote), squash(b.quote)]
  return x.includes(y) || y.includes(x)
}

const sameWords = (a: Claim, b: Claim) => (['quote', 'why', 'fix'] as const).every(key => squash(a[key]) === squash(b[key]))

/**
 * Claims from several samples, grouped by the place they are about, each kept in its own words: near lines may hold two
 * different problems. Two claims of one sample are never grouped, however near: the finder meant two.
 */
export function group(samples: Grounded[][]) {
  const groups: { class: string; file: string; line?: number; seen: number; claims: Grounded[]; from: Set<number> }[] = []
  samples.forEach((sample, k) => {
    for (const claim of sample) {
      const into = groups.find(g => !g.from.has(k) && near(g.claims[0]!, claim))
      if (into) {
        into.from.add(k)
        into.seen++
        if (!into.claims.some(other => sameWords(other, claim))) into.claims.push(claim)
      } else groups.push({ class: claim.class, file: claim.file, line: claim.line, seen: 1, claims: [claim], from: new Set([k]) })
    }
  })
  return groups.map(({ from: _, ...rest }) => rest)
}

/** A remote's name as `git remote add` takes one: not an option, whatever a checkout's config calls it. */
const REMOTE_NAME = /^[A-Za-z0-9_][\w./-]*$/

/** The checkout's remote for `owner/repo`, by its configured URL (not one `insteadOf` rewrote). */
async function remoteOf(root: string, repo: string) {
  const urls = await untrustedGit(['config', '--get-regexp', '^remote\\..*\\.url$'], { cwd: root })
  const pattern = new RegExp(`[/:]${repo.replace(/[.]/g, '\\.')}(\\.git)?/?$`, 'i')
  const remotes = urls.ok
    ? urls.stdout
        .trim()
        .split('\n')
        .map(entry => entry.split(' '))
    : []
  const found = remotes
    .map(([key = '', url]) => ({ name: key.replace(/^remote\.|\.url$/g, ''), url }))
    .find(({ name, url }) => url && pattern.test(url) && REMOTE_NAME.test(name))?.name
  if (!found)
    throw new RunError(
      `no remote of ${root} is ${repo} (${remotes.map(([, url]) => url?.replace(/\/\/[^/@]*@/, '//')).join(', ') || 'none'}): pass --path to a checkout of ${repo}, or add it as a remote`,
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

/** A group of claims with the refuter's verdict on each, and what that makes of the whole. */
export function settle(found: Omit<Shortcut, 'verdict' | 'blocking' | 'kept'>, samples: number): Shortcut {
  const verdicts = found.claims.map(claim => claim.verdict)
  const blocks = Boolean(classOf(found.class)?.blocking)
  const verdict = verdicts.includes('stands') ? 'stands' : verdicts.includes('unsure') ? 'unsure' : 'refuted'
  // what one refuter may not clear alone: text that addresses the reviewer may have talked it out of it too, and one run
  // against every finder is no majority
  const kept =
    verdict !== 'refuted'
      ? undefined
      : found.class === ADDRESSING
        ? 'refuted, but a person settles this class'
        : blocks && samples > 1 && found.seen === samples
          ? `refuted, but all ${samples} finders reported it, and one refuter doesn't outweigh them`
          : undefined
  // a blocking class blocks until it is refuted: unsettled is not a pass
  return { ...found, verdict: kept ? 'unsure' : verdict, ...(kept ? { kept } : {}), blocking: blocks && (verdict !== 'refuted' || Boolean(kept)) }
}

/**
 * Reviews a pull request for shortcuts. Throws when it can't review it: gh, git, a diff too large or with nothing to read,
 * a judge that failed, or the time or money it may take ran out. What it throws says what was spent.
 */
export async function reviewPullRequest(repo: string, number: number, options: ReviewOptions): Promise<ShortcutReview> {
  const { timeoutMs = MAX_MINUTES * 60_000, signal } = options
  const stopping = new AbortController()
  const meter: Meter = { reported: 0, unsaid: new Set() }
  const stopped = () => stopping.abort(new RunError('the review was stopped'))
  const timer = setTimeout(() => stopping.abort(new RunError(`the review hit its time limit of ${timeoutMs / 60_000} minutes`)), timeoutMs)
  if (signal?.aborted) stopped()
  signal?.addEventListener('abort', stopped, { once: true })
  try {
    return await reviewed(repo, number, options, stopping.signal, meter)
  } catch (error) {
    // a judge or git killed at the limit fails for that reason, not its own
    const why = stopping.signal.aborted ? stopping.signal.reason : error
    throw new ReviewFailed(why instanceof Error ? why.message : String(why), meter.reported + unreportedOf(meter), unreportedOf(meter), { cause: error })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stopped)
    // the judges still running when one failed: nobody reads their answer
    stopping.abort()
  }
}

async function reviewed(repo: string, number: number, options: ReviewOptions, signal: AbortSignal, meter: Meter): Promise<ShortcutReview> {
  const { samples = 3, maxUsd = MAX_USD } = options
  // before any work
  const claude = await judgeBin()
  if ('refused' in claude) throw new RunError(claude.refused)
  const { files, ...material } = await readMaterial(repo, number, options.checkout, signal)
  const { pr, unread } = material

  const share = maxUsd / (samples + 1)
  const judge = async <T>(name: string, asked: Pick<JudgeOptions, 'model' | 'schema' | 'prompt'> & { maxUsd: number }) => {
    // held at its limit while it runs: one that is stopped, or whose answer can't be read, never says what it cost
    const held = { usd: asked.maxUsd }
    meter.unsaid.add(held)
    const judged = await runJudge<T>({ ...asked, cwd: tmpdir(), tools: [], effort: 'high', signal }).catch(error => {
      throw new RunError(`${name} failed: its answer can't be read (${(error as Error).message})`)
    })
    const cost = !judged.ok && judged.reason === 'prerequisite' ? 0 : judged.reported_usd
    if (cost !== undefined) {
      meter.unsaid.delete(held)
      meter.reported += cost
    }
    if (!judged.ok) throw new RunError(judged.overBudget ? `${name} hit its spending limit of $${asked.maxUsd.toFixed(2)}` : `${name} failed: ${judged.error}`)
    return judged.output
  }

  const prompt = finderPrompt(material)
  const found = await Promise.all(
    Array.from({ length: samples }, () =>
      judge<{ findings: Claim[] }>('a finder', { model: options.finderModel ?? 'claude-opus-5-5', schema: FINDER_SCHEMA, prompt, maxUsd: share }),
    ),
  )
  const grounded = found.map(({ findings }) => ground(findings, files, pr))
  const dropped = grounded
    .flatMap(g => g.dropped)
    .filter(
      (d, i, all) => all.findIndex(other => other.claim.file === d.claim.file && other.claim.class === d.claim.class && sameWords(other.claim, d.claim)) === i,
    )
  const groups = group(grounded.map(g => g.kept)).map((g, i) => ({
    ...g,
    id: `F${i + 1}`,
    claims: g.claims.map((claim, k): Numbered => ({ ...claim, id: g.claims.length > 1 ? `F${i + 1}${'abcdefgh'[k]}` : `F${i + 1}` })),
  }))

  const claims = groups.flatMap(g => g.claims)
  let verdicts: ReturnType<typeof answered> = new Map()
  if (claims.length) {
    const spent = meter.reported + unreportedOf(meter)
    if (spent >= maxUsd) throw new RunError(`the review hit its spending limit of $${maxUsd.toFixed(2)} before the refuter ran`)
    const refuted = await judge<{ verdicts: { id: string; verdict: Verdict; reason: string }[] }>('the refuter', {
      model: options.refuterModel ?? 'claude-sonnet-5-5',
      schema: REFUTER_SCHEMA,
      prompt: refuterPrompt(material, claims),
      maxUsd: maxUsd - spent,
    })
    verdicts = answered(
      claims.map(c => c.id),
      refuted.verdicts,
    )
  }
  const shortcuts = groups.map(g =>
    settle({ ...g, claims: g.claims.map(({ id, quote, why, fix }) => ({ id, quote, why, fix, ...verdicts.get(id)! })) }, samples),
  )
  const blocking = shortcuts.some(s => s.blocking) || dropped.some(d => d.blocking) || unread.some(blocksUnread)
  return {
    pr,
    blocking,
    shortcuts,
    dropped,
    unread,
    diffOnly: material.repo.diffOnly,
    samples,
    cost_usd: meter.reported + unreportedOf(meter),
    unreported_usd: unreportedOf(meter),
  }
}

/**
 * What a binary file is by its name when there is nothing in it to review: pictures, fonts, sound, film, documents and
 * archives. One NUL byte makes git call any file binary, so any other name, a source file's or none we know, blocks until
 * a person has looked.
 */
const INERT =
  /\.(png|jpe?g|gif|webp|avif|heic|ico|icns|bmp|tiff?|psd|woff2?|ttf|otf|eot|mp[34]|m4[av]|mov|webm|og[gv]|wav|flac|pdf|docx?|xlsx?|pptx?|zip|gz|tgz|br|7z)$/i
export const blocksUnread = (file: Unread) => file.why === 'unreadable'

/** The pull request as the judges get it, and its files as their quotes are held to: all git can show, the generated ones too. */
async function readMaterial(repo: string, number: number, checkout: string, signal: AbortSignal): Promise<Material & { files: DiffFile[] }> {
  const pr = await readPullRequest(repo, number, signal)
  const top = await untrustedGit(['rev-parse', '--show-toplevel'], { cwd: checkout, signal })
  if (!top.ok) throw new RunError(`${checkout} is not a git checkout`)
  const root = top.stdout.trim()
  // the remote that is the PR's repo (origin, or upstream in a fork's checkout): another repo's has another PR #N
  const remote = await remoteOf(root, repo)
  // the PR's head and base, whatever is checked out: pull/N/head reaches forks too
  const fetched = await untrustedGit(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--end-of-options', remote, pr.base, `pull/${number}/head`], {
    cwd: root,
    env: remoteEnv(),
    signal,
  })
  if (!fetched.ok) throw new RunError(`git fetch in ${root}: ${fetched.stderr}`)

  const range = `${pr.base}...${pr.head}`
  const raw = await reviewableDiff(range, root, signal)
  if (!raw.ok) throw new RunError(`git diff: ${raw.stderr}`)
  const files = parseDiff(raw.stdout)
  const { covered, lockfiles } = await changedPaths(range, root, signal)
  // a file git says changed and the diff doesn't show would go unread and unnamed
  const read = new Set(files.map(file => file.path))
  const lost = covered.filter(path => !read.has(path))
  if (lost.length)
    throw new RunError(`the diff of ${repo}#${number} couldn't be read: ${lost.map(path => JSON.stringify(path)).join(', ')} changed and isn't in it`)

  const { kept, generated } = await withoutGenerated(files, await baseFiles(pr.base, root, signal))
  const unread: Unread[] = [
    ...lockfiles.map(path => ({ path, why: 'lockfile' as const })),
    ...generated.map(path => ({ path, why: 'generated' as const })),
    ...kept.filter(file => file.binary).map(({ path }) => ({ path, why: INERT.test(path) ? ('binary' as const) : ('unreadable' as const) })),
    ...kept.filter(file => file.submodule).map(({ path }) => ({ path, why: 'submodule' as const })),
  ]
  const readable = kept.filter(file => !file.binary && !file.submodule)
  if (!readable.some(file => file.lines.length))
    throw new RunError(
      `${repo}#${number} has nothing a judge can read${unread.length ? `: only ${unread.map(file => `${JSON.stringify(file.path)} (${file.why})`).join(', ')}` : ''}`,
    )
  const diff = readable.map(file => file.section).join('')
  if (diff.length > MAX_DIFF)
    throw new RunError(
      `${repo}#${number}'s diff is ${diff.length} characters without lockfiles and generated files, over ${MAX_DIFF}: split it so it can be reviewed`,
    )
  return { pr, diff, unread, files, repo: await repoContext(readable, pr, root, signal) }
}
