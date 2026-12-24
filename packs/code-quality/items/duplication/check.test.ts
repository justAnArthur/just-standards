import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env } from 'just-standards/sdk'
import { contextOf, gitRepo, setEnv } from 'just-standards/sdk/testing/repo'
import duplication, { measured } from './check.ts'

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
      /^\d+ of \d+ lines \([\d.]+%\) in 1 clones across 2 of 3 source files \(jscpd reads none too short to hold a clone\) are duplicated, over 5%; the largest: apps\/a\/src\/math.ts:1-\d+ ≈ apps\/b\/src\/math.ts:1-\d+ \(\d+ lines\)$/,
    )
  }, 120_000)
})

describe('junk: what jscpd did not read is no pass', () => {
  const twice = (text: string) => check({ 'src/a.ts': text, 'src/b.ts': text })
  test('two copies over 1 MB, which it skips by default, are read', async () => {
    const outcome = await twice(fn('big', 16_000))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('across 2 source files are duplicated')
  }, 120_000)
  test('copies inside its ignore comments: too little is left to tell, and it says what was ignored', async () => {
    const outcome = await twice(`// jscpd:ignore-start\n${fn('sum')}// jscpd:ignore-end\n`)
    expect(outcome.state).toBe('error')
    expect(outcome.evidence).toContain("60 of 60 lines are left out by the repo's own jscpd:ignore comments, in src/a.ts, src/b.ts")
  }, 120_000)
  test('a little ignored is said, and the rest judged; what is found in the rest fails all the same', async () => {
    const ignored = `// jscpd:ignore-start\nexport const table = 1\n// jscpd:ignore-end\n`
    const fine = await check({ 'src/a.ts': fn('one', 60) + ignored, 'src/b.ts': 'export const b = 2\n' })
    expect(fine.state).toBe('pass')
    expect(fine.evidence).toContain('; 3 of 68 lines are left out by')
    expect((await twice(fn('sum') + ignored)).state).toBe('fail')
  }, 120_000)
  test('what jscpd counts as one token is one: texts in strings and JSX, a pattern', async () => {
    const prose = 'book a car online in under two minutes, with no deposit and free cancellation'
    const texts = (of: string) => `export const ${of} = {\n${Array.from({ length: 12 }, (_, i) => `  k${i}: '${of} ${prose}',`).join('\n')}\n}\n`
    // too short for it, so there is nothing to judge
    expect((await check({ 'src/en.ts': texts('en'), 'src/sk.ts': texts('sk') })).state).toBe('na')
    const others = {
      'src/a.tsx': `export const T = () => (\n  <p>\n${Array.from({ length: 40 }, () => prose).join('\n')}\n  </p>\n)\n`,
      'src/b.ts': `${Array.from({ length: 12 }, (_, i) => `export const r${i} = /(foo|bar|baz)[a-z]+(\\d{2,3})\\s*(one|two|three)/g`).join('\n')}\n`,
      'src/c.ts': `export const t = \`\n${Array.from({ length: 40 }, () => prose).join('\n')}\n\`\n`,
    }
    expect((await check(others)).state).toBe('na')
    // beside code that is read, they don't count as unread
    const outcome = await check({ ...others, 'src/d.ts': fn('one', 30) })
    expect(outcome.state).toBe('pass')
    expect(outcome.evidence).toContain('across 1 of 4 source files')
  })
  test('files too short for a clone are nothing to judge, not a pass', async () => {
    expect((await twice('export const a = 1\n')).state).toBe('na')
  })
})

test('distinct code passes; build output and fixtures are never read', async () => {
  const outcome = await check({
    'src/a.ts': fn('one', 30),
    'src/b.ts': 'export const b = 2\n',
    'dist/a.js': fn('one', 30),
    'src/fixtures/a.ts': fn('one', 30),
  })
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('in 0 clones across 1 of 2 source files (jscpd reads none too short to hold a clone) are duplicated, within 5%')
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

test('a file is measured in one pass, whatever is in it', () => {
  const n = 200_000
  const texts = [
    `${' '.repeat(n)}/`,
    `=${'\n'.repeat(n)}/`,
    '=/['.repeat(n),
    '"a\\'.repeat(n),
    '/*'.repeat(n),
    '`a\\`'.repeat(n),
    '>'.repeat(n),
    'jscpd:ignore-start\n'.repeat(n / 10),
  ]
  for (const text of texts) {
    const started = performance.now()
    measured(`${text}\n`.repeat(1) + '\n'.repeat(10))
    expect([text.slice(0, 10), performance.now() - started < 1000]).toEqual([text.slice(0, 10), true])
  }
})

test('what closes nothing hides nothing: the code after it is still counted', () => {
  const code = `${fn('sum')}\n`
  for (const open of ['const a = "x\n', "it's\n", 'const r = a /b\n', '/* never closed\n', '`\n', 'jscpd:ignore-start\n'])
    expect([open, measured(open + code).long]).toEqual([open, true])
  expect(measured(`/*\n${code}*/\n`).long).toBe(false)
  expect(measured(`const t = \`\n${code}\`\n`).long).toBe(false)
  expect(measured(`jscpd:ignore-start\n${code}jscpd:ignore-end\n`)).toMatchObject({ long: false, read: 1, ignored: 31 })
})
