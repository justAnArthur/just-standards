import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type BenchCase, type BenchOptions, readCases, runBench, type Scored, score } from './bench.ts'
import { ReviewFailed, type Shortcut, type ShortcutReview } from './review.ts'

const shortcut = (over: Partial<Shortcut>): Shortcut => ({
  id: 'F1',
  class: 'S2',
  file: 'lib/forms/submit.ts',
  line: 75,
  blocking: true,
  seen: 2,
  verdict: 'stands',
  claims: [{ id: over.id ?? 'F1', quote: 'q', why: 'w', fix: 'f', verdict: over.verdict ?? 'stands', reason: 'r' }],
  ...over,
})

const review = (shortcuts: Shortcut[]): ShortcutReview => ({
  pr: { repo: 'a/b', number: 1, url: '', title: '', body: '', commits: [], base: 'x', head: 'y' },
  blocking: shortcuts.some(s => s.blocking),
  shortcuts,
  dropped: [],
  unread: [],
  diffOnly: [],
  samples: 2,
  cost_usd: 1.5,
  unreported_usd: 0,
})

describe('bench scoring', () => {
  const c: BenchCase = {
    repo: 'a/b',
    pr: 1,
    expect: [
      { class: ['S2'], file: 'submit.ts', must: true, note: 'host fallback' },
      { class: ['S7'], file: 'submit.ts', must: true, note: 'no rate limit' },
    ],
  }

  test('a standing or unsettled finding of the class naming the path is found; a refuted one is not', () => {
    const scored = score(c, review([shortcut({}), shortcut({ id: 'F2', class: 'S7', verdict: 'refuted' })]))
    expect(scored.found.map(f => f.note)).toEqual(['host fallback'])
    expect(scored.missed.map(m => m.note)).toEqual(['no rate limit'])
    expect(score(c, review([shortcut({ class: 'S7', verdict: 'unsure', blocking: false })])).found.map(f => f.note)).toEqual(['no rate limit'])
  })

  test('junk: one finding answers one expected shortcut, and is given to the one that has no other', () => {
    const wide = { class: ['S2', 'S7'], file: 'submit.ts', must: false, note: 'either' }
    const narrow = { class: ['S2'], file: 'submit.ts', must: true, note: 'host fallback' }
    const one = score({ ...c, expect: [wide, narrow] }, review([shortcut({})]))
    expect([one.found.map(f => f.note), one.missed.map(m => m.note)]).toEqual([['host fallback'], ['either']])
    const both = score({ ...c, expect: [narrow, wide] }, review([shortcut({}), shortcut({ id: 'F2', class: 'S7' })]))
    expect(both.found.map(f => f.by.slice(0, 5))).toEqual(['F1 S2', 'F2 S7'])
    const twice = score({ ...c, expect: [narrow, { ...narrow, note: 'again' }] }, review([shortcut({})]))
    expect(twice.missed.map(m => m.note)).toEqual(['again'])
  })

  test('two claims grouped as one finding each answer an expected shortcut; a refuted one answers none', () => {
    const entry = { class: ['S2'], file: 'submit.ts', must: true }
    const pair = {
      ...c,
      expect: [
        { ...entry, note: 'host fallback' },
        { ...entry, note: 'swallowed error' },
      ],
    }
    const claim = { quote: 'q', fix: 'f', reason: 'cleared', why: 'w' }
    const both = shortcut({
      claims: [
        { ...claim, id: 'F1a', verdict: 'stands' },
        { ...claim, id: 'F1b', verdict: 'unsure' },
      ],
    })
    expect(
      score(pair, review([both]))
        .found.map(f => f.by.slice(0, 3))
        .sort(),
    ).toEqual(['F1a', 'F1b'])
    const one = score(
      pair,
      review([
        shortcut({
          claims: [
            { ...claim, id: 'F1a', verdict: 'stands' },
            { ...claim, id: 'F1b', verdict: 'refuted' },
          ],
        }),
      ]),
    )
    expect(one.found).toHaveLength(1)
    expect(one.missed).toEqual([{ note: 'swallowed error', must: true, refuted: 'F1b: cleared' }])
    // refuted, but left to a person: still a finding
    const kept = shortcut({ verdict: 'unsure', kept: 'all finders reported it', claims: [{ ...claim, id: 'F1', verdict: 'refuted' }] })
    expect(score(pair, review([kept])).found).toHaveLength(1)
  })

  test('junk: an unchecked blocking claim of an expected shortcut is shown beside it, and not counted as found', () => {
    const dropped = [{ claim: { class: 'S2', file: 'lib/forms/submit.ts', quote: 'q', why: 'the host', fix: 'f' }, why: 'not in the diff', blocking: true }]
    const scored = score(c, { ...review([]), dropped })
    expect(scored.found).toEqual([])
    expect(scored.missed.map(m => m.unchecked)).toEqual(['S2 lib/forms/submit.ts: the host (not in the diff)', undefined])
  })

  test('junk: an unchecked blocking claim on a PR with nothing to block is a false positive too', () => {
    const dropped = [{ claim: { class: 'S2', file: 'a.ts', quote: 'q', why: 'w', fix: 'f' }, why: 'not in the diff', blocking: true }]
    expect(score({ repo: 'a/b', pr: 2, expect: [], blocking: false }, { ...review([]), dropped }).falseBlocking).toHaveLength(1)
  })

  test('a blocking finding on a PR with nothing to block is a false positive', () => {
    expect(score({ repo: 'a/b', pr: 2, expect: [], blocking: false }, review([shortcut({})])).falseBlocking).toHaveLength(1)
    expect(score({ repo: 'a/b', pr: 2, expect: [], blocking: false }, review([shortcut({ blocking: false })])).falseBlocking).toEqual([])
  })

  test('reads a file of cases; one with none in it is refused, not passed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bench-cases-'))
    try {
      const file = join(dir, 'cases.yml')
      await Bun.write(
        file,
        `- { repo: a/b, pr: 1, expect: [{ class: [S2], file: submit.ts, must: true, note: host fallback }] }\n- { repo: a/b, pr: 2, blocking: false }\n`,
      )
      expect(await readCases(file)).toEqual([
        { repo: 'a/b', pr: 1, expect: [{ class: ['S2'], file: 'submit.ts', must: true, note: 'host fallback' }] },
        { repo: 'a/b', pr: 2, expect: [], blocking: false },
      ])
      await Bun.write(file, '[]')
      expect(readCases(file)).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('a run of the benchmark', () => {
  let dir = ''
  const repos = ['one', 'two', 'three']
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'bench-run-'))
    for (const repo of repos) Bun.spawnSync(['git', 'init', '-q', join(dir, repo)])
  })
  afterAll(() => rm(dir, { recursive: true, force: true }))

  const entry = (pr: number, repo: string, over: Partial<BenchCase> = {}): BenchCase => ({ repo: `a/${repo}`, pr, path: join(dir, repo), expect: [], ...over })
  type Reviewer = NonNullable<BenchOptions['reviewer']>
  /** A reviewer that answers with `answer`, and what it saw: the order cases start in, and the most at once, in all and in one checkout. */
  const fake = (answer: (pr: number) => ShortcutReview | Error, ms: (pr: number) => number = () => 10) => {
    const seen = { started: [] as number[], most: 0, mostInOne: 0, maxUsd: [] as (number | undefined)[] }
    const running: string[] = []
    const reviewer: Reviewer = async (_repo, pr, options) => {
      running.push(options.checkout)
      seen.started.push(pr)
      seen.maxUsd.push(options.maxUsd)
      seen.most = Math.max(seen.most, running.length)
      seen.mostInOne = Math.max(seen.mostInOne, running.filter(path => path === options.checkout).length)
      await Bun.sleep(ms(pr))
      running.splice(running.indexOf(options.checkout), 1)
      const answered = answer(pr)
      if (answered instanceof Error) throw answered
      return answered
    }
    return { seen, reviewer }
  }
  const costing = (cost_usd: number) => ({ ...review([]), cost_usd })

  test('cases start in their order, two at a time, one in a checkout; each is told as it ends', async () => {
    const { seen, reviewer } = fake(
      () => costing(1),
      pr => (pr === 1 ? 300 : 20),
    )
    const told: number[] = []
    const result = await runBench([entry(1, 'one'), entry(2, 'two'), entry(3, 'three')], { maxRunUsd: 100, reviewer, onScored: s => told.push(s.case.pr) })
    expect(seen).toMatchObject({ started: [1, 2, 3], most: 2 })
    expect(told).toEqual([2, 3, 1])
    expect(result).toMatchObject({ cost_usd: 3, notRun: 0, errors: 0, stopped: false, passed: true })
    expect(result.scored[0]?.review?.cost_usd).toBe(1)

    const same = fake(() => costing(1))
    await runBench([entry(1, 'one'), entry(2, 'one'), entry(3, 'one')], { maxRunUsd: 100, reviewer: same.reviewer })
    expect(same.seen).toMatchObject({ started: [1, 2, 3], mostInOne: 1 })
  })

  test('junk: a case that fails keeps its cost in the total, frees its checkout, and fails the run', async () => {
    const { seen, reviewer } = fake(pr => (pr === 1 ? new ReviewFailed('the refuter failed', 1.25, 0.25) : costing(2)))
    const result = await runBench([entry(1, 'one'), entry(2, 'one'), entry(3, 'nowhere')], { maxRunUsd: 100, reviewer })
    expect(seen.started).toEqual([1, 2])
    const of = (pr: number) => result.scored.find(s => s.case.pr === pr)
    expect(of(1)).toMatchObject({ error: 'the refuter failed', cost_usd: 1.25, unreported_usd: 0.25 })
    expect(of(3)).toMatchObject({ error: expect.stringContaining('is not a git checkout'), cost_usd: 0 })
    expect(result).toMatchObject({ cost_usd: 3.25, unreported_usd: 0.25, errors: 2, passed: false })
  })

  test('junk: no case starts that could take the run over its limit; those left are not run, and the run fails', async () => {
    const cases = [1, 2, 3, 4, 5].map(pr => entry(pr, repos[pr % 3]!))
    // each may spend 4 and spends 3: two fit in 10 at once, then one beside the 6 spent, and after 9 none
    const { seen, reviewer } = fake(() => costing(3))
    const told: Scored[] = []
    const result = await runBench(cases, { maxRunUsd: 10, maxUsd: 4, reviewer, onScored: s => told.push(s) })
    expect(seen.started).toEqual([1, 2, 3])
    expect(seen.maxUsd).toEqual([4, 4, 4])
    expect(result).toMatchObject({ cost_usd: 9, notRun: 2, errors: 0, passed: false })
    expect(told.slice(3).map(s => [s.case.pr, s.notRun, s.error])).toEqual(
      [4, 5].map(pr => [pr, true, "not run: $9.00 of the run's $10.00 is spent, and a review may spend $4.00"]),
    )
  })

  test('a case that does not fit beside a running one waits for what that one really costs', async () => {
    const { seen, reviewer } = fake(() => costing(0.1))
    const result = await runBench(
      [1, 2, 3, 4].map(pr => entry(pr, repos[pr % 3]!)),
      { maxRunUsd: 1.5, maxUsd: 1, reviewer },
    )
    expect(seen).toMatchObject({ started: [1, 2, 3, 4], most: 1 })
    expect(result).toMatchObject({ notRun: 0, passed: true })
    expect(result.cost_usd).toBeCloseTo(0.4)
    expect(runBench([entry(1, 'one')], { maxRunUsd: 0.5, maxUsd: 1, reviewer })).rejects.toThrow('no case would start')
  })

  test('a stopped run keeps what it has, names what it did not run, and does not pass', async () => {
    const stopping = new AbortController()
    const { seen, reviewer } = fake(() => (stopping.abort(), costing(1)))
    const result = await runBench([entry(1, 'one'), entry(2, 'one'), entry(3, 'one')], { maxRunUsd: 10, reviewer, signal: stopping.signal })
    expect(seen.started).toEqual([1])
    expect(result).toMatchObject({ stopped: true, cost_usd: 1, notRun: 2, passed: false })
  })

  test('the bar: every must found, and at most one in ten clean PRs blocked', async () => {
    const must = { expect: [{ class: ['S2'], file: 'submit.ts', must: true, note: 'host fallback' }] }
    const clean = Array.from({ length: 10 }, (_, i) => entry(i + 2, repos[i % 3]!, { blocking: false }))
    const passes = async (blocked: number[], found = true) => {
      const { reviewer } = fake(
        pr => review((pr === 1 && found) || blocked.includes(pr) ? [shortcut({})] : []),
        () => 0,
      )
      return (await runBench([entry(1, 'one', must), ...clean], { maxRunUsd: 1000, reviewer })).passed
    }
    expect(await passes([])).toBe(true)
    expect(await passes([5])).toBe(true)
    expect(await passes([5, 6])).toBe(false)
    expect(await passes([], false)).toBe(false)
  })
})
