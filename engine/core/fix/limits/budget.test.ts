import { expect, test } from 'bun:test'
import { AiBudgetSpent, commandBudget, lookUsd } from '../../checks/index.ts'
import type { RunRecord } from '../../workspace/index.ts'
import { leastReview, runBudget, workerPart } from './budget.ts'

/** A run's record so far, as far as its budget reads it, and the budget over it. */
function run(maxUsd: number, mode: 'fix' | 'propose' = 'fix', looks?: Parameters<typeof runBudget>[3]) {
  const record = {} as RunRecord
  return { record, budget: runBudget(record, maxUsd, mode, looks) }
}

test('the worker is given 60% of the cap, and all of it in a proposal run, which nobody reviews', () => {
  expect(run(10).budget.workerUsd).toBe(6)
  expect(run(10, 'propose').budget.workerUsd).toBe(10)
})

test('the reviews have 40% of the cap between them, less what the worker went over its own part, never below nothing', () => {
  const { budget } = run(10)
  expect(budget.reviewLeft()).toBe(4)
  budget.worked(4)
  expect(budget.reviewLeft()).toBe(4)
  budget.reviewed({ cost_usd: 1 })
  expect(budget.reviewLeft()).toBe(3)
  budget.worked(6.5)
  expect(budget.reviewLeft()).toBe(2.5)
  budget.worked(9.5)
  expect(budget.reviewLeft()).toBe(0)
})

test('a round costs what the session’s cost grew by, and its review when it had one', () => {
  const { record, budget } = run(10)
  budget.worked(1)
  budget.worked(3)
  budget.reviewed({ cost_usd: 0.5 })
  budget.worked(3.25)
  budget.reviewed({ cost_usd: 1 })
  expect(record.spent).toEqual([{ worker_usd: 1 }, { worker_usd: 2, review_usd: 0.5 }, { worker_usd: 0.25, review_usd: 1 }])
  expect(record).toMatchObject({ cost_usd: 3.25, review_cost_usd: 1.5 })
})

test('a cost that isn’t reported changes nothing that was counted', () => {
  const { record, budget } = run(10)
  budget.worked(undefined)
  budget.reviewed({})
  expect(record.cost_usd).toBeUndefined()
  expect(record.review_cost_usd).toBeUndefined()
  // left out, not 0: nobody knows what it was
  expect(record.spent).toEqual([{}])
  budget.worked(2)
  budget.worked(undefined)
  expect(record.cost_usd).toBe(2)
  expect(record.spent?.at(-1)).toEqual({})
  expect(budget.reviewLeft()).toBe(4)
  // it may have used all of it
  expect(budget.another()).toBe('unsaid')
})

test('another round fits as long as half of the first one does in the worker’s own part', () => {
  const fits = run(10).budget
  fits.worked(4)
  expect(fits.another()).toBe('fits')
  const over = run(10).budget
  over.worked(4.1)
  expect(over.another()).toBe('too_big')
  // of the first one, however little the last one cost
  const later = run(10).budget
  later.worked(3.8)
  expect(later.another()).toBe('fits')
  later.worked(4.3)
  expect(later.another()).toBe('too_big')
})

test('a review that none came before is taken to cost at least what one starts with', () => {
  const at = (reviewUsd: number) => {
    const { record, budget } = run(1, 'fix', { reviewUsd })
    record.review_cost_usd = 0.2
    budget.worked(0.03)
    return budget.another()
  }
  expect(at(0.19)).toBe('fits')
  expect(at(0.21)).toBe('too_big')
})

test('a round that ended at a failing check still expects a review like the last there was', () => {
  const { budget } = run(10)
  budget.worked(1)
  budget.reviewed({ cost_usd: 2.2 })
  budget.worked(1.5)
  expect(budget.another()).toBe('too_big')
})

test('checks that somebody else pays are held at the judges’ part until they say what they cost', async () => {
  const kept: (number | undefined)[] = []
  const record = {} as RunRecord
  const budget = runBudget(record, 10, 'fix', { beforeUsd: 0.5, keep: async () => void kept.push(record.uncounted_usd) })
  expect(await budget.outside.begins()).toBe(1)
  expect(kept).toEqual([1])
  await budget.outside.cost(0.3)
  expect(record).toMatchObject({ uncounted_usd: undefined, check_cost_usd: 0.8 })
  expect(await budget.outside.begins()).toBeCloseTo(0.7, 10)
  // more than was given is written down as it is, and there is nothing for another
  await budget.outside.cost(50)
  expect(record.check_cost_usd).toBeCloseTo(50.8, 10)
  expect(await budget.outside.begins()).toBe(0)
  expect(budget.reviewLeft()).toBe(0)
  expect(budget.another()).toBe('too_big')
})

