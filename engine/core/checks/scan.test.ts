// The anonymous scan (row 7): anonymous items only, fastest first, streamed; the AI judge behind `cost: model` and the
// daily AI budget (O9), paused with the reason `budget` when it is spent (O8) while the rest runs.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { type LoadedPack, loadPacks, type Result } from '../workspace/index.ts'
import { AiBudgetSpent, budgetFromEnv, dailyBudget, noBudget, runBudget } from './budget.ts'
import { scan, SCAN_MODEL, scanItems } from './scan.ts'
import { checkCell } from './cells.ts'
import { PrivateAddressError } from './web/index.ts'
import { site } from '../../sdk/testing/web.ts'
import { alias } from './expect.ts'

const SDK = join(import.meta.dir, '../../sdk/index.ts')
const JUDGE = `import { ai, type Context } from '${SDK}'\nexport default (ctx: Context) => ai({ kind: 'ai', model: 'haiku', prompt: 'Judge the heading.', pages: ['/'] }, ctx)\n`

const ITEMS: Record<string, { yml: string; check?: string }> = {
  judged: { yml: 'runs_on: anonymous\ncost: model\ncheck: { kind: script }\n', check: JUDGE },
  undeclared: { yml: 'runs_on: anonymous\ncost: free\ncheck: { kind: script }\n', check: JUDGE },
  reviewed: {
    yml: 'runs_on: anonymous\ncost: free\ncheck: { kind: script }\n',
    check: "export default () => ({ state: 'manual', evidence: 'say whether the photo shows the shop' })\n",
  },
  fast: {
    yml: 'runs_on: anonymous\ncost: free\nmanual: [the alt text says what the image shows]\ncheck: { kind: http, requests: [{ path: /, expect: [{ status: 200 }] }] }\n',
  },
  national: { yml: 'runs_on: anonymous\ncost: free\njurisdictions: [sk]\ncheck: { kind: http, requests: [{ path: /, expect: [{ status: 200 }] }] }\n' },
  'needs-repo': { yml: 'runs_on: source\ncheck: { kind: http, requests: [{ path: /, expect: [{ status: 200 }] }] }\n' },
  probe: { yml: 'runs_on: anonymous\nintrusive: true\ncheck: { kind: http, requests: [{ path: /.env, expect: [{ status: 404 }] }] }\n' },
}

const { server, url } = site({ '/': '<!doctype html><html lang="en"><body><h1>Car hire in Bratislava</h1><p>Book a car in a minute.</p></body></html>' })
let dir = ''
let packs: Map<string, LoadedPack>

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-scan-'))
  await Bun.write(join(dir, 'packs/scanned/pack.yml'), `id: scanned\nversion: 1\ntitle: Scanned\nitems: [${Object.keys(ITEMS).join(', ')}]\n`)
  for (const [id, { yml, check }] of Object.entries(ITEMS)) {
    await Bun.write(
      join(dir, `packs/scanned/items/${id}/item.yml`),
      `id: ${id}\nversion: 1\ntitle: Item ${id}\nwhy: For the scan.\napplies_to: [website]\ntags: [content]\n${yml}`,
    )
    if (check) await Bun.write(join(dir, `packs/scanned/items/${id}/check.ts`), check)
  }
  // a judge that records its arguments and passes, quoting the page, at a cost
  const fake = join(dir, 'claude')
  const output = JSON.stringify({
    is_error: false,
    result: '',
    total_cost_usd: 0.003,
    structured_output: { state: 'pass', evidence: 'Clear.', quote: 'Car hire in Bratislava', source: '' },
  })
  await Bun.write(fake, `#!/bin/sh\ncat > /dev/null\nprintf '%s\\n' "$@" > "${dir}/args.txt"\necho '${output}'\n`)
  await chmod(fake, 0o755)
  // a judge whose answer can't be read, after it was paid for
  const garbled = join(dir, 'claude-garbled')
  await Bun.write(garbled, '#!/bin/sh\ncat > /dev/null\necho "not json"\n')
  await chmod(garbled, 0o755)
  packs = await loadPacks([join(dir, 'packs')])
})

