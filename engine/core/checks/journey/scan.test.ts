// A scan asked for a journey: the walk comes after the checks and before the probes, and whatever becomes of it, nothing
// else of the scan is different.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../../env/index.ts'
import { BUNDLED_PACKS, Journey, loadPacks } from '../../workspace/index.ts'
import { noBudget } from '../budget.ts'
import { canLaunch, closeBrowser } from '../index.ts'
import { scan, type ScanOptions, type ScanSummary } from '../scan.ts'
import { html, testSite } from './fixtures/harness.ts'

const site = testSite({
  '/': () => html('<!doctype html><html lang="en"><title>Websites</title><h1>Prices</h1><p>Basic package: 99 € a month</p>'),
})
const folder = await mkdtemp(join(tmpdir(), 'journey-scan-'))
const fake = join(folder, 'claude')
const packs = await loadPacks([BUNDLED_PACKS])
const canRun = await canLaunch()
let restore = () => {}

beforeAll(async () => {
  const answer = {
    total_cost_usd: 0.01,
    structured_output: { action: { tool: 'done', answer: 'ANSWER-nobody-is-told', quote: 'Basic package: 99 € a month' } },
  }
  await Bun.write(fake, `#!/bin/sh\nif [ "$1" = --version ]; then echo "2.1.299 (Claude Code)"; exit; fi\ncat > /dev/null\necho '${JSON.stringify(answer)}'\n`)
  await chmod(fake, 0o755)
  restore = setEnv({ STANDARDS_CLAUDE_BIN: fake, STANDARDS_SITE_GAP_MS: '0', STANDARDS_RETRY_MS: '10', STANDARDS_AI_RUN_USD: '1' })
})
afterAll(async () => {
  restore()
  await closeBrowser()
  await site.stop()
  await rm(folder, { recursive: true, force: true })
})

/** One page that crawls, and a probe that goes last. */
const ITEMS = ['seo/one-h1', 'security/exposed-files']

async function scanned(options: ScanOptions = {}) {
  const before = site.served.length
  const landed: string[] = []
  const summary = await scan(`${site.base}/`, { packs, items: ITEMS, ownerAgreed: true, onResult: result => void landed.push(result.item), ...options })
  return { summary, landed, served: site.served.slice(before) }
}

const without = (value: object, ...keys: string[]) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))

/** All a scan says but when it ran and how long things took. */
const said = (summary: ScanSummary) => ({
  ...without(summary, 'started_at', 'site_timing', 'journey', 'results'),
  results: summary.results.map(result => without(result, 'checked_at', 'ms')),
})

describe.skipIf(!canRun)('scan with a journey', () => {
  test('the walk is made once the checks have read the site, before the probe, and the rest is as without it', async () => {
    const plain = await scanned()
    const walking = await scanned({ journey: { dir: join(folder, 'walk') } })
    expect(plain.summary).not.toHaveProperty('journey')
    expect(said(walking.summary)).toEqual(said(plain.summary))
    expect(walking.landed).toEqual(plain.landed)
    expect(Journey.parse(walking.summary.journey)).toMatchObject({ state: 'reached', task: 'price', cost_usd: 0.02 })
    expect(JSON.stringify(walking.summary.journey)).not.toContain('ANSWER-nobody-is-told')
    // the walk's requests are the only ones more, and no probe is sent before them
    const added = [...walking.served]
    for (const line of plain.served) added.splice(added.indexOf(line), 1)
    expect(added.filter(line => line !== 'GET /' && line !== 'GET /robots.txt' && line !== 'GET /favicon.ico')).toEqual([])
    expect(walking.served.lastIndexOf('GET /')).toBeLessThan(walking.served.findIndex(line => line.includes('.env')))
  }, 60_000)

  test.each<[string, Partial<ScanOptions>, Record<string, string>, string]>([
    ['its folder is a file', { journey: { dir: fake } }, {}, 'error'],
    ['there is no budget', { budget: noBudget('none') }, {}, 'budget'],
    ['there is no claude', {}, { STANDARDS_CLAUDE_BIN: join(folder, 'missing') }, 'prerequisite'],
    ['no check crawls', { items: ['security/exposed-files'] }, {}, 'no_crawl'],
    ['the scan has little time', { maxSeconds: 30 }, {}, 'time'],
  ])(
    'not walked when %s, and the scan stands',
    async (_, options, set, reason) => {
      const undo = setEnv(set)
      try {
        const plain = await scanned({ ...options, journey: undefined })
        const walking = await scanned({ journey: { dir: join(folder, reason) }, ...options })
        expect(walking.summary.journey).toMatchObject({ state: 'not_walked', reason })
        expect(said(walking.summary)).toEqual(said(plain.summary))
      } finally {
        undo()
      }
    },
    60_000,
  )
})
