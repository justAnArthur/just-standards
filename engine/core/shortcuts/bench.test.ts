import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type BenchCase, readCases, score } from './bench.ts'
import type { Shortcut, ShortcutReview } from './review.ts'

const shortcut = (over: Partial<Shortcut>): Shortcut => ({
  id: 'F1',
  class: 'S2',
  file: 'lib/forms/submit.ts',
  line: 75,
  blocking: true,
  seen: 2,
  verdict: 'stands',
  claims: [{ id: 'F1', quote: 'q', why: 'w', fix: 'f', verdict: 'stands', reason: 'r' }],
  ...over,
})

const review = (shortcuts: Shortcut[]): ShortcutReview => ({
  pr: { repo: 'a/b', number: 1, url: '', title: '', body: '', commits: [], base: 'x', head: 'y' },
  blocking: shortcuts.some(s => s.blocking),
  shortcuts,
  dropped: [],
  unread: [],
  samples: 2,
  cost_usd: 1.5,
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