afterAll(async () => {
  server.stop(true)
  await rm(dir, { recursive: true, force: true })
})

const byItem = (results: Result[]) => Object.fromEntries(results.map(result => [result.item, result]))

describe('scanItems', () => {
  test('anonymous website items only, never an intrusive probe, fastest first, AI-judged last', () => {
    expect(scanItems(packs).map(item => item.key)).toEqual(['scanned/fast', 'scanned/national', 'scanned/reviewed', 'scanned/undeclared', 'scanned/judged'])
  })
})

describe('scan', () => {
  let restore = () => {}
  beforeEach(() => {
    restore()
    restore = setEnv({ STANDARDS_CLAUDE_BIN: join(dir, 'claude') })
  })
  afterAll(() => restore())

  test('with the daily AI budget spent, the AI-judged items pause with the reason budget, and the rest runs', async () => {
    const ledger = join(dir, 'spent')
    const budget = dailyBudget({ usd: 0.01, ledger })
    await budget.spend(0.02)
    const streamed: string[] = []
    const summary = await scan(url, { packs, budget, onResult: result => streamed.push(result.item) })
    const results = byItem(summary.results)
    expect(results['scanned/judged']).toMatchObject({ state: 'error', reason: 'budget' })
    expect(results['scanned/judged']!.evidence).toStartWith('AI checks paused today: the daily AI budget of $0.01 is spent')
    expect(results['scanned/fast']!.state).toBe('pass')
    expect(summary.paused).toEqual(['scanned/judged'])
    // streamed one by one, every item once
    expect(streamed.sort()).toEqual(['scanned/fast', 'scanned/judged', 'scanned/national', 'scanned/reviewed', 'scanned/undeclared'])
  })

  test('an item without cost: model is refused by the AI judge itself, whatever the budget', async () => {
    const summary = await scan(url, { packs, budget: dailyBudget({ usd: 1, ledger: join(dir, 'refused') }) })
    const undeclared = byItem(summary.results)['scanned/undeclared']!
    expect(undeclared.state).toBe('error')
    expect(undeclared.reason).toBeUndefined()
    expect(undeclared.evidence).toBe("scanned/undeclared asks the AI judge but doesn't declare `cost: model` in its item.yml")
  })

  test('within the budget, the judge runs on Haiku 5.5 and its cost is spent from the day', async () => {
    const ledger = join(dir, 'ledger')
    const summary = await scan(url, { packs, budget: dailyBudget({ usd: 1, ledger }) })
    expect(byItem(summary.results)['scanned/judged']).toMatchObject({ state: 'pass', cost_usd: 0.003 })
    const args = (await Bun.file(join(dir, 'args.txt')).text()).split('\n')
    expect(args[args.indexOf('--model') + 1]).toBe(SCAN_MODEL)
    const day = new Date().toISOString().slice(0, 10)
    expect(
      (await Bun.file(join(ledger, `${day}.jsonl`)).text())
        .trim()
        .split('\n')
        .map(line => JSON.parse(line).usd),
    ).toEqual([0.003])
  })

  test("the judge is held to the call's share of the budget: --max-budget-usd", async () => {
    await scan(url, { packs, budget: runBudget({ usd: 0.05, callUsd: 0.02 }) })
    const args = (await Bun.file(join(dir, 'args.txt')).text()).split('\n')
    expect(args[args.indexOf('--max-budget-usd') + 1]).toBe('0.02')
  })

  test("a judge whose answer can't be read is still charged: its whole share, not nothing", async () => {
    const restoreJudge = setEnv({ STANDARDS_CLAUDE_BIN: join(dir, 'claude-garbled') })
    try {
      const ledger = join(dir, 'garbled')
      const summary = await scan(url, { packs, budget: dailyBudget({ usd: 1, ledger, callUsd: 0.02 }) })
      expect(byItem(summary.results)['scanned/judged']!.state).toBe('error')
      const day = new Date().toISOString().slice(0, 10)
      const lines = (await Bun.file(join(ledger, `${day}.jsonl`)).text()).trim().split('\n')
      expect(lines.map(line => JSON.parse(line).usd)).toEqual([0.02])
    } finally {
      restoreJudge()
    }
  })

  test('X of Y: met of met-or-not-met; manual, errors and the manual lists said apart', async () => {
    const summary = await scan(url, { packs, budget: noBudget('none set for the test') })
    // fast met; reviewed manual; undeclared and judged couldn't measure
    expect(summary.tally).toEqual({ met: 1, of: 1, manual: 1, error: 2, unchecked: 0 })
    expect([...summary.manual].sort((a, b) => a.item.localeCompare(b.item))).toEqual([
      { item: 'scanned/fast', title: 'Item fast', look_at: ['the alt text says what the image shows'] },
      { item: 'scanned/reviewed', title: 'Item reviewed', look_at: ['say whether the photo shows the shop'] },
    ])
    expect(summary.jurisdiction?.eu).toBe('unclear')
  })

  test('a national item is not checked on the scan, and says why; a business that adopts it has it checked', async () => {
    const summary = await scan(url, { packs, budget: noBudget('none') })
    expect(byItem(summary.results)['scanned/national']).toMatchObject({ state: 'na', reason: 'jurisdiction' })
    const item = scanItems(packs).find(entry => entry.key === 'scanned/national')!
    const asset = { id: 'site', kind: 'website' as const, url }
    const adopted = await checkCell({ id: 'acme', name: 'Acme', assets: [asset], packs: ['scanned'], waivers: [] }, { asset, item })
    expect(adopted.state).toBe('pass')
  })

  test('an item whose law binds only operators established in the EU is left out on the scan of a site outside it, checked where unsure', async () => {
    // served as a .co.uk host: a country's domain outside the EU is what puts a site outside it
    const fixture = site({
      '/': '<!doctype html><html lang="en-GB"><body><h1>Car hire in Leeds</h1><p>From £40 a day.</p><a href="/imprint">Imprint</a></body></html>',
      '/imprint': `<!doctype html><html lang="en-GB"><body><p>${'Leeds Car Hire Ltd runs this site and answers for what it says. '.repeat(4)}1 Park Row, Leeds LS1 5HD, United Kingdom</p></body></html>`,
    })
    const abroad = { url: 'https://cars.example.co.uk/' }
    const unalias = alias(abroad.url, fixture.url)
    try {
      // the national item's check, with the EU's jurisdiction bound by establishment
      const national = scanItems(packs).find(entry => entry.key === 'scanned/national')!
      const item = { ...national, key: 'scanned/established', jurisdictions: ['eu' as const], jurisdiction_by: 'establishment' as const }
      const scanOf = async (target: string) => {
        const asset = { id: 'site', kind: 'website' as const, url: target }
        const business = { id: 'scan', name: 'scan', assets: [asset], packs: ['scanned'], waivers: [] }
        return checkCell(business, { asset, item }, undefined, { ai: { model: SCAN_MODEL, budget: noBudget('none') } })
      }
      expect(await scanOf(abroad.url)).toMatchObject({ state: 'na', reason: 'jurisdiction' })
      // the test site says nothing about its country: unsure, EU-wide items apply (R12)
      expect((await scanOf(url)).state).toBe('pass')
      // a business that adopts it has it checked wherever it is
      const asset = { id: 'site', kind: 'website' as const, url: abroad.url }
      expect((await checkCell({ id: 'acme', name: 'Acme', assets: [asset], packs: ['scanned'], waivers: [] }, { asset, item })).state).toBe('pass')
    } finally {
      unalias()
      fixture.server.stop(true)
    }
  })

  test('without a budget set, AI-judged items pause rather than spend', async () => {
    const restoreBudget = setEnv({ STANDARDS_AI_DAILY_USD: '', STANDARDS_AI_LEDGER: '' })
    try {
      const summary = await scan(url, { packs })
      expect(byItem(summary.results)['scanned/judged']).toMatchObject({ state: 'error', reason: 'budget' })
    } finally {
      restoreBudget()
    }
  })

  test('a private address is refused before anything runs', async () => {
    const restoreGuard = setEnv({ STANDARDS_PRIVATE_HOSTS: '' })
    const streamed: Result[] = []
    try {
      await expect(scan(url, { packs, onResult: result => streamed.push(result) })).rejects.toBeInstanceOf(PrivateAddressError)
      await expect(scan('http://169.254.169.254/', { packs })).rejects.toBeInstanceOf(PrivateAddressError)
      await expect(scan('file:///etc/passwd', { packs })).rejects.toThrow(/only http and https/)
    } finally {
      restoreGuard()
    }
    expect(streamed).toEqual([])
  })
})

