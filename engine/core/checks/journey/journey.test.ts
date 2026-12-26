// The journey a scan asks for: what keeps it from starting, when a second run is made, what is held and paid, and what
// of the scan's secret reaches a model or the result.
import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Journey } from '../../workspace/index.ts'
import { type AiBudget, noBudget } from '../budget.ts'
import { withBypass } from '../bypass.ts'
import { canLaunch } from '../index.ts'
import { inScan, ScanRun } from '../scan-run.ts'
import { crawl } from '../web/index.ts'
import { html, testSite } from './fixtures/harness.ts'
import { done, open } from './fixtures/script.ts'
import { journey, type JourneyOptions } from './journey.ts'
import { Halt, type Model, type Scripted, type Step } from './model.ts'
import * as runs from './run.ts'

const SECRET = '5ecre7ForTheFirewall0123456789ab'
const site = testSite({
  '/': '<h1>Websites</h1><a href="/prices">Prices</a>',
  '/prices': '<h1>Prices</h1><p>Basic package: 99 € a month</p>',
})
const plain = testSite({ '/': '<h1>Our garden</h1><p>Roses.</p>' })
const walled = testSite({ '/': () => new Response('x', { status: 403, headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } }) })
const echoing = testSite({ '/': () => html(`<h1>Prices</h1><a href="/">Prices</a><p>you sent ${SECRET}</p><p>5 € a day</p>`) })
const folder = await mkdtemp(join(tmpdir(), 'journey-'))
afterAll(async () => {
  for (const one of [site, plain, walled, echoing]) await one.stop()
  await rm(folder, { recursive: true, force: true })
})
const canRun = await canLaunch()

/** A budget that gives `share` of what is asked and notes what was settled. */
function holding(share = 1) {
  const settled: number[] = []
  const budget: AiBudget = {
    ...noBudget('not asked here'),
    reserve: async (_, whole = 0) => ({ usd: whole * share, settle: async usd => void settled.push(usd) }),
  }
  return { budget, settled }
}

const asked: Step[] = []
/** Plays `steps` in each run, at a cost of 0.01 a step. */
const playing = (steps: Scripted[]): Model => ({
  name: 'test',
  async next(input) {
    asked.push(structuredClone({ ...input, tools: {} as Step['tools'] }))
    const step = steps[input.number - 1]!
    return { action: typeof step === 'function' ? await step(input) : step, usage: { inputTokens: 1, outputTokens: 1, usd: 0.01 } }
  },
})
const halting = (kind: Halt['kind'], after: Scripted[] = []): Model => ({
  name: 'test',
  next: async input => {
    if (input.number <= after.length) return playing(after).next(input)
    throw new Halt(kind, 'no more')
  },
})

let folders = 0
async function walked(base: string, model: Model, options: Partial<JourneyOptions> = {}) {
  const held = holding()
  const dir = join(folder, String(++folders))
  const url = `${base}/`
  const said = await inScan(new ScanRun({ url }), async () => {
    await crawl(url)
    return journey(url, { dir, budget: held.budget, model, ...options })
  })
  return { said: Journey.parse(said), settled: held.settled, dir }
}

