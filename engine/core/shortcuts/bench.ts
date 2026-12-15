// The benchmark that holds the shortcut review to known answers: every `must` shortcut found, and no blocking finding on
// a PR that has nothing to block. A change to the taxonomy, the prompts or the models runs it. The cases are a file of
// the caller's, never in this repo: they name real pull requests and what is wrong in them.
import { z } from 'zod'
import { RunError, untrustedGit } from '../shell/index.ts'
import { expandHome } from '../workspace/index.ts'
import { reviewPullRequest, type ReviewOptions, type Shortcut, type ShortcutReview } from './review.ts'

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
  missed: { note: string; must: boolean; refuted?: string }[]
  /** blocking findings on a PR that should have none */
  falseBlocking: string[]
  cost_usd: number
  /** why the PR couldn't be reviewed: every expected shortcut counts as missed */
  error?: string
}

const answers = (s: Shortcut, expected: BenchCase['expect'][number]) => expected.class.includes(s.class) && s.file.includes(expected.file)

/**
 * Which finding answers each expected shortcut: one finding answers one, so a single finding can't stand for two. A
 * finding already taken is given up when its shortcut has another to take, musts first, so as many as can be are found.
 */
function assign(expected: BenchCase['expect'], live: Shortcut[]) {
  const taken = new Map<Shortcut, number>()
  const take = (i: number, tried: Set<Shortcut>): boolean => {
    for (const s of live) {
      if (tried.has(s) || !answers(s, expected[i]!)) continue
      tried.add(s)
      const holder = taken.get(s)
      if (holder !== undefined && !take(holder, tried)) continue
      taken.set(s, i)
      return true
    }
    return false
  }
  const order = [...expected.keys()].sort((a, b) => Number(expected[b]!.must) - Number(expected[a]!.must))
  for (const i of order) take(i, new Set())
  return new Map([...taken].map(([s, i]) => [i, s]))
}

/** What a review found of what the case expects: a standing or unsettled finding of one of its classes naming its path. */
export function score(c: BenchCase, review: ShortcutReview): Scored {
  const found: Scored['found'] = []
  const missed: Scored['missed'] = []
  const hits = assign(
    c.expect,
    review.shortcuts.filter(s => s.verdict !== 'refuted'),
  )
  c.expect.forEach((expected, i) => {
    const hit = hits.get(i)
    if (hit) found.push({ note: expected.note, must: expected.must, by: `${hit.id} ${hit.class} ${hit.file}${hit.line ? `:${hit.line}` : ''}` })
    else {
      // found and then talked out of: the refuter's reason is what to calibrate
      const refuted = review.shortcuts.find(s => s.verdict === 'refuted' && answers(s, expected))
      missed.push({
        note: expected.note,
        must: expected.must,
        ...(refuted ? { refuted: `${refuted.id}: ${refuted.claims.map(claim => claim.reason).join('; ')}` } : {}),
      })
    }
  })
  const falseBlocking =
    c.blocking === false
      ? [
          ...review.shortcuts.filter(s => s.blocking).map(s => `${s.id} ${s.class} ${s.file}: ${s.claims.map(claim => claim.why).join('; ')}`),
          ...review.dropped.filter(d => d.blocking).map(d => `unchecked ${d.claim.class} ${d.claim.file}: ${d.claim.why} (${d.why})`),
        ]
      : []
  return { case: c, found, missed, falseBlocking, cost_usd: review.cost_usd }
}

/** Runs every case, two at a time; a case that can't be reviewed is an error of the run, never a pass. */
export async function runBench(cases: BenchCase[], options: Omit<ReviewOptions, 'checkout'> = {}, onScored?: (s: Scored) => void) {
  const queue = [...cases]
  const scored: Scored[] = []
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
  const worker = async () => {
    for (let c = queue.shift(); c && !options.signal?.aborted; c = queue.shift()) {
      const checkout = expandHome(c.path ?? `~/Projects/${c.repo}`)
      let s: Scored
      try {
        // keyed on the repository, so two spellings of one checkout or two worktrees of one repo share the lock
        const common = await untrustedGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: checkout })
        if (!common.ok) throw new Error(`${checkout} is not a git checkout`)
        s = score(c, await inCheckout(common.stdout.trim(), () => reviewPullRequest(c.repo, c.pr, { ...options, checkout })))
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error)
        s = { case: c, found: [], missed: c.expect.map(e => ({ note: e.note, must: e.must })), falseBlocking: [], cost_usd: 0, error: why }
      }
      scored.push(s)
      onScored?.(s)
    }
  }
  await Promise.all([worker(), worker()])
  if (options.signal?.aborted) throw new RunError('the benchmark was stopped')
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
    cost_usd: scored.reduce((sum, s) => sum + s.cost_usd, 0),
    // the bar: every must found, and blocking findings on at most one in ten of the PRs with nothing to block
    errors: scored.filter(s => s.error).length,
    passed: musts.found === musts.of && falseBlocking * 10 <= clean && scored.every(s => !s.error),
  }
}
