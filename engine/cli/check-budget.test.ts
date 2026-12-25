// `standards check` keeps to STANDARDS_AI_RUN_USD: one budget for the command, whatever businesses and items it checks.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loopback } from 'just-standards/sdk/testing/loopback'

const CLI = join(import.meta.dir, 'standards.ts')
/** Asks the judge once of any page with words on it. */
const ITEM = 'content/hero'
/** Each business's websites, checked at once. */
const SITES = ['one', 'two', 'three']
const COST = 0.015

const site = loopback({
  fetch: () =>
    new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Widgets · Acme</title></head><body><main><h1>Widgets for every workshop</h1>
<p>Acme ships widgets across Europe in a day, from 29 € each, since 2009.</p><a class="btn" href="/order">Order a widget</a></main></body></html>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    ),
})
let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-check-budget-'))
  for (const id of ['acme', 'globex'])
    await Bun.write(
      join(dir, 'businesses', `${id}.yml`),
      `id: ${id}\nname: ${id}\nassets:\n${SITES.map(name => `  - { id: ${name}, kind: website, url: "http://localhost:${site.port}/" }\n`).join('')}packs: [content]\n`,
    )
  // a judge that takes a while, so calls overlap, and says what it cost
  const answer = JSON.stringify({
    is_error: false,
    result: '',
    total_cost_usd: COST,
    structured_output: { state: 'fail', evidence: 'No.', quote: '', source: '' },
  })
  await Bun.write(
    join(dir, 'claude'),
    `#!/bin/sh\n[ "$1" = --version ] && echo '2.1.299 (Claude Code)' && exit\ncat > /dev/null\necho "$*" >> "${dir}/calls"\nsleep 0.3\necho '${answer}'\n`,
  )
  await chmod(join(dir, 'claude'), 0o755)
})
afterAll(async () => {
  site.stop(true)
  await rm(dir, { recursive: true, force: true })
})

async function check(budget?: string) {
  await Bun.write(join(dir, 'calls'), '')
  const env: Record<string, string | undefined> = {
    ...process.env,
    STANDARDS_CLAUDE_BIN: join(dir, 'claude'),
    STANDARDS_PRIVATE_HOSTS: '*',
    STANDARDS_SITE_GAP_MS: '0',
  }
  delete env.STANDARDS_AI_RUN_USD
  if (budget !== undefined) env.STANDARDS_AI_RUN_USD = budget
  const argv = ['bun', CLI, 'check', '--json', '--workspace', dir, '--item', ITEM]
  const proc = Bun.spawn(argv, { stdout: 'pipe', stderr: 'pipe', env })
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  expect(err).toBe('')
  const results = out
    .trim()
    .split('\n')
    .map(line => JSON.parse(line) as { business: string; item: string; state: string; reason?: string; evidence: string; cost_usd?: number })
  const calls = (await Bun.file(join(dir, 'calls')).text()).trim().split('\n').filter(Boolean)
  return { results, calls, spent: results.reduce((sum, result) => sum + (result.cost_usd ?? 0), 0) }
}

test('junk: both businesses share one budget, and calls at once never pass it together; what got none says budget', async () => {
  const { results, calls, spent } = await check('0.05')
  expect(results).toHaveLength(6)
  // $0.02 is held for each call: two at once, and one more once those settled at $0.015, whichever business asks
  expect(calls).toHaveLength(3)
  expect(spent).toBeCloseTo(calls.length * COST)
  // one after another, as they asked: the first business’s three are judged, and nothing is left for the other
  expect(results.filter(result => result.reason === 'budget').map(result => result.business)).toEqual(['globex', 'globex', 'globex'])
  expect(spent).toBeLessThanOrEqual(0.05)
  const paused = results.filter(result => result.reason === 'budget')
  expect(paused).toHaveLength(results.length - calls.length)
  for (const { state, evidence } of paused) {
    expect(state).toBe('error')
    expect(evidence).toStartWith('AI checks paused: $')
  }
}, 60_000)

test('a budget of 0 asks no judge at all', async () => {
  const { results, calls } = await check('0')
  expect(calls).toEqual([])
  expect(results.map(result => [result.state, result.reason])).toEqual(Array.from({ length: 6 }, () => ['error', 'budget']))
}, 60_000)

test('without one, every item is judged, with no limit passed on', async () => {
  const { results, calls } = await check()
  expect(calls).toHaveLength(6)
  expect(calls.join('\n')).not.toContain('--max-budget-usd')
  expect(results.some(result => result.reason === 'budget')).toBe(false)
}, 60_000)
