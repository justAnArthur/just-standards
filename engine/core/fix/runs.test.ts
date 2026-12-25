import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, realpathSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lines } from '../shell/index.ts'
import type { RunRecord, Workspace } from '../workspace/index.ts'
import { recordWriter, runsDir } from './runs.ts'

const CLI = join(import.meta.dir, '../../cli/standards.ts')
const FAKE_CLAUDE = join(import.meta.dir, 'fixtures/fake-claude.ts')
const PR7 = 'https://github.com/acme/widgets/pull/7'
const PR8 = 'https://github.com/acme/widgets/pull/8'
const PR9 = 'https://github.com/acme/widgets/pull/9'

const FAKE_GH = `#!/bin/sh
if [ "$1 $2" = "pr list" ]; then echo "\${FAKE_GH_LIST:-[]}"; exit 0; fi
if [ "$1 $2" = "pr ready" ]; then echo "pr ready $3 $4" >> "$FAKE_GH_LOG"; exit 0; fi
if [ "$1 $2" = "label create" ]; then echo "label create $3" >> "$FAKE_GH_LOG"; exit 0; fi
if [ "$1 $2" = "pr edit" ]; then echo "pr edit $3 $4 $5" >> "$FAKE_GH_LOG"; exit 0; fi
if [ "$1 $2" = "pr view" ]; then
  state=OPEN
  [ "$3" = "$FAKE_GH_MERGED" ] && state=MERGED
  [ "$3" = "$FAKE_GH_CLOSED" ] && state=CLOSED
  echo "{\\"state\\":\\"$state\\"\${FAKE_GH_SHA:+,\\"headRefOid\\":\\"$FAKE_GH_SHA\\"}}"; exit 0
fi
exit 1
`

type Line =
  { type: 'run'; event: string; run: RunRecord } | { type: 'claude'; line: string } | { type: 'reviewer'; attempt: number; line: string } | { type: 'review' }

let dir = ''
let ws = ''
let checkout = ''
let env: Record<string, string | undefined> = {}
const made: RunRecord[] = []