test('the part for the reviews is the worker’s to say', () => {
  const { budget } = run(0.2, 'fix', { share: 0.8, reviewUsd: 0.05 })
  expect(budget.workerUsd).toBeCloseTo(0.04, 10)
  expect(budget.reviewLeft()).toBeCloseTo(0.16, 10)
  expect(workerPart(10, 'fix', {})).toBe(6)
  expect(workerPart(10, 'propose', { share: 0.8 })).toBe(10)
})

test('another round fits while a review like the last one fits in the reviews’ part, and not past it', () => {
  const fits = run(10).budget
  fits.worked(1)
  fits.reviewed({ cost_usd: 2 })
  expect(fits.another()).toBe('fits')
  const over = run(10).budget
  over.worked(1)
  over.reviewed({ cost_usd: 2.5 })
  expect(over.another()).toBe('too_big')
})

test('a round that was not reviewed expects a review of two thirds of its worker', () => {
  // the worker at 3 of 6 expects a review of 2, of the 4 less the earlier ones
  const at = (earlier: number) => {
    const { record, budget } = run(10)
    record.review_cost_usd = earlier
    budget.worked(3)
    return budget.another()
  }
  expect(at(1.99)).toBe('fits')
  expect(at(2.01)).toBe('too_big')
})

test('a cap of 0.2 has room for one round of 0.093 and its review of 0.062, not for a second', () => {
  const { budget } = run(0.2)
  expect(budget.workerUsd).toBeCloseTo(0.12, 10)
  budget.worked(0.093)
  expect(budget.reviewLeft()).toBeCloseTo(0.08, 10)
  budget.reviewed({ cost_usd: 0.062 })
  expect(budget.reviewLeft()).toBeCloseTo(0.018, 10)
  expect(budget.another()).toBe('too_big')
})

test('the AI judges take from the reviews’ part, at most a tenth of the cap over all rounds', async () => {
  const { record, budget } = run(1)
  const hold = await budget.judges.reserve('claude-haiku-5')
  await hold.settle(0.015)
  await budget.judges.spend(0.005)
  expect(record.check_cost_usd).toBeCloseTo(0.02, 10)
  expect(budget.reviewLeft()).toBeCloseTo(0.38, 10)
  await budget.judges.spend(0.07)
  // 0.01 of the tenth is free: one more call starts, and what it needs beyond that is the reviews'
  const last = await budget.judges.reserve('claude-haiku-5')
  await last.settle(0.015)
  await expect(budget.judges.reserve('claude-haiku-5')).rejects.toBeInstanceOf(AiBudgetSpent)
  expect(record.check_cost_usd).toBeCloseTo(0.105, 10)
})

test('what never said its cost is uncounted with the most it can have been, and takes from the reviews’ part unless the worker’s', () => {
  const { record, budget } = run(10)
  budget.reviewed({ uncounted_usd: 1 })
  expect(record.uncounted_usd).toBe(1)
  expect(budget.reviewLeft()).toBe(3)
  budget.turnBegins()
  expect(record.uncounted_usd).toBe(7)
  expect(budget.reviewLeft()).toBe(3)
})

test('a silent worker may have used what was left of its limit, and a later report replaces that', () => {
  const { record, budget } = run(10)
  budget.worked(2)
  budget.worked(undefined)
  expect(record.uncounted_usd).toBe(4)
  expect(budget.another()).toBe('unsaid')
  budget.worked(3)
  expect(record.uncounted_usd).toBeUndefined()
  expect(budget.another()).toBe('fits')
})

test('the last review counts with what it never said, when another round is weighed', () => {
  const { budget } = run(10)
  budget.worked(1)
  budget.reviewed({ uncounted_usd: 4 })
  expect(budget.another()).toBe('too_big')
})

test('a judge whose call holds more than the reviews’ part has left is refused, and nothing is counted for it', async () => {
  const { record, budget } = run(1)
  budget.reviewed({ uncounted_usd: 0.39 })
  expect(budget.judgeRefused()).toBe(false)
  await expect(budget.judges.reserve('claude-haiku-5')).rejects.toBeInstanceOf(AiBudgetSpent)
  expect(budget.judgeRefused()).toBe(true)
  expect(record.check_cost_usd).toBeUndefined()
})

