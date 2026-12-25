import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type AiBudget, AiBudgetSpent, commandBudget, commandBudgetFromEnv, dailyBudget, noBudget, runBudget } from './budget.ts'
import { Bill } from './scan-run.ts'
import { setEnv } from '../env/index.ts'

describe('commandBudget', () => {
  /** The calls of `calls` at once that start now: not those refused, nor those that wait for others to end. */
  const held = async (budget: ReturnType<typeof commandBudget>, model: string, calls: number) => {
    const waits = Bun.sleep(5).then(() => undefined)
    const asked = Array.from({ length: calls }, () => Promise.race([budget.reserve(model).catch(() => undefined), waits]))
    return (await Promise.all(asked)).filter(hold => hold !== undefined)
  }

  test('a call holds what its model may need, and an unknown model what the dearest may', async () => {
    const usd = async (model?: string) => (await commandBudget({ usd: 10, callUsd: 0.02 }).reserve(model)).usd
    expect(await usd('haiku')).toBeCloseTo(0.02)
    expect(await usd('claude-sonnet-5-5')).toBeCloseTo(0.1)
    expect(await usd('opus')).toBeCloseTo(0.2)
    for (const model of ['fable', 'some-new-model', undefined]) expect(await usd(model)).toBeCloseTo(0.4)
  })

  test('junk: calls at once never hold more than the budget together, whatever their models', async () => {
    const budget = commandBudget({ usd: 0.25, callUsd: 0.02 })
    const sonnet = await held(budget, 'sonnet', 6)
    const haiku = await held(budget, 'haiku', 6)
    expect([sonnet.length, haiku.length]).toEqual([2, 2])
  })

  test('junk: a rest smaller than a call is left, not handed to a judge that would end over it', async () => {
    const budget = commandBudget({ usd: 0.05, callUsd: 0.02 })
    for (const hold of await held(budget, 'haiku', 2)) await hold.settle(0.02)
    await expect(budget.reserve('haiku')).rejects.toThrow(
      "AI checks paused: $0.0100 of this run's AI budget ($0.05) is free, and a call on haiku may need $0.02",
    )
    await budget.check()
  })

  test('a share is given back once, at what the call cost; the budget fills to the cent', async () => {
    const budget = commandBudget({ usd: 0.1, callUsd: 0.02 })
    const [hold] = await held(budget, 'haiku', 1)
    await hold!.settle(0)
    await hold!.settle(0)
    const all = await held(budget, 'haiku', 5)
    expect(all).toHaveLength(5)
    // what is held may come back; what is spent doesn't
    await budget.check()
    for (const hold of all) await hold.settle(0.02)
    await expect(budget.check()).rejects.toBeInstanceOf(AiBudgetSpent)
    expect(await held(budget, 'haiku', 9)).toEqual([])
  })

  test('a call waits only for those under way: once they ended and it still doesn’t fit, it is refused', async () => {
    const budget = commandBudget({ usd: 0.03, callUsd: 0.02 })
    const [first] = await held(budget, 'haiku', 1)
    const second = budget.reserve('haiku')
    await first!.settle(0.02)
    await expect(second).rejects.toBeInstanceOf(AiBudgetSpent)
  })

  test('junk: a budget of 0 lets nothing through, however little a call is said to need', async () => {
    for (const callUsd of [1e-9, 1e-12, 0.02]) expect(await held(commandBudget({ usd: 0, callUsd }), 'haiku', 3)).toEqual([])
  })

  test('comes from STANDARDS_AI_RUN_USD alone: the daily budget is the scan’s; a value that is no amount fails', () => {
    const restore = setEnv({ STANDARDS_AI_RUN_USD: '1', STANDARDS_AI_DAILY_USD: '1', STANDARDS_AI_LEDGER: '/nowhere' })
    try {
      expect(commandBudgetFromEnv()).toBeDefined()
      for (const wrong of ['-1', 'a lot', 'NaN', 'Infinity']) {
        process.env.STANDARDS_AI_RUN_USD = wrong
        expect(() => commandBudgetFromEnv()).toThrow()
      }
      delete process.env.STANDARDS_AI_RUN_USD
      expect(commandBudgetFromEnv()).toBeUndefined()
    } finally {
      restore()
    }
  })
})

test('the bill of a check that ended early is read once its other judges have: what they cost is on it', async () => {
  const bill = new Bill()
  const [failed, slow, other] = [bill.hold(0.1), bill.hold(0.1), bill.hold(0.1)]
  other(0)
  failed(0.01)
  setTimeout(() => slow(0.05), 20)
  expect(bill.costs.uncounted_usd).toBeCloseTo(0.1)
  await bill.closed()
  expect(bill.costs.cost_usd).toBeCloseTo(0.06)
  expect(bill.costs).not.toHaveProperty('uncounted_usd')
  await bill.closed()
})

describe('a whole sum', () => {
  const ledger = () => mkdtemp(join(tmpdir(), 'ledger-'))
  const budgets = async (usd: number): Promise<[string, AiBudget, () => Promise<void>][]> => {
    const dir = await ledger()
    return [
      ['daily', dailyBudget({ usd, ledger: dir }), () => rm(dir, { recursive: true, force: true })],
      ['run', runBudget({ usd }), async () => {}],
      ['command', commandBudget({ usd }), async () => {}],
    ]
  }

  test('is held all of it, and of two asks at once only one can have the last', async () => {
    for (const [name, budget, clean] of await budgets(0.5)) {
      const asked = [budget.reserve('sonnet', 0.4), budget.reserve('sonnet', 0.4)]
      const first = await asked[0]!
      expect(first.usd, name).toBe(0.4)
      // a command's budget waits for the call under way, and only then knows what is left
      if (name === 'command') await first.settle(0.2)
      await expect(asked[1]!, name).rejects.toThrow(AiBudgetSpent)
      await clean()
    }
  })

  test('that does not fit is refused, though a part of it would; without it a call holds what it did', async () => {
    for (const [name, budget, clean] of await budgets(0.3)) {
      await expect(budget.reserve('sonnet', 0.4), name).rejects.toThrow(AiBudgetSpent)
      expect((await budget.reserve('haiku')).usd, name).toBeCloseTo(0.02)
      await clean()
    }
    await expect(noBudget('off').reserve('sonnet', 0.4)).rejects.toThrow(AiBudgetSpent)
  })
})