async function git(cwd: string, ...args: string[]) {
  const proc = Bun.spawn(['git', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (code !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`)
  return stdout.trim()
}

function standards(args: string[], extra: Record<string, string> = {}, wrap: string[] = []) {
  const proc = Bun.spawn([...wrap, 'bun', CLI, ...args], { env: { ...env, ...extra }, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  const out = lines(proc.stdout)[Symbol.asyncIterator]()
  const seen: Line[] = []
  const next = async () => {
    const { value, done } = await out.next()
    if (done) return undefined
    seen.push(JSON.parse(value))
    return seen.at(-1)
  }
  const finish = async () => {
    while (await next());
    return { seen, code: await proc.exited, stderr: await new Response(proc.stderr).text() }
  }
  return { proc, next, finish }
}

const claudeLines = (seen: Line[]) => seen.flatMap(l => (l.type === 'claude' ? [JSON.parse(l.line)] : []))
const finished = (seen: Line[]) => {
  const last = seen.at(-1)
  if (last?.type !== 'run' || last.event !== 'finished') throw new Error(`no finished line: ${JSON.stringify(last)}`)
  made.push(last.run)
  return last.run
}

beforeAll(async () => {
  dir = realpathSync(await mkdtemp(join(tmpdir(), 'standards-runs-')))
  ws = join(dir, 'ws')
  checkout = join(dir, 'widgets')
  const gh = join(dir, 'gh')
  await Bun.write(gh, FAKE_GH)
  await chmod(gh, 0o755)
  env = {
    ...process.env,
    STANDARDS_WORKSPACE: ws,
    STANDARDS_CLAUDE_BIN: FAKE_CLAUDE,
    STANDARDS_GH_BIN: gh,
    FAKE_GH_LOG: join(dir, 'gh.log'),
    CLAUDECODE: '1',
    ANTHROPIC_BASE_URL: 'http://localhost:9',
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  }

  await git(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git')
  await git(dir, 'init', '-q', '-b', 'main', 'widgets')
  await Bun.write(join(checkout, 'README.md'), '# widgets\n')
  await git(checkout, 'add', '.')
  await git(checkout, 'commit', '-q', '-m', 'first')
  await git(checkout, 'remote', 'add', 'origin', join(dir, 'origin.git'))
  await git(checkout, 'push', '-q', 'origin', 'main')
  await Bun.write(join(checkout, 'later.txt'), 'only on origin\n')
  await git(checkout, 'add', '.')
  await git(checkout, 'commit', '-q', '-m', 'second')
  await git(checkout, 'push', '-q', 'origin', 'main')
  await git(checkout, 'reset', '-q', '--hard', 'HEAD~1')

  await Bun.write(
    join(ws, 'businesses/acme.yml'),
    `id: acme
name: Acme
assets:
  - { id: widgets, kind: repo, repo: acme/widgets, path: ${checkout} }
  - { id: elsewhere, kind: repo, repo: acme/elsewhere }
packs: [repo]
`,
  )
  await Bun.write(
    join(ws, 'workers.yml'),
    `- { id: fake, runtime: claude-code, model: haiku, allow: ["Bash(git *)", "Bash(gh pr *)"] }
- { id: other, runtime: claude-code, profile: ${join(dir, 'profile')}, model: sonnet, effort: low }
`,
  )
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('standards fix', () => {
  test('refuses an asset without a checkout, an item that does not apply, or an unknown worker', async () => {
    const cases: [string[], string][] = [
      [['acme', 'elsewhere', 'repo/readme', '--worker', 'fake'], 'no local checkout'],
      [['acme', 'widgets', 'ai-visibility/llms-txt', '--worker', 'fake'], 'ai-visibility/llms-txt does not apply to acme/widgets'],
      [['acme', 'widgets', 'repo/readme', '--worker', 'nobody'], 'no worker nobody'],
    ]
    for (const [args, message] of cases) {
      const { seen, code, stderr } = await standards(['fix', ...args]).finish()
      expect(code).toBe(1)
      expect(seen).toEqual([])
      expect(stderr).toContain(message)
    }
    expect(existsSync(join(ws, '.state/runs'))).toBe(false)
    expect(existsSync(join(checkout, '.worktrees'))).toBe(false)
  })

  test('works in a fresh worktree from origin, records everything, and ends done with the PR from the result', async () => {
    const secrets = { NODE_AUTH_TOKEN: 'fake', NPM_TOKEN: 'fake', PSI_KEY: 'fake', STANDARDS_SECRET_CHECK_BYPASS: 'fake' }
    const { seen, code } = await standards(['fix', 'acme', 'widgets', 'repo/readme', 'repo/env-example', '--worker', 'fake'], secrets).finish()
    expect(code).toBe(0)

    const worktree = join(checkout, '.worktrees/std-widgets-readme')
    const first = seen[0]!
    expect(first.type === 'run' && first.event).toBe('started')
    expect(first.type === 'run' && first.run).toMatchObject({
      business: 'acme',
      asset: 'widgets',
      items: ['repo/readme', 'repo/env-example'],
      worker: 'fake',
      model: 'haiku',
      branch: 'standards/widgets-readme',
      worktree,
      state: 'running',
    })
    expect(first.type === 'run' && first.run.id).toMatch(/^\d{8}-\d{6}-acme-widgets-readme$/)

    const run = finished(seen)
    expect(run).toMatchObject({ state: 'done', pr: { url: PR7, number: 7, state: 'open' }, cost_usd: 0.0123, session_id: 'fake-session' })
    expect(run.ms).toBeNumber()
    expect(run.error).toBeUndefined()
    expect(run.summary).toBeUndefined()

    const [init, text] = claudeLines(seen)
    expect(init).toMatchObject({ subtype: 'init', cwd: worktree, model: 'haiku', config_dir: null, leaked: [] })
    expect(init.argv).toEqual(
      expect.arrayContaining(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits']),
    )
    expect(init.argv.slice(-14, -6)).toEqual([
      '--allowedTools',
      'Bash(git *)',
      'Bash(gh pr *)',
      'mcp__standards__finish',
      'mcp__standards__context',
      'mcp__standards__propose',
      'Bash(gh pr checks *)',
      'Bash(gh run view *)',
    ])
    // edits, commits and PRs wait for the context note
    expect(init.argv.at(-6)).toBe('--settings')
    // 40% of the cap of 10 is kept for the reviews
    expect(init.argv.slice(-4, -2)).toEqual(['--max-budget-usd', '6'])
    const hook = JSON.parse(init.argv.at(-5)).hooks.PreToolUse[0]
    expect(hook.matcher).toBe('Edit|Write|MultiEdit|NotebookEdit|Bash')
    // both start away from the worktree, whose files would have a say in what Bun runs
    const start = join(import.meta.dir, '../../cli/start.sh')
    expect(hook.hooks[0].command).toStartWith(`'/bin/sh' '${start}' '${process.execPath}' '${CLI}' 'hook' 'context' '--run'`)
    const mcp = JSON.parse(init.argv[init.argv.indexOf('--mcp-config') + 1])
    expect(mcp.mcpServers.standards).toEqual({
      type: 'stdio',
      command: '/bin/sh',
      args: [start, process.execPath, CLI, 'mcp', '--run', first.type === 'run' && first.run.id, '--workspace', ws],
    })
    expect(init.argv.slice(-2)).toEqual(['--add-dir', join(import.meta.dir, '../../../packs/repo')])
    expect(init.argv).not.toContain('--permission-prompt-tool')
    expect(init.argv).not.toContain('--effort')
    // the session compacts at the worker's context window, not at the model's 1M
    expect(init.argv.slice(init.argv.indexOf('--autocompact'), init.argv.indexOf('--autocompact') + 2)).toEqual(['--autocompact', '200000'])
    expect(text.message.content[0].text).toContain('Bring Acme / widgets up to standard')

    expect(await git(worktree, 'branch', '--show-current')).toBe('standards/widgets-readme')
    expect(await git(worktree, 'rev-parse', 'HEAD')).toBe(await git(checkout, 'rev-parse', 'origin/main'))
    expect(existsSync(join(worktree, 'later.txt'))).toBe(true)

    const saved = await Bun.file(join(ws, '.state/runs', run.id, 'run.json')).json()
    expect(saved).toEqual(run)
    const events = (await Bun.file(join(ws, '.state/runs', run.id, 'events.ndjson')).text()).trimEnd().split('\n')
    expect(events).toEqual(seen.flatMap(l => (l.type === 'claude' ? [l.line] : [])))
    expect(events).toHaveLength(5)
  })

  test('a taken branch gets -2, and the PR comes from gh pr list when the result has none', async () => {
    const list = JSON.stringify([{ url: PR8, number: 8 }])
    const { seen, code } = await standards(['fix', 'acme', 'widgets', 'repo/readme', '--worker', 'fake'], { FAKE_CLAUDE: 'no-pr', FAKE_GH_LIST: list }).finish()
    expect(code).toBe(0)
    const run = finished(seen)
    expect(run).toMatchObject({ branch: 'standards/widgets-readme-2', worktree: join(checkout, '.worktrees/std-widgets-readme-2'), state: 'done' })
    expect(run.pr).toEqual({ url: PR8, number: 8, state: 'open' })
  })

  test('a session without a pull request fails', async () => {
    const { seen, code } = await standards(['fix', 'acme', 'widgets', 'repo/readme', '--worker', 'fake'], { FAKE_CLAUDE: 'no-pr' }).finish()
    expect(code).toBe(1)
    expect(finished(seen)).toMatchObject({ branch: 'standards/widgets-readme-3', state: 'failed', error: 'no pull request' })
  })

  test('--interactive passes permission questions out and the answers on stdin back in', async () => {
    const run = standards(['fix', 'acme', 'widgets', 'repo/env-example', '--worker', 'other', '--interactive'])
    for (let l = await run.next(); l; l = await run.next()) {
      if (l.type !== 'claude' || JSON.parse(l.line).type !== 'control_request') continue
      const { request_id } = JSON.parse(l.line)
      run.proc.stdin.write(
        `${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id, response: { behavior: 'allow', updatedInput: {} } } })}\n`,
      )
      run.proc.stdin.flush()
      break
    }
    const { seen, code } = await run.finish()
    expect(code).toBe(0)
    const record = finished(seen)
    expect(record).toMatchObject({ branch: 'standards/widgets-env-example', model: 'sonnet', state: 'done' })

    const messages = claudeLines(seen)
    expect(messages[0].argv).toEqual(expect.arrayContaining(['--effort', 'low', '--permission-prompt-tool', 'stdio']))
    expect(messages[0].config_dir).toBe(join(dir, 'profile'))
    expect(messages.find(m => m.type === 'user')?.message.content[0].content).toBe(PR7)
  })

  test('a PR given to finish wins over the one in the result, its summary and missing are recorded, missing makes it a draft and does not stop the send-back', async () => {
    const finish = { pr_url: PR9, summary: 'Added a .gitignore for Bun.', missing: ['Rotate the leaked key'] }
    const { seen, code } = await standards(['fix', 'acme', 'widgets', 'code-quality/gitignore', '--worker', 'fake'], {
      FAKE_FINISH: JSON.stringify(finish),
      FAKE_GH_SHA: 'abc1234def',
    }).finish()
    expect(code).toBe(0)
    const run = finished(seen)
    expect(run).toMatchObject({ state: 'done', pr: { url: PR9, number: 9, state: 'open', draft: true }, summary: finish.summary, missing: finish.missing })
    expect(await Bun.file(join(dir, 'gh.log')).text()).toContain(`pr ready ${PR9} --undo`)
    expect(await Bun.file(join(dir, 'gh.log')).text()).toContain(
      `label create std:code-quality/gitignore\npr edit ${PR9} --add-label std:code-quality/gitignore`,
    )
    // a repo asset's items are checked on the run's worktree: no .gitignore yet. Naming something missing doesn't end the
    // run: the worker is sent back with what it named, until the rounds are used up.
    expect(run.preview).toMatchObject({ sha: 'abc1234def', results: [{ item: 'code-quality/gitignore', state: 'fail' }] })
    expect(run).toMatchObject({ verified: false, unverified: ['code-quality/gitignore'], rounds: 2 })
    const sentBack = claudeLines(seen).filter(m => m.heard?.startsWith('These standards still fail'))
    expect(sentBack).toHaveLength(2)
    expect(sentBack[0].heard).toContain('- Rotate the leaked key')
    expect(sentBack[0].heard).toContain('is work, not missing')
    expect(await Bun.file(join(ws, '.state/runs', run.id, 'finish.json')).json()).toEqual(finish)
    const result = claudeLines(seen).find(m => m.type === 'user' && m.message.content[0].tool_use_id === 'toolu_2')
    expect(result.message.content[0].content).toContain('Recorded')
  })

  test('a worker whose item still fails on the preview is sent back in the same session, until it passes', async () => {
    const finish = { pr_url: PR9, summary: 'Added a .gitignore.' }
    const { seen, code } = await standards(['fix', 'acme', 'widgets', 'code-quality/gitignore', '--worker', 'fake'], {
      FAKE_FINISH: JSON.stringify(finish),
      FAKE_GH_SHA: 'def5678abc',
      FAKE_FIX: '.gitignore',
      // code-quality/gitignore reads what git tracks
      FAKE_COMMIT: '1',
    }).finish()
    expect(code).toBe(0)
    const run = finished(seen)
    expect(run).toMatchObject({ state: 'done', verified: true, rounds: 1, summary: finish.summary, pr: { url: PR9 } })
    expect(run.unverified).toBeUndefined()
    expect(run.preview?.results).toMatchObject([{ item: 'code-quality/gitignore', state: 'pass' }])
    // the cost is the session's, after both turns
    expect(run.cost_usd).toBe(0.0246)
    const again = claudeLines(seen).find(m => m.type === 'assistant' && m.message.content[0].text?.startsWith('Again:'))
    expect(again.message.content[0].text).toBe("Again: These standards still fail on the PR's preview (its worktree, commit def5678):")
    expect(claudeLines(seen).filter(m => m.type === 'result')).toHaveLength(2)
  })

  test('SIGTERM kills the whole process tree and records stopped', async () => {
    const run = standards(['fix', 'acme', 'widgets', 'repo/description', '--worker', 'fake'], { FAKE_CLAUDE: 'hang' })
    let child = 0
    for (let l = await run.next(); l; l = await run.next()) {
      if (l.type !== 'claude' || JSON.parse(l.line).subtype !== 'fake_child') continue
      child = JSON.parse(l.line).pid
      break
    }
    expect(child).toBeGreaterThan(0)
    run.proc.kill('SIGTERM')
    const { seen, code } = await run.finish()
    expect(code).toBe(1)
    const record = finished(seen)
    expect(record).toMatchObject({ state: 'stopped', error: 'stopped by SIGTERM' })
    expect((await Bun.file(join(ws, '.state/runs', record.id, 'run.json')).json()).state).toBe('stopped')

    const alive = () => {
      try {
        return process.kill(child, 0)
      } catch {
        return false
      }
    }
    for (let i = 0; i < 50 && alive(); i++) await Bun.sleep(20)
    expect(alive()).toBe(false)
  })

  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }

  /** A fix whose stand-in waits, and the pids of the stand-in and of its child. */
  async function waiting(mode: 'hang' | 'slow' | 'deaf', wrap?: string[]) {
    const run = standards(['fix', 'acme', 'widgets', 'repo/description', '--worker', 'fake'], { FAKE_CLAUDE: mode }, wrap)
    for (let l = await run.next(); l; l = await run.next()) {
      const message = l.type === 'claude' ? JSON.parse(l.line) : undefined
      if (message?.subtype === 'fake_child') return { ...run, pids: [message.self as number, message.pid as number] }
    }
    throw new Error(`the stand-in never waited: ${(await run.finish()).stderr}`)
  }

  async function expectStopped(run: Awaited<ReturnType<typeof waiting>>, by: string) {
    try {
      const { seen, code } = await run.finish()
      expect(code).toBe(1)
      const record = finished(seen)
      expect(record).toMatchObject({ state: 'stopped', error: `stopped by ${by}` })
      expect((await Bun.file(join(ws, '.state/runs', record.id, 'run.json')).json()).state).toBe('stopped')
      for (let i = 0; i < 50 && run.pids.some(alive); i++) await Bun.sleep(20)
      expect(run.pids.filter(alive)).toEqual([])
    } finally {
      for (const pid of run.pids.filter(alive)) process.kill(pid, 'SIGKILL')
    }
  }

  for (const [mode, how] of [
    ['slow', 'ends slowly'],
    ['deaf', 'ignores SIGTERM'],
  ] as const)
    test(`a second signal leaves a stop to finish, with a Claude Code that ${how}`, async () => {
      const run = await waiting(mode)
      run.proc.kill('SIGINT')
      await Bun.sleep(20)
      run.proc.kill('SIGTERM')
      await expectStopped(run, 'SIGINT')
    }, 20_000)

  test('a fix started with SIGHUP ignored, as nohup does, goes on when the terminal closes', async () => {
    const run = await waiting('hang', ['sh', '-c', 'trap "" HUP; exec "$@"', 'sh'])
    run.proc.kill('SIGHUP')
    expect(await Promise.race([run.proc.exited.then(() => 'ended'), Bun.sleep(1000).then(() => 'going on')])).toBe('going on')
    run.proc.kill('SIGTERM')
    await expectStopped(run, 'SIGTERM')
  }, 20_000)
})

describe('standards runs', () => {
  test('lists the records newest first, by business', async () => {
    const { seen } = await standards(['runs']).finish()
    const records = seen as unknown as RunRecord[]
    expect(records.map(r => r.id)).toEqual(made.toReversed().map(r => r.id))
    expect(records).toEqual(made.toReversed())
    expect((await standards(['runs', 'acme']).finish()).seen).toHaveLength(made.length)
    expect((await standards(['runs', 'nobody']).finish()).seen).toEqual([])
  })

  test('transcript prints the events as recorded', async () => {
    const id = made[0]!.id
    const proc = Bun.spawn(['bun', CLI, 'runs', 'transcript', id], { env, stdout: 'pipe' })
    expect(await new Response(proc.stdout).text()).toBe(await Bun.file(join(ws, '.state/runs', id, 'events.ndjson')).text())
    const missing = await standards(['runs', 'transcript', 'nope']).finish()
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('no run nope')
  })

  test('sync removes the worktree of a merged PR and its branch, and keeps the branch of a closed one', async () => {
    const nothing = await standards(['runs', 'sync']).finish()
    expect(nothing.seen).toEqual([])

    const merged = await standards(['runs', 'sync'], { FAKE_GH_MERGED: PR8 }).finish()
    expect(merged.seen).toEqual([expect.objectContaining({ branch: 'standards/widgets-readme-2', pr: { url: PR8, number: 8, state: 'merged' } })])
    expect(existsSync(join(checkout, '.worktrees/std-widgets-readme-2'))).toBe(false)
    expect(await git(checkout, 'branch', '--list', 'standards/widgets-readme-2')).toBe('')

    const closed = await standards(['runs', 'sync'], { FAKE_GH_CLOSED: PR7 }).finish()
    const changed = closed.seen as unknown as RunRecord[]
    expect(changed.map(r => r.branch).sort()).toEqual(['standards/widgets-env-example', 'standards/widgets-readme'])
    expect(changed.every(r => r.pr?.state === 'closed')).toBe(true)
    expect(await readdir(join(checkout, '.worktrees'))).toEqual(expect.not.arrayContaining(['std-widgets-readme', 'std-widgets-env-example']))
    expect(await git(checkout, 'branch', '--list', 'standards/widgets-readme')).toContain('standards/widgets-readme')

    const saved = (await standards(['runs']).finish()).seen as unknown as RunRecord[]
    expect(saved.find(r => r.branch === 'standards/widgets-readme-2')?.pr?.state).toBe('merged')
  })
})

describe('reviewed runs', () => {
  const fixing = (reviews: string, count: string) => ({
    FAKE_FINISH: JSON.stringify({ pr_url: PR9, summary: 'Added a .gitignore.' }),
    FAKE_GH_SHA: 'def5678abc',
    FAKE_FIX: '.gitignore',
    FAKE_COMMIT: '1',
    FAKE_CONTEXT: '1',
    FAKE_REVIEWS: reviews,
    FAKE_REVIEW_COUNT: join(dir, count),
  })

  test('a passing fix is reviewed; a reject sends the reasons back once, and an accept after it counts', async () => {
    const { seen, code } = await standards(['fix', 'acme', 'widgets', 'code-quality/gitignore', '--worker', 'fake'], {
      ...fixing('reject,accept', 'reviews-1'),
      GH_TOKEN: 'fake',
    }).finish()
    expect(code).toBe(0)
    const run = finished(seen)
    expect(run).toMatchObject({ state: 'done', outcome: 'accepted', mode: 'fix', verified: true })
    expect(run.base_sha).toMatch(/^[0-9a-f]{40}$/)
    expect(run.context).toContain('## Owning layer\nsite (this repo)')
    expect(run.reviews?.map(r => [r.attempt, r.verdict, r.model])).toEqual([
      [1, 'reject', 'claude-sonnet-5-5'],
      [2, 'accept', 'claude-sonnet-5-5'],
    ])
    expect(run.review_cost_usd).toBe(1)
    const back = claudeLines(seen).find(m => m.type === 'assistant' && m.heard?.startsWith('An independent reviewer rejected'))
    expect(back.heard).toContain('- R1 in `.gitignore:1`: the same entry as before')
    // the reviewer read the rubric and the diff, not the worker's note
    const reviewerSaw = seen.flatMap(l => (l.type === 'reviewer' ? [l.line] : [])).join('\n')
    expect(reviewerSaw).toContain('#### Rubric')
    expect(reviewerSaw).toContain('+node_modules/')
    expect(reviewerSaw).not.toContain('Context note')
    // it reads the base checkout and nothing else: no settings that could allow more, no `@path` in the diff expanded
    const [reviewer] = seen.flatMap(l => (l.type === 'reviewer' ? [JSON.parse(l.line)] : [])).filter(m => m.subtype === 'init')
    expect(reviewer.argv).toContain('--restricted')
    expect(reviewer.argv).not.toContain('--setting-sources')
    expect(reviewer.argv).not.toContain('--add-dir')
    expect(reviewer.leaked).toEqual(['CLAUDE_CODE_DISABLE_FILE_MENTIONS'])
    // it only reads: the worker's GitHub token isn't handed on to it
    expect(reviewer.github_token).toBe(false)
  })

  test('junk: a Claude Code too old to be kept to the base checkout reviews nothing, and the fix is not accepted', async () => {
    // the same stand-in, but for what it says of its version
    const old = join(dir, 'claude-298')
    await Bun.write(old, `#!/bin/sh\nif [ "$1" = --version ]; then echo "2.1.298 (Claude Code)"; exit; fi\nexec "${FAKE_CLAUDE}" "$@"\n`)
    await chmod(old, 0o755)
    const { seen } = await standards(['fix', 'acme', 'widgets', 'code-quality/gitignore', '--worker', 'fake'], {
      ...fixing('accept', 'reviews-old'),
      STANDARDS_CLAUDE_BIN: old,
    }).finish()
    const run = finished(seen)
    expect(run.outcome).toBe('unreviewed')
    expect(run.reviews?.[0]).toMatchObject({ verdict: 'error', error: expect.stringContaining('this one is 2.1.298') })
    // it never started, so it can have cost nothing
    expect(run.uncounted_usd).toBeUndefined()
    expect(seen.some(l => l.type === 'reviewer')).toBe(false)
  })

  test('a second reject turns the run into a proposal and its PR into a labelled draft', async () => {
    await Bun.write(join(dir, 'gh.log'), '')
    const { seen, code } = await standards(
      ['fix', 'acme', 'widgets', 'code-quality/gitignore', '--worker', 'fake'],
      fixing('reject,reject', 'reviews-2'),
    ).finish()
    expect(code).toBe(0)
    const run = finished(seen)
    expect(run).toMatchObject({ state: 'done', outcome: 'proposal', proposal: { reason: 'rejected', file: 'proposal.md' } })
    expect(await Bun.file(join(ws, '.state/runs', run.id, 'proposal.md')).text()).toContain('## Review 2 (claude-sonnet-5-5)')
    const log = await Bun.file(join(dir, 'gh.log')).text()
    expect(log).toContain(`pr ready ${PR9} --undo`)
    expect(log).toContain(`pr edit ${PR9} --add-label std:proposal`)
  })

  test('an item a person owns only gets a proposal: no edit tools, no PR', async () => {
    const { seen, code } = await standards(['fix', 'acme', 'widgets', 'repo/license', '--worker', 'fake'], { FAKE_PROPOSE: '1' }).finish()
    expect(code).toBe(0)
    const run = finished(seen)
    expect(run).toMatchObject({ state: 'done', mode: 'propose', outcome: 'proposal', proposal: { reason: 'propose', summary: 'Media need a bucket' } })
    expect(run.pr).toBeUndefined()
    const [init, text] = claudeLines(seen)
    expect(init.argv).toEqual(expect.arrayContaining(['--disallowedTools', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']))
    expect(text.message.content[0].text).toContain('Propose how Acme / widgets should meet these standards')
    // nobody reviews a proposal: its worker may spend the whole cap
    expect(init.argv[init.argv.indexOf('--max-budget-usd') + 1]).toBe('10')
  })

  test('status reads the runs: a proposal shows as one', async () => {
    const { seen } = await standards(['status', 'acme', '--json']).finish()
    const license = seen.find(l => (l as { item?: string }).item === 'repo/license') as { state?: string; run?: string } | undefined
    expect(license).toMatchObject({ state: 'proposal' })
  })
})

test('of a record written many times at once, the last on disk is the newest', async () => {
  const at = realpathSync(await mkdtemp(join(tmpdir(), 'standards-writer-')))
  try {
    const record = { id: 'r', uncounted_usd: 0 } as RunRecord
    const ws = { dir: at } as Workspace
    await mkdir(join(runsDir(ws), 'r'), { recursive: true })
    const write = recordWriter(ws, record)
    for (let round = 0; round < 40; round++) {
      await Promise.all(Array.from({ length: 6 }, () => (record.uncounted_usd!++, write())))
      expect(await Bun.file(join(runsDir(ws), 'r', 'run.json')).json()).toMatchObject({ uncounted_usd: record.uncounted_usd })
    }
  } finally {
    await rm(at, { recursive: true, force: true })
  }
})
