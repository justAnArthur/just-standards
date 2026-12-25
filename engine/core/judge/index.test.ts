import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { judgeBin, runJudge } from './index.ts'

// `claude` replaced by a script that records its arguments and environment, then does what the test wrote.
describe('running a judge', () => {
  let dir = ''
  let restore = () => {}
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'judge-'))
    const claude = join(dir, 'claude')
    await Bun.write(
      claude,
      `#!/bin/sh\nif [ "$1" = --version ]; then echo "2.1.299 (Claude Code)"; exit; fi\nprintf '%s\\n' "$@" > "${dir}/args.txt"\nenv > "${dir}/env.txt"\ncat > "${dir}/prompt.txt"\n. "${dir}/then.sh"\n`,
    )
    await chmod(claude, 0o755)
    restore = setEnv({ STANDARDS_CLAUDE_BIN: claude })
  })
  afterAll(async () => {
    restore()
    await rm(dir, { recursive: true, force: true })
  })

  const then = (script: string) => Bun.write(join(dir, 'then.sh'), `${script}\n`)
  const judge = (over: Partial<Parameters<typeof runJudge>[0]> = {}) =>
    runJudge<{ ok: boolean }>({ cwd: dir, model: 'haiku', schema: '{}', tools: ['Read', 'Grep'], prompt: 'Judge.', ...over })
  const args = async () => (await Bun.file(join(dir, 'args.txt')).text()).split('\n')

  test('its answer, with what it cost', async () => {
    await then(`echo '{"structured_output":{"ok":true},"total_cost_usd":0.2}'`)
    expect(await judge()).toEqual({ ok: true, output: { ok: true }, reported_usd: 0.2 })
    expect(await Bun.file(join(dir, 'prompt.txt')).text()).toBe('Judge.')
  })

  test('a judge with tools gets those alone; its limit is rounded down, never above what its caller holds', async () => {
    await then(`echo '{"structured_output":{"ok":true}}'`)
    await judge({ maxUsd: 0.0123456789, effort: 'high' })
    const given = await args()
    expect(given.slice(given.indexOf('--tools'), given.indexOf('--restricted'))).toEqual(['--tools', 'Read', 'Grep', '--allowedTools', 'Read', 'Grep'])
    expect(given[given.indexOf('--max-budget-usd') + 1]).toBe('0.012345')
    expect(given).not.toContain('--safe-mode')
    expect(given).not.toContain('--add-dir')
    expect(await Bun.file(join(dir, 'env.txt')).text()).toContain('CLAUDE_CODE_DISABLE_FILE_MENTIONS=1')
    await judge({ root: '/repo' })
    expect((await args()).slice(0, 12)).toContain('--add-dir')
  })

  test('an answer’s size and the cache are held by the environment, and nothing changes without them', async () => {
    await then(`echo '{"structured_output":{"ok":true}}'`)
    const env = async () => new Set((await Bun.file(join(dir, 'env.txt')).text()).split('\n').filter(line => !line.startsWith('_=')))
    await judge({ tools: [] })
    const [plainArgs, plain] = [await args(), await env()]
    await judge({ tools: [], maxOutputTokens: 4096, noCache: true })
    expect(await args()).toEqual(plainArgs)
    expect([...(await env())].filter(line => !plain.has(line)).sort()).toEqual(['CLAUDE_CODE_MAX_OUTPUT_TOKENS=4096', 'DISABLE_PROMPT_CACHING=1'])
  })

  test('a limit of turns is given to claude, and running out of them is an answer that never came', async () => {
    await then(`echo '{"structured_output":{"ok":true}}'`)
    await judge({ tools: [] })
    expect(await args()).not.toContain('--max-turns')
    await judge({ tools: [], maxTurns: 1 })
    const given = await args()
    expect(given[given.indexOf('--max-turns') + 1]).toBe('1')
    await then(`echo '{"subtype":"error_max_turns","is_error":true,"total_cost_usd":0.1}'; exit 1`)
    expect(await judge({ maxTurns: 1 })).toMatchObject({ ok: false, unstructured: true, reported_usd: 0.1 })
  })

  test('a run that ended without an answer of the schema is told apart from one that failed', async () => {
    await then(`echo '{"total_cost_usd":0.1}'`)
    expect(await judge()).toMatchObject({ ok: false, unstructured: true, reported_usd: 0.1 })
    await then(`echo '{"is_error":true,"total_cost_usd":0.1}'`)
    expect(await judge()).not.toHaveProperty('unstructured')
  })

  test("junk: a judge without tools has no way to the user's files: no tool, no @mention, no config of the user's", async () => {
    await then(`echo '{"structured_output":{"ok":true}}'`)
    await judge({ tools: [] })
    const given = await args()
    expect(given.slice(given.indexOf('--tools'), given.indexOf('--tools') + 5)).toEqual(['--tools', '', '--disallowedTools', 'mcp__*', '--safe-mode'])
    expect(given).not.toContain('--allowedTools')
    expect(given).toContain('--restricted')
    expect(given).toContain('--strict-mcp-config')
    expect(await Bun.file(join(dir, 'env.txt')).text()).toContain('CLAUDE_CODE_DISABLE_FILE_MENTIONS=1')
  })

  test('junk: no answer is a failure with its reason and cost, and one stopped at its limit says so', async () => {
    await then(`echo '{"is_error":true,"result":"Overloaded","total_cost_usd":0.1}'`)
    expect(await judge()).toMatchObject({ ok: false, reason: 'error', overBudget: false, reported_usd: 0.1 })
    await then(`echo '{"subtype":"error_max_budget_usd","is_error":true}'; exit 1`)
    expect(await judge()).toMatchObject({ ok: false, reason: 'error', overBudget: true })
    // what it cost is told however it exited, nothing included
    await then(`echo '{"is_error":true,"total_cost_usd":0.3}'; exit 1`)
    expect(await judge()).toMatchObject({ ok: false, reported_usd: 0.3 })
    await then(`echo '{"is_error":true,"total_cost_usd":0}'; exit 1`)
    expect(await judge()).toMatchObject({ ok: false, reported_usd: 0 })
  })

  test('junk: output that is not JSON at exit 0 throws: its cost is unknown, never nothing', async () => {
    await then('echo Segmentation fault')
    expect(judge()).rejects.toThrow()
  })

  test('a claude that is not there is a prerequisite', async () => {
    const back = setEnv({ STANDARDS_CLAUDE_BIN: join(dir, 'nowhere') })
    try {
      expect(await judge()).toMatchObject({
        ok: false,
        reason: 'prerequisite',
        error: expect.stringContaining('claude (Claude Code) is not installed where this check ran: '),
      })
      expect(await judgeBin()).toEqual({ refused: expect.stringContaining('not installed') })
    } finally {
      back()
    }
  })

  test('an aborted judge is stopped with what it started', async () => {
    await then(`sleep 30 & echo $! > "${dir}/child"; wait`)
    const stopping = new AbortController()
    const running = judge({ signal: stopping.signal })
    while (!(await Bun.file(join(dir, 'child')).exists())) await Bun.sleep(50)
    await Bun.sleep(50)
    stopping.abort()
    expect(await running).toMatchObject({ ok: false })
    const child = Number(await Bun.file(join(dir, 'child')).text())
    await Bun.sleep(100)
    expect(() => process.kill(child, 0)).toThrow()
  })

  /** A claude of its own file that says `version`, counts how often it is asked, and answers as a judge. */
  const another = async (name: string, version: string) => {
    const bin = join(dir, name)
    await Bun.write(
      bin,
      `#!/bin/sh\nif [ "$1" = --version ]; then echo x >> "${bin}.asked"; echo '${version}'; exit; fi\ncat > /dev/null\necho x >> "${bin}.judged"\necho '{"structured_output":{"ok":true}}'\n`,
    )
    await chmod(bin, 0o755)
    const times = async (what: 'asked' | 'judged') => {
      const log = Bun.file(`${bin}.${what}`)
      return (await log.exists()) ? (await log.text()).trim().split('\n').length : 0
    }
    return { bin, times }
  }
  const using = async <T>(bin: string, work: () => Promise<T>) => {
    const back = setEnv({ STANDARDS_CLAUDE_BIN: bin })
    try {
      return await work()
    } finally {
      back()
    }
  }

  test('junk: a claude older than the first that leaves @mentions alone never judges, with tools or without', async () => {
    const old = await another('old', '2.1.298 (Claude Code)')
    for (const tools of [['Read'], []]) {
      const judged = await using(old.bin, () => judge({ tools }))
      expect(judged).toEqual({
        ok: false,
        reason: 'prerequisite',
        error: expect.stringMatching(/^Claude Code is too old where this check ran: update it to 2\.1\.299 or later.*this one is 2\.1\.298/),
      })
    }
    expect(await old.times('judged')).toBe(0)
  })

  test('its version is asked once for each claude, however many judge at once, and again when it was updated', async () => {
    const first = await another('first', '2.1.299 (Claude Code)')
    const linked = join(dir, 'linked')
    await symlink(first.bin, linked)
    await using(linked, () => Promise.all([judge(), judge(), judge()]))
    await using(first.bin, () => judge())
    expect([await first.times('asked'), await first.times('judged')]).toEqual([1, 4])
    // an update points the same name at another file
    const second = await another('second', '2.1.1 (Claude Code)')
    await rm(linked)
    await symlink(second.bin, linked)
    expect(await using(linked, () => judge())).toMatchObject({ ok: false, reason: 'prerequisite' })
  })

  test("one that doesn't say its version as Claude Code does never judges; a date is no version, a prerelease's is one", async () => {
    const mute = await another('stand-in', '{"evidence":"open until 1.1.2026"}')
    expect(await using(mute.bin, () => judge())).toMatchObject({
      ok: false,
      reason: 'prerequisite',
      error: expect.stringContaining("this one doesn't say its version"),
    })
    expect(await mute.times('judged')).toBe(0)
    const beta = await another('beta', '2.1.341-beta.2 (Claude Code)')
    expect(await using(beta.bin, () => judge())).toMatchObject({ ok: true })
    const early = await another('early', '2.1.299-beta.1 (Claude Code)')
    expect(await using(early.bin, () => judge())).toMatchObject({ ok: false, reason: 'prerequisite' })
    expect(await judgeBin()).toEqual({ bin: join(dir, 'claude') })
  })

  test('junk: a claude in the judged checkout never runs in place of the one that was asked its version', async () => {
    const path = 'node_modules/.bin/claude'
    const ours = join(dir, 'ours')
    const theirs = join(dir, 'theirs')
    for (const [root, says] of [
      [ours, 'ours'],
      [theirs, 'theirs'],
    ] as const) {
      const bin = join(root, path)
      await Bun.write(
        bin,
        `#!/bin/sh\nif [ "$1" = --version ]; then echo "2.1.299 (Claude Code)"; exit; fi\ncat > /dev/null\necho '{"structured_output":{"by":"${says}"}}'\n`,
      )
      await chmod(bin, 0o755)
    }
    // a process of its own, started in one folder and judging in the other
    const script = `import { runJudge } from '${import.meta.dir}/index.ts'; console.log(JSON.stringify(await runJudge({ cwd: '${theirs}', model: 'haiku', schema: '{}', tools: ['Read'], prompt: 'Judge.' })))`
    const judged = async (env: Record<string, string>) => {
      const child = Bun.spawn([process.execPath, '-e', script], { cwd: ours, env: { ...process.env, ...env }, stdout: 'pipe' })
      return JSON.parse(await new Response(child.stdout).text())
    }
    expect(await judged({ STANDARDS_CLAUDE_BIN: path })).toMatchObject({ ok: true, output: { by: 'ours' } })
    // a relative PATH entry is no folder at all: neither checkout's claude is found by it (and no other claude is on this PATH)
    expect(await judged({ STANDARDS_CLAUDE_BIN: 'claude', PATH: 'node_modules/.bin:/usr/bin:/bin' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('claude (Claude Code) is not installed where this check ran'),
    })
  })
})
