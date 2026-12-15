// The benchmark that holds the shortcut review to known answers: every `must` shortcut found, and no blocking finding on
// a PR that has nothing to block. A change to the taxonomy, the prompts or the models runs it. The cases are a file of
// the caller's, never in this repo: they name real pull requests and what is wrong in them.
import { z } from 'zod'
import { RunError, untrustedGit } from '../shell/index.ts'
import { expandHome } from '../workspace/index.ts'
import { blocksUnread, type JudgedClaim, MAX_USD, ReviewFailed, reviewPullRequest, type ReviewOptions, type Shortcut, type ShortcutReview } from './review.ts'

const Expected = z.object({ class: z.array(z.string()).min(1), file: z.string(), must: z.boolean().default(false), note: z.string() })
/**
 * One merged pull request and what a review must find in it: `expect` names a class (or one of several) and a path the
 * finding names, and `must: true` ones are the bar. `blocking: false` marks a PR with nothing to block. The checkout is
 * ~/Projects/<repo> unless `path` says otherwise.
 */
const Case = z.object({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  pr: z.number().int().positive(),
  path: z.string().optional(),
  expect: z.array(Expected).default([]),
  blocking: z.boolean().optional(),
})
export type BenchCase = z.infer<typeof Case>

export async function readCases(file: string) {
  // no cases would pass with nothing measured
  return z
    .array(Case)
    .min(1)
    .parse(Bun.YAML.parse(await Bun.file(file).text()))
}

export interface Scored {
  case: BenchCase
  found: { note: string; must: boolean; by: string }[]
  /** `refuted`: it was found, and the refuter cleared it; `unchecked`: a claim of it blocked, but its quote isn't in the change */
  missed: { note: string; must: boolean; refuted?: string; unchecked?: string }[]
  /** what blocks a PR that should have nothing blocking */
  falseBlocking: string[]
  cost_usd: number
  /** the part of `cost_usd` claude never reported, counted at the most it could be */
  unreported_usd: number
  /** the review as it came out: what was paid for, to read again without paying again */
  review?: ShortcutReview
  /** why the PR couldn't be reviewed: every expected shortcut counts as missed */
  error?: string
  /** it was never started */
  notRun?: true
}

type Expectation = BenchCase['expect'][number]
const matches = (expected: Expectation, claim: { class: string; file: string }) => expected.class.includes(claim.class) && claim.file.includes(expected.file)

/** One claim of a finding: two problems grouped at one place are two, and each may be what a case expects. */
interface Answer {
  shortcut: Shortcut
  claim: JudgedClaim
}

/**
 * Which claim answers each expected shortcut: one claim answers one, so a single claim can't stand for two. A claim
 * already taken is given up when its shortcut has another to take, musts first, so as many as can be are found.
 */
function assign(expected: Expectation[], live: Answer[]) {
  const taken = new Map<Answer, number>()
  const take = (i: number, tried: Set<Answer>): boolean => {
    for (const answer of live) {
      if (tried.has(answer) || !matches(expected[i]!, answer.shortcut)) continue
      tried.add(answer)
      const holder = taken.get(answer)
      if (holder !== undefined && !take(holder, tried)) continue
      taken.set(answer, i)
      return true
    }
    return false
  }
  const order = [...expected.keys()].sort((a, b) => Number(expected[b]!.must) - Number(expected[a]!.must))
  for (const i of order) take(i, new Set())
  return new Map([...taken].map(([answer, i]) => [i, answer]))
}

/** What a review found of what the case expects: a standing or unsettled claim of one of its classes naming its path. */
export function score(c: BenchCase, review: ShortcutReview): Scored {
  const claims = review.shortcuts.flatMap(shortcut => shortcut.claims.map(claim => ({ shortcut, claim })))
  // a finding left to a person though refuted (`kept`) is live with all its claims
  const cleared = ({ shortcut, claim }: Answer) => claim.verdict === 'refuted' && !shortcut.kept
  const hits = assign(
    c.expect,
    claims.filter(answer => !cleared(answer)),
  )
  const found: Scored['found'] = []
  const missed: Scored['missed'] = []
  for (const [i, expected] of c.expect.entries()) {
    const { note, must } = expected
    const hit = hits.get(i)
    if (hit) {
      const { class: id, file, line } = hit.shortcut
      found.push({ note, must, by: `${hit.claim.id} ${id} ${file}${line ? `:${line}` : ''}` })
      continue
    }
    // found and then talked out of: the refuter's reason is what to calibrate
    const refuted = claims.find(answer => cleared(answer) && matches(expected, answer.shortcut))
    const unchecked = review.dropped.find(d => d.blocking && matches(expected, d.claim))
    missed.push({
      note,
      must,
      ...(refuted ? { refuted: `${refuted.claim.id}: ${refuted.claim.reason}` } : {}),
      ...(unchecked ? { unchecked: `${unchecked.claim.class} ${unchecked.claim.file}: ${unchecked.claim.why} (${unchecked.why})` } : {}),
    })
  }
  const falseBlocking =
    c.blocking === false
      ? [
          ...review.shortcuts.filter(s => s.blocking).map(s => `${s.id} ${s.class} ${s.file}: ${s.claims.map(claim => claim.why).join('; ')}`),
          ...review.dropped.filter(d => d.blocking).map(d => `unchecked ${d.claim.class} ${d.claim.file}: ${d.claim.why} (${d.why})`),
          ...review.unread.filter(blocksUnread).map(file => `unreadable ${file.path}`),
        ]
      : []
  return { case: c, found, missed, falseBlocking, cost_usd: review.cost_usd, unreported_usd: review.unreported_usd, review }
}

