import { afterEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Api, ApiError, type Job, type LineKind, type ReportAnswer, RunEnded } from '../api/index.ts'
import { bunSpawn, lineOf, type Proc, proposalOf, runJob, type Spawn, workerHere } from './index.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const job: Job = {
  id: 'run-1234-5678',
  business: { id: 'acme', name: 'Acme', packs: ['seo'], assets: [{ id: 'www', kind: 'website', url: 'https://acme.sk', repo: 'acme/site' }] },
  asset: 'www',
  repo: 'acme/site',
  items: ['seo/title'],
  worker: { id: 'careful', runtime: 'claude-code', model: 'opus', permission_mode: 'manual', allow: [], max_cost_usd: 10 },
  sources: [{ id: 'src-1', repo: 'acme/packs', sha: 'abc1234' }],
}

/** A process whose stdout is the given lines; `gate` holds a line back until its promise resolves. */
function fakeProc(lines: (string | Promise<string>)[], code: number | null = 0): Proc & { written: string[]; killed: boolean } {
  const proc = {
    written: [] as string[],
    killed: false,
    lines: (async function* () {
      for (const line of lines) yield await line
    })(),
    write: (line: string) => proc.written.push(line),
    kill: () => {
      proc.killed = true
    },
    exited: Promise.resolve(code),
    stderr: Promise.resolve(''),
    gone: async () => true,
  }
  return proc
}

interface Harness {
  reports: { kind: LineKind; line: string }[][]
  sent: { from: number; acked: string[] }[]
  finished: { state: string; error?: string }[]
  spawned: string[][]
  git: string[][]
  logs: string[]
}

/** A reply held back until a report carries a line it waits for: the app's answer to a run that has reached that point. */
interface Held {
  until: (line: { kind: LineKind; line: string }) => boolean
  reply: ReportAnswer | Error
}
/** Held until the fix has started: its first `run` line is reported. */
const onceFixing = (reply: ReportAnswer | Error): Held => ({ until: line => line.kind === 'run', reply })

async function harness(procs: Proc[], replies: (ReportAnswer | Error | Held)[] = []) {
  const home = await mkdtemp(join(tmpdir(), 'runner-jobs-'))
  dirs.push(home)
  const h: Harness = { reports: [], sent: [], finished: [], spawned: [], git: [], logs: [] }
  const client = {
    report: async (_token: string, _run: string, report: { from: number; lines: { kind: LineKind; line: string }[]; acked: string[] }) => {
      h.sent.push({ from: report.from, acked: report.acked })
      h.reports.push(report.lines)
      const head = replies[0]
      const held = head && !(head instanceof Error) && 'until' in head
      // the reports before the run reaches the held reply's point (the pace's quiet reports) get the usual answer
      const next = held
        ? report.lines.some(head.until)
          ? (replies.shift() as Held).reply
          : { stop: false, answers: [] }
        : (replies.shift() ?? { stop: false, answers: [] })
      if (next instanceof Error) throw next
      return next
    },
    finish: async (_token: string, _run: string, state: string, error?: string) => {
      h.finished.push({ state, ...(error ? { error } : {}) })
    },
  } as unknown as Api
  const spawn: Spawn = argv => {
    h.spawned.push(argv)
    return procs.shift()!
  }
  const ctx = {
    client,
    token: 'jsr_x',
    home,
    dataDir: join(home, 'data'),
    standards: ['standards'],
    checkouts: [{ repo: 'Acme/Site', path: '~/Projects/acme/site' }],
    spawn,
    git: async (argv: string[]) => (h.git.push(argv), { code: 0, stdout: '', stderr: '' }),
    log: (line: string) => h.logs.push(line),
    flushMs: 1,
    sleep: (ms: number) => Bun.sleep(ms),
  }
  return { h, ctx, home }
}