test('judges asked at once share what the reviews’ part has left', async () => {
  const { budget } = run(1)
  // 0.03 is left: one call of 0.02 fits in it, not two, and the second waits for what the first gives back
  budget.reviewed({ uncounted_usd: 0.37 })
  const first = await budget.judges.reserve('claude-haiku-5')
  const second = budget.judges.reserve('claude-haiku-5')
  const third = budget.judges.reserve('claude-haiku-5')
  expect(await Promise.race([second.then(() => 'started'), Bun.sleep(20).then(() => 'waits')])).toBe('waits')
  await first.settle(0.002)
  await (await second).settle(0.015)
  await expect(third).rejects.toBeInstanceOf(AiBudgetSpent)
})

test('another round asks that a look like the last one still fits the judges’ tenth of the cap', async () => {
  const after = async (looked: number) => {
    const { budget } = run(10)
    budget.worked(1)
    await budget.judges.spend(looked)
    return budget.another()
  }
  expect(await after(0.5)).toBe('fits')
  expect(await after(0.51)).toBe('too_big')
})

test('at the smallest cap a check that asks a judge for each of four languages has them all answer', async () => {
  const { record, budget } = run(0.2)
  let [running, most] = [0, 0]
  await Promise.all(
    [1, 2, 3, 4].map(async () => {
      const hold = await budget.judges.reserve('haiku')
      most = Math.max(most, ++running)
      await Bun.sleep(5)
      running--
      await hold.settle(0.002)
    }),
  )
  // no more at once than the reviews' part can hold
  expect(most).toBeLessThanOrEqual(4)
  expect(record.check_cost_usd).toBeCloseTo(0.008, 10)
  expect(budget.judgeRefused()).toBe(false)
})

test('a command’s budget lets a call wait for those under way, and never passes its sum', async () => {
  const budget = commandBudget({ usd: 0.03, callUsd: 0.02 })
  const first = await budget.reserve('haiku')
  const second = budget.reserve('haiku')
  await first.settle(0.005)
  await (await second).settle(0.01)
  // 0.015 is left: less than a call may need, and nothing under way gives any back
  await expect(budget.reserve('haiku')).rejects.toBeInstanceOf(AiBudgetSpent)
})

test('a hold given back twice counts once', async () => {
  const { record, budget } = run(1)
  const hold = await budget.judges.reserve('haiku')
  await hold.settle(0.01)
  await hold.settle(0.01)
  expect(record.check_cost_usd).toBeCloseTo(0.01, 10)
})

test('judges still under way are waited for; of a stopped run’s, what never says counts with all it holds', async () => {
  const { record, budget } = run(10)
  const hold = await budget.judges.reserve('sonnet')
  setTimeout(() => void hold.settle(0.03), 30)
  await budget.judgesDone()
  expect(record).toMatchObject({ check_cost_usd: 0.03 })
  await budget.judges.reserve('sonnet')
  await budget.judgesDone(AbortSignal.abort())
  expect(record.uncounted_usd).toBeCloseTo(0.1, 10)
}, 10_000)

test('a session’s cost never goes down, and a late one adds to the round before', () => {
  const { record, budget } = run(10)
  budget.worked(3)
  budget.worked(2)
  expect(record.cost_usd).toBe(3)
  expect(record.spent).toEqual([{ worker_usd: 3 }, { worker_usd: 0 }])
  budget.worked(3.5, true)
  expect(record.cost_usd).toBe(3.5)
  expect(record.spent).toEqual([{ worker_usd: 3 }, { worker_usd: 0.5 }])
})

test('what a look before the run cost is part of its cap, and not of the judges’ tenth', async () => {
  const { record, budget } = run(1, 'fix', { beforeUsd: 0.1 })
  expect(record.check_cost_usd).toBe(0.1)
  expect(budget.reviewLeft()).toBeCloseTo(0.3, 10)
  await (await budget.judges.reserve('haiku')).settle(0.01)
  expect(record.check_cost_usd).toBeCloseTo(0.11, 10)
})

test('a review starts with half of what a judge’s call on its model may need, or not at all', () => {
  expect([leastReview('haiku'), leastReview('claude-sonnet-5-6'), leastReview('opus')]).toEqual([0.01, 0.05, 0.1])
})

