// `standards scan --journey <dir>`: one key more in v1, and the same exit code.
import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loopback } from 'just-standards/sdk/testing/loopback'
import { canLaunch } from '../core/checks/index.ts'
import type { ScanReport } from '../core/report/index.ts'
import { Journey } from '../core/workspace/index.ts'

const CLI = join(import.meta.dir, 'standards.ts')
const page = (body: string) =>
  new Response(`<!doctype html><html lang="en"><title>Websites</title>${body}</html>`, { headers: { 'content-type': 'text/html; charset=utf-8' } })
const server = loopback({
  fetch: request =>
    new URL(request.url).pathname === '/prices'
      ? page('<h1>Prices</h1><p>Basic package: 99 € a month</p>')
      : page('<h1>Websites</h1><a href="/prices?visitor=QUERY-nobody-is-told">Prices</a>'),
})
const folder = await mkdtemp(join(tmpdir(), 'journey-cli-'))
const fake = join(folder, 'claude')
const answer = (action: object) => JSON.stringify({ total_cost_usd: 0.01, structured_output: { action } })
// the home page is opened on from; the prices are where it ends
await Bun.write(
  fake,
  `#!/bin/sh
if [ "$1" = --version ]; then echo "2.1.299 (Claude Code)"; exit; fi
if grep -q 'Basic package'; then echo '${answer({ tool: 'done', answer: 'ANSWER-nobody-is-told', quote: 'Basic package: 99 € a month' })}'
else echo '${answer({ tool: 'open', link: '/prices?visitor=QUERY-nobody-is-told' })}'; fi
`,
)
await chmod(fake, 0o755)
const canRun = await canLaunch()
afterAll(async () => {
  await server.stop(true)
  await rm(folder, { recursive: true, force: true })
})

async function cli(...args: string[]) {
  const proc = Bun.spawn(['bun', CLI, 'scan', `http://localhost:${server.port}/`, '--item', 'seo/one-h1', ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, STANDARDS_CLAUDE_BIN: fake, STANDARDS_AI_RUN_USD: '1', STANDARDS_SITE_GAP_MS: '0', STANDARDS_RETRY_MS: '10' },
  })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { stdout, stderr, code }
}

describe.skipIf(!canRun)('standards scan --journey', () => {
  test('v1 gets the journey with no query value or answer of the model, and the exit code stays', async () => {
    const plain = await cli('--json')
    const walking = await cli('--json', '--journey', join(folder, 'walk'))
    expect([walking.code, walking.stderr]).toEqual([plain.code, plain.stderr])
    const report = JSON.parse(walking.stdout) as ScanReport
    expect(Journey.parse(report.journey)).toMatchObject({ state: 'reached', task: 'price' })
    expect(walking.stdout).not.toContain('ANSWER-nobody-is-told')
    expect(walking.stdout).not.toContain('QUERY-nobody-is-told')
    expect(JSON.parse(plain.stdout)).not.toHaveProperty('journey')
  }, 60_000)

  test('an empty folder is refused', async () => {
    expect(await cli('--journey=')).toMatchObject({ code: 1, stderr: expect.stringContaining('--journey needs a folder') })
  })
})
