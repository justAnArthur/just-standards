// `claude` replaced by a script that records what it was given and does what the test wrote.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../../env/index.ts'
import type { AiHold } from '../budget.ts'
import { claude } from './claude.ts'
import { Halt, type Step } from './model.ts'
import { TOOLS } from './tools.ts'

const HOLD = 0.4
const hold: AiHold = { usd: HOLD, settle: async () => {} }
const step: Step = { goal: 'Find the price', lastSafeStep: 'Stop there.', number: 1, page: 'A page.', history: [], tools: TOOLS }

let dir = ''
let restore = () => {}
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'journey-claude-'))
  const bin = join(dir, 'claude')
  await Bun.write(
    bin,
    `#!/bin/sh\nif [ "$1" = --version ]; then echo "2.1.299 (Claude Code)"; exit; fi\nprintf '%s\\n' "$@" > "${dir}/args.txt"\ncat > "${dir}/prompt.txt"\necho call >> "${dir}/calls.txt"\n. "${dir}/then.sh"\n`,
  )
  await chmod(bin, 0o755)
  restore = setEnv({ STANDARDS_CLAUDE_BIN: bin })
})
afterAll(async () => {
  restore()
  await rm(dir, { recursive: true, force: true })
})
beforeEach(() => rm(join(dir, 'calls.txt'), { force: true }))

const then = (script: string) => Bun.write(join(dir, 'then.sh'), `${script}\n`)
const answers = (cost: number, rest = '') =>
  then(`echo '{"structured_output":{"action":{"tool":"scroll","direction":"down"}},"total_cost_usd":${cost}${rest}}'`)
const calls = async () => ((await Bun.file(join(dir, 'calls.txt')).exists()) ? (await Bun.file(join(dir, 'calls.txt')).text()).trim().split('\n').length : 0)
const asked = async (model = claude({ model: 'claude-sonnet-5-6', hold }), signal?: AbortSignal) => model.next(step, signal)
const halted = (model = claude({ model: 'claude-sonnet-5-6', hold }), signal?: AbortSignal) =>
  model.next(step, signal).then(
    () => {
      throw new Error('it answered')
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(Halt)
      return error as Halt
    },
  )

describe('claude', () => {
  test('its action, what it cost, and no tool of the machine’s', async () => {
    await answers(0.02)
    expect(await asked()).toEqual({
      action: { tool: 'scroll', direction: 'down' },
      usage: { inputTokens: null, outputTokens: null, usd: 0.02, uncountedUsd: 0 },
    })
    const args = (await Bun.file(join(dir, 'args.txt')).text()).split('\n')
    expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2)).toEqual(['--tools', ''])
    expect(Number(args[args.indexOf('--max-budget-usd') + 1])).toBe(HOLD)
    expect(args[args.indexOf('--max-turns') + 1]).toBe('1')
    expect(await Bun.file(join(dir, 'prompt.txt')).text()).toContain('GOAL: Find the price')
  })

  test('what is booked never passes the hold, however the calls end', async () => {
    await answers(0.09)
    const model = claude({ model: 'claude-sonnet-5-6', hold })
    let booked = 0
    let spent: Halt | undefined
    for (let i = 0; i < 20 && !spent; i++)
      await model.next(step).then(
        ({ usage }) => void (booked += usage.usd),
        (error: Halt) => void (spent = error),
      )
    expect(spent).toMatchObject({ kind: 'budget', usd: 0 })
    expect(booked).toBeLessThanOrEqual(HOLD)
    expect(await calls()).toBeGreaterThan(1)
  })

  test('steps that never say their cost are booked at their worst, and those never pass the hold', async () => {
    await then(`echo '{"structured_output":{"action":{"tool":"scroll","direction":"down"}}}'`)
    const model = claude({ model: 'claude-sonnet-5-6', hold })
    let worst = 0
    let spent: Halt | undefined
    for (let i = 0; i < 40 && !spent; i++)
      await model.next(step).then(
        ({ usage }) => void (worst += usage.uncountedUsd!),
        (error: Halt) => void (spent = error),
      )
    expect(spent).toMatchObject({ kind: 'budget' })
    expect(worst).toBeGreaterThan(HOLD / 2)
    expect(worst).toBeLessThanOrEqual(HOLD)
  })

  test('out of turns with no answer is the model’s doing', async () => {
    await then(`echo '{"subtype":"error_max_turns","is_error":true,"total_cost_usd":0.02}'; exit 1`)
    expect(await asked()).toMatchObject({ action: { stopReason: 'unstructured' }, usage: { usd: 0.02 } })
  })

  test('over its budget: no other try', async () => {
    await then(`echo '{"subtype":"error_max_budget_usd","is_error":true,"total_cost_usd":0.3}'; exit 1`)
    expect(await halted()).toMatchObject({ kind: 'budget', usd: 0.3, uncountedUsd: 0 })
    expect(await calls()).toBe(1)
  })

  test('garbage: tried once more, both booked at their worst and said to be uncounted, and nothing of it repeated', async () => {
    await then(`echo 'a page said this'`)
    const halt = await halted()
    expect(halt).toMatchObject({ kind: 'error', message: 'claude -p: no answer, twice' })
    expect(halt.usd).toBeGreaterThan(0.1)
    expect(halt.usd).toBeLessThanOrEqual(HOLD)
    expect(halt.uncountedUsd).toBe(halt.usd)
    expect(await calls()).toBe(2)
  })

  test('not signed in is a prerequisite', async () => {
    await then(`echo '{"is_error":true,"result":"Invalid API key · Please run /login","total_cost_usd":0}'; exit 1`)
    expect(await halted()).toMatchObject({ kind: 'prerequisite', usd: 0 })
  })

  test('no answer of the schema is the model’s doing, not a fault', async () => {
    await then(`echo '{"total_cost_usd":0.01}'`)
    expect((await asked()).action).toEqual({ stopReason: 'unstructured' })
  })

  test('missing: a prerequisite, and nothing spent', async () => {
    const without = setEnv({ STANDARDS_CLAUDE_BIN: join(dir, 'absent') })
    try {
      expect(await halted()).toMatchObject({ kind: 'prerequisite', usd: 0, uncountedUsd: 0 })
    } finally {
      without()
    }
  })

  test('killed at the signal, and booked at its worst', async () => {
    await then('sleep 60')
    const began = Date.now()
    const halt = await halted(undefined, AbortSignal.timeout(1000))
    expect(Date.now() - began).toBeLessThan(20_000)
    expect(halt.usd).toBeGreaterThan(0)
    expect(halt.uncountedUsd).toBe(halt.usd)
  }, 30_000)
})