test('an item’s look before a run gets what is left of the judges’ tenth, and one call on Haiku', () => {
  expect(lookUsd(1.2, 0)).toBeCloseTo(0.14, 10)
  expect(lookUsd(1.2, 0.11)).toBeCloseTo(0.03, 10)
  expect(lookUsd(1.2, 0.12)).toBe(0)
})

test('a proposal run and the look before it stay within the cap together', () => {
  const { record, budget } = run(10, 'propose', { beforeUsd: 1 })
  expect(budget.workerUsd).toBe(9)
  budget.turnBegins()
  expect((record.check_cost_usd ?? 0) + (record.uncounted_usd ?? 0)).toBe(10)
})

test('what a part may spend is told before it starts, and what it cost takes that place', async () => {
  const kept: (number | undefined)[] = []
  const record = {} as RunRecord
  const budget = runBudget(record, 10, 'fix', { keep: async () => void kept.push(record.uncounted_usd) })
  budget.turnBegins()
  expect(record.uncounted_usd).toBe(6)
  budget.worked(1)
  expect(record.uncounted_usd).toBeUndefined()
  const hold = await budget.judges.reserve('sonnet')
  // written down before the judge is asked
  expect(kept).toEqual([expect.closeTo(0.1, 10)])
  await hold.settle(0.02)
  expect(record.uncounted_usd).toBeUndefined()
  budget.reviewBegins(3)
  budget.turnBegins()
  expect(record.uncounted_usd).toBe(8)
  budget.reviewed({ cost_usd: 1 })
  budget.neverBegan()
  expect(record.uncounted_usd).toBeUndefined()
})

test('a small cap pays for a judge for each of four languages, as long as the review keeps what it starts with', async () => {
  const { budget } = run(0.2, 'fix', { reviewUsd: 0.05 })
  for (const usd of [0.01, 0.01, 0.009]) await (await budget.judges.reserve('haiku')).settle(usd)
  await (await budget.judges.reserve('haiku')).settle(0.001)
  await expect(budget.judges.reserve('haiku')).rejects.toBeInstanceOf(AiBudgetSpent)
  expect(budget.reviewLeft()).toBeGreaterThanOrEqual(0.05 - 1e-9)
})

test('a judge that waits for its turn isn’t asked once the run was stopped', async () => {
  const stop = new AbortController()
  const { record, budget } = run(0.2, 'fix', { reviewUsd: 0.06, signal: stop.signal })
  const first = await budget.judges.reserve('haiku')
  const second = budget.judges.reserve('haiku')
  stop.abort()
  await first.settle(0.001)
  await expect(second).rejects.toBeInstanceOf(AiBudgetSpent)
  expect(record.uncounted_usd).toBeUndefined()
})

test('the look before a fix never gets more than what isn’t the worker’s', () => {
  expect(lookUsd(0.01, 0)).toBeCloseTo(0.004, 10)
  expect(lookUsd(0.2, 0)).toBeCloseTo(0.04, 10)
})

test('what the look before the fix cost comes from the worker’s part, where the reviews’ part can’t give it', () => {
  const kept = { reviewUsd: 0.05, lookUsd: 0.02 }
  // a tenth of a dollar: the reviews' part gives it
  expect(run(1, 'fix', { ...kept, beforeUsd: 0.1 }).budget.workerUsd).toBeCloseTo(0.6, 10)
  const { budget } = run(0.2, 'fix', { ...kept, beforeUsd: 0.03 })
  expect(budget.workerUsd).toBeCloseTo(0.1, 10)
  expect(budget.reviewLeft()).toBeCloseTo(0.07, 10)
  expect(run(10, 'fix', { beforeUsd: 9 }).budget.workerUsd).toBeCloseTo(1, 10)
  expect(run(1, 'propose', { beforeUsd: 2 }).budget.workerUsd).toBe(0)
})

test('a judge that the record couldn’t tell of isn’t asked, and gives back what it held', async () => {
  const { record, budget } = run(10, 'fix', { keep: () => Promise.reject(new Error('disk full')) })
  await expect(budget.judges.reserve('haiku')).rejects.toThrow('disk full')
  await budget.judgesDone()
  expect(record.uncounted_usd).toBeUndefined()
  expect(record.check_cost_usd).toBeUndefined()
})