describe('dailyBudget', () => {
  test('lets calls through under the budget and refuses at it, a day per file', async () => {
    const ledger = join(dir, 'daily')
    const budget = dailyBudget({ usd: 0.005, ledger })
    await budget.check()
    await budget.spend(0.003)
    await budget.check()
    await budget.spend(0.002)
    await expect(budget.check()).rejects.toBeInstanceOf(AiBudgetSpent)
  })

  test('a budget of 0 (a web scan that reserved nothing of the day) lets nothing through', async () => {
    await expect(dailyBudget({ usd: 0, ledger: join(dir, 'zero') }).check()).rejects.toBeInstanceOf(AiBudgetSpent)
  })

  test("calls at once hold what is in flight: they can't all start while nothing is spent yet", async () => {
    const budget = dailyBudget({ usd: 0.05, ledger: join(dir, 'parallel'), callUsd: 0.02 })
    const holds = await Promise.allSettled(Array.from({ length: 6 }, () => budget.reserve()))
    expect(holds.filter(hold => hold.status === 'fulfilled')).toHaveLength(3)
    expect(holds.filter(hold => hold.status === 'rejected').every(hold => (hold as PromiseRejectedResult).reason instanceof AiBudgetSpent)).toBe(true)
    // each settles at what it cost; the hold is given back
    for (const hold of holds) if (hold.status === 'fulfilled') await hold.value.settle(0.004)
    await budget.check()
    const day = new Date().toISOString().slice(0, 10)
    expect((await Bun.file(join(dir, 'parallel', `${day}.jsonl`)).text()).trim().split('\n')).toHaveLength(3)
  })

  test('none set lets nothing through', async () => {
    await expect(noBudget('none').check()).rejects.toBeInstanceOf(AiBudgetSpent)
  })
})

describe('runBudget', () => {
  test('a budget for one run, with no day: calls at once hold their share, and it is spent once used', async () => {
    const budget = runBudget({ usd: 0.05, callUsd: 0.02 })
    const holds = await Promise.allSettled(Array.from({ length: 6 }, () => budget.reserve()))
    expect(holds.filter(hold => hold.status === 'fulfilled')).toHaveLength(3)
    for (const hold of holds) if (hold.status === 'fulfilled') await hold.value.settle(0.02)
    await expect(budget.reserve()).rejects.toThrow("AI checks paused: this scan's AI budget ($0.05) is spent")
  })

  test('STANDARDS_AI_RUN_USD sets it, before the daily budget; 0 lets nothing through', async () => {
    const restore = setEnv({ STANDARDS_AI_RUN_USD: '0.1', STANDARDS_AI_DAILY_USD: '', STANDARDS_AI_LEDGER: '' })
    try {
      const hold = await budgetFromEnv().reserve()
      await hold.settle(0.01)
      setEnv({ STANDARDS_AI_RUN_USD: '0' })
      await expect(budgetFromEnv().reserve()).rejects.toBeInstanceOf(AiBudgetSpent)
    } finally {
      restore()
    }
  })
})
