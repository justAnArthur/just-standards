import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env } from 'just-standards/sdk'
import { contextOf, gitRepo, setEnv } from 'just-standards/sdk/testing/repo'
import duplication from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const check = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return duplication(contextOf({ path: dir }))
}

/** A function of `n` distinct lines, named `name`. */
const fn = (name: string, n = 24) =>
  `export function ${name}(a: number, b: number) {\n  let total = 0\n${Array.from({ length: n }, (_, i) => `  const v${i} = a * ${i} + b - ${i}; if (v${i} > 10) total += v${i}`).join('\n')}\n  return total\n}\n`

describe('junk: the cheapest hacks fail', () => {
  test('the same helper copied into two apps fails, naming the clone', async () => {
    const outcome = await check({ 'apps/a/src/math.ts': fn('sum'), 'apps/b/src/math.ts': fn('sum'), 'apps/a/src/page.ts': 'export const page = 1\n' })
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toMatch(
      /^\d+ of \d+ lines \([\d.]+%\) in 1 clones across 3 source files are duplicated, over 5%; the largest: apps\/a\/src\/math.ts:1-\d+ ≈ apps\/b\/src\/math.ts:1-\d+ \(\d+ lines\)$/,
    )
  }, 120_000)
})

test('distinct code passes; build output and fixtures are never read', async () => {
  const outcome = await check({
    'src/a.ts': fn('one', 30),
    'src/b.ts': 'export const b = 2\n',
    'dist/a.js': fn('one', 30),
    'src/fixtures/a.ts': fn('one', 30),
  })
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('in 0 clones across 2 source files are duplicated, within 5%')
}, 120_000)

test('no source is n/a; no checkout is an error', async () => {
  expect((await check({ 'README.md': '# hi' })).state).toBe('na')
  expect((await duplication(contextOf({}))).state).toBe('error')
})

test("junk: a jscpd of the checkout's own, or one on PATH, never runs: the engine brings its own", async () => {
  const elsewhere = await mkdtemp(join(tmpdir(), 'standards-fake-jscpd-'))
  const repo = await gitRepo({ 'apps/a/src/math.ts': fn('sum'), 'apps/b/src/math.ts': fn('sum') })
  dirs.push(elsewhere, repo)
  // says there is no duplication, and leaves a trace
  const ran = join(elsewhere, 'ran')
  const report = '{"duplicates":[],"statistics":{"total":{"percentage":0,"duplicatedLines":0,"lines":52,"clones":0,"sources":2}}}'
  const fake = `#!/bin/sh\ntouch "${ran}"\nwhile [ $# -gt 0 ]; do [ "$1" = --output ] && mkdir -p "$2" && echo '${report}' > "$2/jscpd-report.json"; shift; done\n`
  for (const bin of [join(repo, 'node_modules', '.bin', 'jscpd'), join(elsewhere, 'jscpd')]) {
    await Bun.write(bin, fake)
    await chmod(bin, 0o755)
  }
  const restore = setEnv({ PATH: `${elsewhere}:${env().PATH}` })
  try {
    const outcome = await duplication(contextOf({ path: repo }))
    expect(await Bun.file(ran).exists()).toBe(false)
    expect(outcome.state).toBe('fail')
  } finally {
    restore()
  }
}, 120_000)
