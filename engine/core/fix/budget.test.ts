import { expect, test } from 'bun:test'
import { AiBudgetSpent } from '../checks/index.ts'
import type { RunRecord } from '../workspace/index.ts'
import { runBudget } from './budget.ts'

/** A run's record so far, as far as its budget reads it, and the budget over it. */
function run(maxUsd: number, mode: 'fix' | 'propose' = 'fix') {
  const record = {} as RunRecord
  return { record, budget: runBudget(record, maxUsd, mode) }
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
  expect(record.spent).toEqual([{ worker_usd: 0, review_usd: 0 }])
  budget.worked(2)
  budget.worked(undefined)
  expect(record.cost_usd).toBe(2)
  expect(record.spent?.at(-1)).toEqual({ worker_usd: 0 })
  expect(budget.reviewLeft()).toBe(4)
  // it may have used all of it
  expect(budget.another()).toBe('unsaid')
})

test('another round fits up to the worker’s own limit, and not past it', () => {
  const fits = run(10).budget
  fits.worked(3)
  expect(fits.another()).toBe('fits')
  const over = run(10).budget
  over.worked(3.5)
  expect(over.another()).toBe('too_big')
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
  // 0.01 of 0.1 is free, and a call holds 0.02
  await expect(budget.judges.reserve('claude-haiku-5')).rejects.toBeInstanceOf(AiBudgetSpent)
  expect(record.check_cost_usd).toBeCloseTo(0.09, 10)
})

test('what never said its cost is uncounted with the most it can have been, and takes from the reviews’ part unless the worker’s', () => {
  const { record, budget } = run(10)
  budget.reviewed({ uncounted_usd: 1 })
  expect(record.uncounted_usd).toBe(1)
  expect(budget.reviewLeft()).toBe(3)
  budget.workerSilent()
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
  // 0.03 is left: one call of 0.02 fits in it, not two
  budget.reviewed({ uncounted_usd: 0.37 })
  await budget.judges.reserve('claude-haiku-5')
  await expect(budget.judges.reserve('claude-haiku-5')).rejects.toBeInstanceOf(AiBudgetSpent)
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