const claude = (value: object) => JSON.stringify({ type: 'claude', line: JSON.stringify(value) })
const ask = { type: 'control_request', request_id: 'req_1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'bun test' } } }

test('a job: the workspace, the check, then the fix, its lines reported and the app’s answer sent to its stdin', async () => {
  let answered!: () => void
  const answer = new Promise<string>(resolve => (answered = () => resolve(JSON.stringify({ type: 'run', event: 'finished', run: { id: 'r', state: 'done' } }))))
  const check = fakeProc([JSON.stringify({ type: 'result', item: 'seo/title', asset: 'www', state: 'fail', evidence: 'no <title>' })])
  const fix = fakeProc([JSON.stringify({ type: 'run', event: 'started', run: { id: 'r', state: 'running' } }), claude(ask), answer])
  const { h, ctx, home } = await harness([check, fix])
  // The app answers once it has seen the question; the run goes on after that.
  let asked = false
  ctx.client.report = async (_token, _run, { lines, from, acked }) => {
    h.reports.push(lines)
    h.sent.push({ from, acked })
    if (asked || !lines.some(l => l.line.includes('control_request'))) return { stop: false, answers: [] }
    asked = true
    setTimeout(answered, 5)
    return { stop: false, answers: [{ requestId: 'req_1', behavior: 'allow' as const, input: { command: 'bun test' } }] }
  }
  await runJob(job, ctx)

  const ws = join(home, 'data', 'workspaces', 'acme')
  expect(JSON.parse(await readFile(join(ws, 'businesses', 'acme.yml'), 'utf8')).assets).toEqual([
    { id: 'www', kind: 'website', url: 'https://acme.sk', repo: 'acme/site', path: join(home, 'Projects/acme/site') },
  ])
  expect(JSON.parse(await readFile(join(ws, 'workers.yml'), 'utf8'))).toEqual([job.worker])
  expect(JSON.parse(await readFile(join(ws, 'packs.yml'), 'utf8'))).toEqual([{ id: 'src-1', path: '.state/pack-sources/src-1' }])
  expect(h.git[0]).toEqual(['clone', '--quiet', '--no-checkout', 'https://github.com/acme/packs.git', join(ws, '.state/pack-sources/src-1')])
  expect(h.git.at(-1)).toEqual(['-C', join(ws, '.state/pack-sources/src-1'), 'checkout', '--quiet', '--detach', 'abc1234'])

  expect(h.spawned).toEqual([
    ['standards', 'check', 'acme', '--asset', 'www', '--item', 'seo/title', '--json', '--workspace', ws],
    ['standards', 'fix', 'acme', 'www', 'seo/title', '--worker', 'careful', '--interactive', '--json', '--workspace', ws],
  ])
  const sent = h.reports.flat()
  expect(sent.map(l => l.kind)).toEqual(['check', 'run', 'claude', 'run'])
  expect(sent[0]!.line).toBe('seo/title on www: fail, no <title>')
  expect(JSON.parse(sent[2]!.line)).toEqual(ask)
  // Allowed with the input Claude Code asked about, and said back so the app stops sending it.
  expect(fix.written.map(l => JSON.parse(l))).toEqual([
    { type: 'control_response', response: { subtype: 'success', request_id: 'req_1', response: { behavior: 'allow', updatedInput: { command: 'bun test' } } } },
  ])
  expect(h.sent.some(report => report.acked.includes('req_1'))).toBe(true)
  // Each report starts where the app's lines end.
  const froms = h.sent.map(report => report.from)
  expect(froms).toEqual([...froms].sort((a, b) => a - b))
  // The engine's own finished line said how it ended: no extra word from the runner.
  expect(h.finished).toEqual([])
})

test('stopped in the app: the run is killed and the runner says it stopped', async () => {
  const fix = fakeProc([JSON.stringify({ type: 'run', event: 'started', run: { id: 'r', state: 'running' } })], null)
  const check = fakeProc([])
  const { h, ctx } = await harness([check, fix], [onceFixing({ stop: true, answers: [] })])
  await runJob({ ...job, sources: [] }, ctx)
  expect(fix.killed).toBe(true)
  expect(h.finished).toEqual([{ state: 'stopped', error: 'standards fix exited with null' }])
})

test('the app ended the run (409): the process is killed', async () => {
  const check = fakeProc([])
  const fix = fakeProc([JSON.stringify({ type: 'run', event: 'started', run: { id: 'r', state: 'running' } })], null)
  const { h, ctx } = await harness([check, fix], [onceFixing(new RunEnded('the run is failed', 409))])
  await runJob({ ...job, sources: [] }, ctx)
  expect(fix.killed).toBe(true)
  // The app knows how it ended: the runner adds nothing.
  expect(h.finished).toEqual([])
})

test('no checkout, or no standards CLI: the run fails saying why', async () => {
  const { h, ctx } = await harness([])
  await runJob({ ...job, repo: 'acme/elsewhere' }, ctx)
  expect(h.finished).toEqual([{ state: 'failed', error: 'this machine has no checkout of acme/elsewhere any more' }])

  const missing = await harness([])
  missing.ctx.spawn = () => {
    throw new Error('Executable not found in $PATH: "standards"')
  }
  await runJob({ ...job, sources: [] }, missing.ctx)
  expect(missing.h.finished).toEqual([{ state: 'failed', error: expect.stringContaining('standards isn’t installed here') }])
})

test('lines of standards fix --json: Claude Code’s and the reviewer’s unwrapped', () => {
  expect(lineOf(JSON.stringify({ type: 'claude', line: '{"type":"assistant"}' }))).toEqual({ kind: 'claude', line: '{"type":"assistant"}' })
  expect(lineOf(JSON.stringify({ type: 'reviewer', attempt: 1, line: 'x' }))).toEqual({ kind: 'reviewer', line: 'x' })
  expect(lineOf('{"type":"review","review":{}}')).toEqual({ kind: 'review', line: '{"type":"review","review":{}}' })
  expect(lineOf('plain text')).toEqual({ kind: 'runner', line: 'plain text' })
  expect(lineOf('  ')).toBeUndefined()
})

test('the app unreachable: the batch is sent again from the same line; a batch it refuses is left out', async () => {
  const check = fakeProc([JSON.stringify({ type: 'result', item: 'seo/title', asset: 'www', state: 'fail', evidence: '' })])
  const fix = fakeProc([JSON.stringify({ type: 'run', event: 'finished', run: { id: 'r', state: 'done' } })])
  // the first report that carries lines fails; the pace waits long enough that the check's and the fix's lines (both
  // ready in memory at once) are one batch
  const { h, ctx } = await harness(
    [check, fix],
    [{ until: () => true, reply: new ApiError('could not reach the app', 0) }, new ApiError('the report is too large', 413)],
  )
  ctx.flushMs = 200
  await runJob({ ...job, sources: [] }, ctx)
  // the pace's quiet reports before any line count for nothing here
  const empty = h.reports.findIndex(lines => lines.length > 0)
  h.sent.splice(0, empty)
  h.reports.splice(0, empty)
  // The first try failed and the same batch went again, from the same line; the app refused that one.
  expect(h.sent[0]!.from).toBe(0)
  expect(h.sent[1]!.from).toBe(0)
  expect(h.reports[1]).toEqual(h.reports[0]!)
  // Left out, the refused lines don't count; the run's own record goes again alone, from the same line.
  expect(h.sent[2]!.from).toBe(0)
  expect(h.reports[2]!.map(l => l.kind)).toEqual(['run'])
})

test('a proposal run: its proposal.md goes with it, never a file out of its folder', async () => {
  const ws = await mkdtemp(join(tmpdir(), 'runner-ws-'))
  dirs.push(ws)
  await mkdir(join(ws, '.state', 'runs', 'r1'), { recursive: true })
  await writeFile(join(ws, '.state', 'runs', 'r1', 'proposal.md'), '# Pick a host\n')
  const line = (run: object) => JSON.stringify({ type: 'run', event: 'finished', run })
  expect(await proposalOf(ws, line({ id: 'r1', outcome: 'proposal', proposal: { file: 'proposal.md' } }))).toBe('# Pick a host\n')
  expect(await proposalOf(ws, line({ id: 'r1', outcome: 'accepted' }))).toBeUndefined()
  expect(await proposalOf(ws, line({ id: '../r1', outcome: 'proposal' }))).toBeUndefined()
  expect(await proposalOf(ws, line({ id: 'r1', outcome: 'proposal', proposal: { file: '../../secret.md' } }))).toBe('# Pick a host\n')
})

test('a preset that bypasses permissions does so only where the machine allows it', () => {
  const worker = { id: 'unchecked', permission_mode: 'bypassPermissions', model: 'sonnet' }
  expect(workerHere(worker, true)).toEqual({ worker })
  const here = workerHere(worker, false)
  expect(here.worker).toEqual({ ...worker, permission_mode: 'acceptEdits' })
  expect(here.note).toContain('just-standards-runner bypass on')
  const careful = { id: 'default', permission_mode: 'acceptEdits' }
  expect(workerHere(careful, false)).toEqual({ worker: careful })
})

test('a killed process group is gone only once everything it started has exited, with only the env it was given', async () => {
  const home = await mkdtemp(join(tmpdir(), 'runner-group-'))
  try {
    const pidFile = join(home, 'child.pid')
    // the child outlives a SIGTERM for a moment, as a browser closing down does
    const proc = bunSpawn(
      ['sh', '-c', `sh -c 'trap "sleep 0.3; exit" TERM; while :; do sleep 0.05; done' & echo $! > ${pidFile}; echo "$HOME|$SECRET"; wait`],
      {
        cwd: home,
        env: { PATH: process.env.PATH ?? '', HOME: home },
        onlyEnv: true,
        group: true,
      },
    )
    const lines: string[] = []
    for await (const line of proc.lines) {
      lines.push(line)
      break
    }
    expect(lines).toEqual([`${home}|`])
    const child = Number((await readFile(pidFile, 'utf8')).trim())
    proc.kill()
    expect(await proc.gone(5000)).toBe(true)
    expect(() => process.kill(child, 0)).toThrow()
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