describe.skipIf(!canRun)('journey', () => {
  test('two runs end at the price: reached, held whole and settled at what was spent', async () => {
    const { said, settled, dir } = await walked(site.base, playing([open('/prices'), done('Basic package: 99 € a month')]))
    expect(said).toMatchObject({ state: 'reached', task: 'price', cost_usd: 0.04, runs: [{}, {}] })
    expect(said).not.toHaveProperty('uncounted_usd')
    expect(settled).toEqual([0.04])
    expect(await Bun.file(join(dir, 'price', '2', 'steps.json')).exists()).toBe(true)
  }, 60_000)

  test('without a crawl, a task or a home page, nothing is held or asked', async () => {
    const held = holding()
    const served = site.served.length
    const none = await inScan(new ScanRun({ url: `${site.base}/` }), () =>
      journey(`${site.base}/`, { dir: join(folder, 'none'), budget: held.budget, model: playing([]) }),
    )
    expect(none).toEqual({ state: 'not_walked', reason: 'no_crawl', runs: [] })
    expect(site.served.length).toBe(served)
    expect((await walked(plain.base, playing([]))).said).toEqual({ state: 'not_walked', reason: 'no_task', runs: [] })
    expect((await walked(walled.base, playing([]))).said).toEqual({ state: 'not_walked', reason: 'refused', runs: [] })
    expect(held.settled).toEqual([])
  }, 60_000)

  test('no time, and no budget: nothing is walked, and a part of a hold is given back', async () => {
    const late = await walked(site.base, playing([]), { endsAt: performance.now() + 30_000 })
    expect(late.said).toEqual({ state: 'not_walked', reason: 'time', task: 'price', runs: [] })
    expect(late.settled).toEqual([])
    const spent = await walked(site.base, playing([]), { budget: noBudget('none') })
    expect(spent.said).toMatchObject({ state: 'not_walked', reason: 'budget' })
    const part = holding(0.25)
    expect((await walked(site.base, playing([]), { budget: part.budget })).said).toMatchObject({ state: 'not_walked', reason: 'budget' })
    expect(part.settled).toEqual([0])
  }, 60_000)

  test('a folder that can’t be written is our error, before any money', async () => {
    const taken = join(folder, 'a-file')
    await Bun.write(taken, '')
    const held = holding()
    await expect(walked(site.base, playing([]), { dir: taken, budget: held.budget })).rejects.toThrow()
    expect(held.settled).toEqual([])
  }, 60_000)

  test.each<['prerequisite' | 'budget']>([['prerequisite'], ['budget']])(
    'a first run stopped by %s is the only one: not walked where no step was answered, unclear where one was',
    async kind => {
      const at = await walked(site.base, halting(kind))
      expect(at.said).toMatchObject({ state: 'not_walked', reason: kind, runs: [{}] })
      expect(at.said.runs).toHaveLength(1)
      expect(at.settled).toEqual([0])
      const later = await walked(site.base, halting(kind, [open('/prices')]))
      expect(later.said).toMatchObject({ state: 'unclear' })
      expect(later.said.runs).toHaveLength(1)
      expect(later.settled).toEqual([0.01])
    },
    60_000,
  )

  test('time running out during a run stops it, with no second one, and what it was asking is booked', async () => {
    const stop = new AbortController()
    const held = holding()
    const hanging: Model = {
      name: 'test',
      next: (_, signal) =>
        new Promise((_, reject) => {
          signal!.addEventListener('abort', () => reject(new Error('aborted')))
          stop.abort()
        }),
      spent: () => ({ usd: 0.1, uncountedUsd: 0.1 }),
    }
    const { said } = await walked(site.base, hanging, { budget: held.budget, signal: stop.signal })
    expect(said).toMatchObject({ reason: 'time', task: 'price', cost_usd: 0, uncounted_usd: 0.1 })
    expect(said.runs).toHaveLength(1)
    expect(held.settled).toEqual([0.1])
  }, 60_000)

  test('a walk that never winds down is left, and what it spent is settled and said', async () => {
    const hanging = spyOn(runs, 'walk').mockImplementation(() => new Promise(() => {}))
    const held = holding()
    const spending: Model = { ...playing([]), spent: () => ({ usd: 0.1, uncountedUsd: 0.1 }) }
    try {
      const { said } = await walked(site.base, spending, { budget: held.budget, signal: AbortSignal.timeout(1500) })
      expect(hanging).toHaveBeenCalledTimes(1)
      expect(said).toEqual({ state: 'unclear', task: 'price', reason: 'time', runs: [], cost_usd: 0, uncounted_usd: 0.1 })
      expect(held.settled).toEqual([0.1])
    } finally {
      hanging.mockRestore()
    }
  }, 60_000)

  test('a page that shows the bypass secret is not sent to the model, and nothing returned holds it', async () => {
    asked.length = 0
    const url = `${echoing.base}/`
    const held = holding()
    const said = await withBypass(url, SECRET, () =>
      inScan(new ScanRun({ url }), async () => {
        await crawl(url)
        return journey(url, { dir: join(folder, 'secret'), budget: held.budget, model: playing([done('5 € a day')]) })
      }),
    )
    expect(asked).toEqual([])
    expect(Journey.parse(said).state).not.toBe('reached')
    expect(JSON.stringify(said)).not.toContain(SECRET.slice(0, 12))
    expect(await Bun.file(join(folder, 'secret', 'price', '1', 'steps.json')).text()).not.toContain(SECRET.slice(0, 12))
  }, 60_000)
})