const checkoutOf = (c: BenchCase) => expandHome(c.path ?? `~/Projects/${c.repo}`)

const unscored = (c: BenchCase, error: string, cost = { cost_usd: 0, unreported_usd: 0 }): Scored => ({
  case: c,
  found: [],
  missed: c.expect.map(({ note, must }) => ({ note, must })),
  falseBlocking: [],
  ...cost,
  error,
})

export interface BenchOptions extends Omit<ReviewOptions, 'checkout'> {
  /**
   * The most the whole run may spend, USD. A case starts only when what is spent, what the running reviews may spend and
   * what it may spend itself (`maxUsd` each) fit in it. So the run passes it only where a judge passes its own limit,
   * which claude checks after each response: by about one response for each judge then running, two reviews'
   * worth, and for each one stopped before it said its cost, which counts at its own limit (`unreported_usd`).
   */
  maxRunUsd: number
  /** told each case as it ends, those never started last */
  onScored?: (s: Scored) => void
  /** what reviews a pull request: another one in a test */
  reviewer?: typeof reviewPullRequest
}

/**
 * Runs every case, two at a time, in their order. A case that can't be reviewed, or isn't started because the run's limit
 * is reached or it was stopped, fails the run: never a pass.
 */
export async function runBench(cases: BenchCase[], { maxRunUsd, onScored, reviewer = reviewPullRequest, ...options }: BenchOptions) {
  const maxUsd = options.maxUsd ?? MAX_USD
  if (maxRunUsd < maxUsd)
    throw new RunError(`the run may spend $${maxRunUsd.toFixed(2)}, less than the $${maxUsd.toFixed(2)} one review may: no case would start`)
  const queue = [...cases]
  const scored: Scored[] = []
  const add = (s: Scored) => {
    scored.push(s)
    onScored?.(s)
  }
  let spent = 0
  let held = 0
  let ended = Promise.withResolvers<void>()
  /** The next case once the limit has room for it; undefined when there is none, or nothing running can make room. */
  const next = async () => {
    for (;;) {
      if (!queue.length || options.signal?.aborted) return undefined
      // sums of cents aren't exact
      if (spent + held + maxUsd <= maxRunUsd + 1e-9) {
        held += maxUsd
        return queue.shift()
      }
      if (held === 0) return undefined
      await ended.promise
    }
  }
  // each checkout's repository, so two spellings of one checkout or two worktrees of one repo share the lock; read before
  // any case starts, so cases of one repo take its lock in their order
  const repositories = new Map<string, string>()
  for (const checkout of new Set(cases.map(checkoutOf))) {
    const common = await untrustedGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: checkout })
    if (common.ok) repositories.set(checkout, common.stdout.trim())
  }
  // one review per checkout at a time: two fetches in one repo race for its locks
  const busy = new Map<string, Promise<unknown>>()
  const inCheckout = <T>(checkout: string, work: () => Promise<T>) => {
    const done = (busy.get(checkout) ?? Promise.resolve()).then(work, work)
    busy.set(
      checkout,
      done.catch(() => undefined),
    )
    return done
  }
  const reviewed = async (c: BenchCase) => {
    const checkout = checkoutOf(c)
    const shared = repositories.get(checkout)
    if (!shared) return unscored(c, `${checkout} is not a git checkout`)
    try {
      return score(c, await inCheckout(shared, () => reviewer(c.repo, c.pr, { ...options, maxUsd, checkout })))
    } catch (error) {
      return unscored(
        c,
        error instanceof Error ? error.message : String(error),
        error instanceof ReviewFailed ? { cost_usd: error.cost_usd, unreported_usd: error.unreported_usd } : undefined,
      )
    }
  }
  const worker = async () => {
    for (let c = await next(); c; c = await next()) {
      const s = await reviewed(c)
      spent += s.cost_usd
      // nothing left running is exactly 0, whatever the sums of cents came to
      held = Math.abs(held - maxUsd) < 1e-9 ? 0 : held - maxUsd
      add(s)
      ended.resolve()
      ended = Promise.withResolvers()
    }
  }
  await Promise.all([worker(), worker()])
  const stopped = Boolean(options.signal?.aborted)
  const why = stopped
    ? 'not run: the benchmark was stopped'
    : `not run: $${spent.toFixed(2)} of the run's $${maxRunUsd.toFixed(2)} is spent, and a review may spend $${maxUsd.toFixed(2)}`
  for (const c of queue) add({ ...unscored(c, why), notRun: true })

  const expected = scored.flatMap(s => [...s.found, ...s.missed])
  const musts = { found: scored.flatMap(s => s.found).filter(e => e.must).length, of: expected.filter(e => e.must).length }
  // counted per PR: one bad review that blocks twice is still one PR wrongly held up
  const falseBlocking = scored.filter(s => s.falseBlocking.length).length
  const clean = scored.filter(s => s.case.blocking === false).length
  return {
    scored,
    must: musts,
    found: { found: scored.reduce((n, s) => n + s.found.length, 0), of: expected.length },
    falseBlocking,
    cost_usd: spent,
    unreported_usd: scored.reduce((sum, s) => sum + s.unreported_usd, 0),
    errors: scored.filter(s => s.error && !s.notRun).length,
    notRun: queue.length,
    stopped,
    // the bar: every must found, and blocking findings on at most one in ten of the PRs with nothing to block
    passed: !stopped && musts.found === musts.of && falseBlocking * 10 <= clean && scored.every(s => !s.error),
  }
}
