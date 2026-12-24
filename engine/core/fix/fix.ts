import { existsSync } from 'node:fs'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { blockersOf, type Cell, cellsOf, cleanEnv, readResults } from '../checks/index.ts'
import { lines, run, RunError } from '../shell/index.ts'
import { type Business, expandHome, type ProposalRef, resolveKey, type Review, type RunRecord, type Worker, type Workspace } from '../workspace/index.ts'
import { contextFile, type Finish, finishFile, type Propose, proposalFile, toolName } from './mcp.ts'
import { review } from './review.ts'
import { fixPrompt } from './prompt.ts'
import { readRecord, runsDir, writeRecord } from './runs.ts'
import { shown } from './shown.ts'
import { type Delivered, stillFails } from './target.ts'
import { targetOf } from './targetOf.ts'
import { env as settings, ownBun, which } from '../env/index.ts'

export type RunEvent =
  | { type: 'run'; event: 'started' | 'finished'; run: RunRecord }
  | { type: 'claude'; line: string }
  | { type: 'reviewer'; attempt: number; line: string }
  | { type: 'review'; review: Review }

export interface FixOptions {
  worker: string
  interactive?: boolean
  /** With `interactive`, lines for Claude Code's stdin: the app's control responses. */
  input?: AsyncIterable<string>
  signal?: AbortSignal
  /** The commit the worktree starts from, in place of origin's default branch as it is fetched. */
  base?: string
  emit: (event: RunEvent) => void
}

interface Result {
  subtype: string
  is_error: boolean
  result?: string
  total_cost_usd?: number
  session_id?: string
}

const KILL_AFTER_MS = 5000
/** How much a record's error quotes of what something else said. */
const MAX_SAID = 300

const CLI = join(import.meta.dir, '../../cli/standards.ts')
/** What every run needs besides the worker's own rules and its target's. */
const RUN_TOOLS = [toolName('finish'), toolName('context'), toolName('propose')]
/** Refused in a proposal run: it changes nothing, commits nothing and opens no PR. */
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash(git commit *)', 'Bash(git push *)', 'Bash(git apply *)', 'Bash(gh pr create *)']

/**
 * Claude Code settings for a fix run: a PreToolUse hook that refuses edits, commits, pushes and PRs until the run's
 * context note exists (exit code 2 shows the worker why).
 */
const hookSettings = (ws: Workspace, id: string) =>
  JSON.stringify({
    hooks: {
      PreToolUse: [
        {
          matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash',
          hooks: [
            {
              type: 'command',
              command: ownBun(CLI, 'hook', 'context', '--run', id, '--workspace', ws.dir)
                .map(arg => `'${arg.replaceAll("'", "'\\''")}'`)
                .join(' '),
            },
          ],
        },
      ],
    },
  })

const claudeBin = () => settings().STANDARDS_CLAUDE_BIN
/** What was thrown, in words. */
const wordsOf = (thrown: unknown) => (thrown instanceof Error ? thrown.message || thrown.name : String(thrown))
const stoppedBy = (signal: AbortSignal) => `stopped by ${String(signal.reason ?? 'abort')}`
const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

function killGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal)
  } catch {
    // the group already exited
  }
}

function parse(line: string) {
  try {
    return JSON.parse(line) as { type?: string; subtype?: string; session_id?: string }
  } catch {
    return undefined
  }
}

/** This CLI's `mcp` command, started the way this process was, so the worker can call `finish`. */
const mcpConfig = (ws: Workspace, id: string) => {
  const [command, ...args] = ownBun(CLI, 'mcp', '--run', id, '--workspace', ws.dir)
  return JSON.stringify({ mcpServers: { standards: { type: 'stdio', command, args } } })
}

function args(worker: Worker, interactive: boolean, packDirs: string[], mcp: string, tools: string[], mode: 'fix' | 'propose', settings: string) {
  return [
    claudeBin(),
    ...['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', worker.model],
    // echoes the prompt back, so the recorded transcript starts with what the worker was asked
    '--replay-user-messages',
    ...(worker.effort ? ['--effort', worker.effort] : []),
    ...['--autocompact', String(worker.context_window)],
    ...['--permission-mode', worker.permission_mode],
    ...(interactive ? ['--permission-prompt-tool', 'stdio'] : []),
    ...['--mcp-config', mcp],
    ...['--allowedTools', ...new Set([...worker.allow, ...RUN_TOOLS, ...tools])],
    ...(mode === 'propose' ? ['--disallowedTools', ...EDIT_TOOLS] : ['--settings', settings]),
    // Claude Code stops the session itself at the run's cost cap; reviews are counted against it between turns
    ...['--max-budget-usd', String(worker.max_cost_usd)],
    // a recipe can point at files in its pack (the repo pack's skill), which live outside the worktree
    ...packDirs.flatMap(dir => ['--add-dir', dir]),
  ]
}

const packDirsOf = (ws: Workspace, items: string[]) => [
  ...new Set(items.map(key => ws.packs.get(key.split('/')[0] as string)?.dir).filter((dir): dir is string => !!dir)),
]

function env(worker: Worker) {
  const profile = resolve(expandHome(worker.profile))
  return profile === join(homedir(), '.claude') ? cleanEnv() : { ...cleanEnv(), CLAUDE_CONFIG_DIR: profile }
}

/** Two runs of one item started in the same second would share an id. */
async function newRunDir(ws: Workspace, base: string) {
  await mkdir(runsDir(ws), { recursive: true })
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`
    // what a run keeps (transcripts, a site's texts) is for this user alone
    const created = await mkdir(join(runsDir(ws), id), { mode: 0o700 }).then(
      () => true,
      error => (error.code === 'EEXIST' ? false : Promise.reject(error)),
    )
    if (created) return id
  }
}

/** The programs the items need that aren't on PATH. */
const missingTools = (tools: string[]) => tools.filter(tool => !which(tool))

async function validate(ws: Workspace, business: Business, assetId: string, items: string[], workerId: string) {
  const worker = ws.workers.find(w => w.id === workerId)
  if (!worker) throw new RunError(`no worker ${workerId} in workers.yml`)
  const asset = business.assets.find(a => a.id === assetId)
  if (!asset) throw new RunError(`${business.id} has no asset ${assetId}`)
  const target = targetOf(ws, business, asset)
  const cells = cellsOf(business, ws).filter(cell => cell.asset.id === assetId)
  const stray = items.find(key => !cells.some(cell => cell.item.key === key))
  if (stray) throw new RunError(`${stray} does not apply to ${business.id}/${assetId}`)
  const picked = cells.filter(cell => items.includes(cell.item.key))

  // A worker sent before what an item builds on exists would only hand the gap back to a person.
  const results = await readResults(ws, business.id)
  for (const cell of picked) {
    const blockers = blockersOf(business, ws, cell, results)
    if (blockers.length) throw new RunError(`${cell.item.key} on ${assetId} is blocked by ${blockers.join(', ')}: fix that first`)
  }
  const tools = [...new Set(picked.flatMap(cell => cell.item.tools))]
  const missing = missingTools(tools)
  if (missing.length) throw new RunError(`${items.join(', ')} needs ${missing.join(', ')}, which isn't installed (brew install ${missing.join(' ')})`)
  return { worker, target, tools, picked, mode: modeOf(picked) }
}

/**
 * A run proposes, writing no code, when its items need a person's decision (`fix: propose`) or their fix belongs to
 * infrastructure or a person; it fixes otherwise. The two don't mix in one run.
 */
function modeOf(cells: Cell[]): 'fix' | 'propose' {
  const proposes = (cell: Cell) => cell.item.fix === 'propose' || cell.item.layer === 'infra' || cell.item.layer === 'person'
  const some = cells.filter(proposes)
  if (some.length === 0) return 'fix'
  if (some.length === cells.length) return 'propose'
  throw new RunError(
    `${some.map(cell => cell.item.key).join(', ')} only take a proposal (fix: propose, or owned by infra or a person); run them apart from ${cells
      .filter(cell => !proposes(cell))
      .map(cell => cell.item.key)
      .join(', ')}`,
  )
}

/** Runs a worker on failing items of one asset, in files of its own, until its target has a change. Resolves with the final record. */
export async function fix(ws: Workspace, business: Business, assetId: string, keys: string[], options: FixOptions): Promise<RunRecord> {
  const begun: Begun = {}
  try {
    return await runFix(ws, business, assetId, keys, options, begun)
  } catch (error) {
    await begun.breakOff?.(error)
    throw error
  }
}

/** Set once a run has a record: ends it as failed, with the reason, or as stopped when a person had stopped it. Never throws. */
interface Begun {
  breakOff?: (thrown: unknown) => Promise<void>
}

async function runFix(ws: Workspace, business: Business, assetId: string, keys: string[], options: FixOptions, begun: Begun) {
  const items = keys.map(key => resolveKey(ws, key))
  const { worker, target, tools: needed, picked, mode } = await validate(ws, business, assetId, items, options.worker)
  // The asset in the name: several sites can share one repo, and each gets its own worktree and branch.
  const name = `${assetId}-${items[0]!.split('/')[1]!}`
  const { checkout, branch, worktree, base_sha } = await target.open(name, { base: options.base, signal: options.signal })

  const started = new Date()
  const id = await newRunDir(ws, `${stamp(started)}-${business.id}-${name}`)
  const record: RunRecord = {
    id,
    business: business.id,
    asset: assetId,
    items,
    worker: worker.id,
    model: worker.model,
    branch,
    worktree,
    mode,
    base_sha,
    started_at: started.toISOString(),
    state: 'running',
  }

  let ended = false
  /** `why` is the engine's own words; what anything else `said` comes after it, as others may read it (`shown`). */
  const finish = async (state: RunRecord['state'], why?: string, said?: { text: string; max: number }) => {
    const finished = new Date()
    const error = [why, said && (await shown(ws, said.text, said.max))].filter(Boolean).join(' ') || undefined
    Object.assign(record, { finished_at: finished.toISOString(), ms: finished.getTime() - started.getTime(), state, error })
    options.signal?.removeEventListener('abort', stop)
    await writeRecord(ws, record)
    ended = true
    options.emit({ type: 'run', event: 'finished', run: record })
    return record
  }

  // The caller gets the error itself, so one of this step's own is only printed.
  begun.breakOff = async thrown => {
    if (ended) return
    try {
      await (options.signal?.aborted ? finish('stopped', stoppedBy(options.signal)) : finish('failed', undefined, { text: wordsOf(thrown), max: MAX_SAID }))
    } catch (failure) {
      console.error(`${id}: couldn't record how the run ended: ${wordsOf(failure)}`)
    }
  }
  await writeRecord(ws, record)
  options.emit({ type: 'run', event: 'started', run: record })

  const { setup: installed, session } = await target.prepare(worktree, options.signal)
  const setup = installed?.error ? { ...installed, error: await shown(ws, installed.error) } : installed
  record.setup = setup
  if (options.signal?.aborted) return finish('stopped', stoppedBy(options.signal))
  await writeRecord(ws, record)
  const prompt = await fixPrompt(ws, business, assetId, items, branch, { setup, tools: needed, mode, packFiles: 'local' })
  // What the target gives the worker, and the programs the items need.
  const tools = [...session.allow, ...needed.map(tool => `Bash(${tool} *)`)]

  let stopped: string | undefined
  let open = true
  let proc: Bun.Subprocess<'pipe', 'pipe', 'pipe'>
  try {
    proc = Bun.spawn(args(worker, !!options.interactive, packDirsOf(ws, items), mcpConfig(ws, id), tools, mode, hookSettings(ws, id)), {
      cwd: worktree,
      env: env(worker),
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      detached: true,
    })
  } catch (error) {
    return finish('failed', `couldn't start ${claudeBin()}:`, { text: wordsOf(error), max: MAX_SAID })
  }
  using _worker = { [Symbol.dispose]: () => void (proc.exitCode === null && proc.signalCode === null && killGroup(proc.pid, 'SIGKILL')) }
  const stderr = new Response(proc.stderr).text()
  void proc.exited.then(() => {
    open = false
    // Whatever Claude Code left behind would otherwise hold its stdout open.
    killGroup(proc.pid, 'SIGTERM')
  })

  function stop() {
    stopped = String(options.signal!.reason ?? 'abort')
    killGroup(proc.pid, 'SIGTERM')
    setTimeout(() => killGroup(proc.pid, 'SIGKILL'), KILL_AFTER_MS).unref()
  }
  if (options.signal?.aborted) stop()
  options.signal?.addEventListener('abort', stop, { once: true })

  const send = (line: string) => {
    if (!open) return
    try {
      proc.stdin.write(`${line}\n`)
      proc.stdin.flush()
    } catch {
      // Claude Code closed its stdin: the run is ending, and the record says how
    }
  }
  send(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] }, parent_tool_use_id: null }))
  if (options.interactive && options.input) {
    void (async () => {
      for await (const line of options.input!) if (line.trim()) send(line)
    })()
  }

  const transcript = join(runsDir(ws), id, 'events.ndjson')
  await writeFile(transcript, '', { mode: 0o600 })
  const events = Bun.file(transcript).writer()
  const output = lines(proc.stdout)[Symbol.asyncIterator]()
  /** Claude Code's output up to its next result, recorded and passed on; undefined when it ends first. */
  async function nextResult(): Promise<Result | undefined> {
    for (let next = await output.next(); !next.done; next = await output.next()) {
      const line = next.value
      events.write(`${line}\n`)
      events.flush()
      options.emit({ type: 'claude', line })
      const message = parse(line)
      if (message?.type === 'system' && message.subtype === 'init') record.session_id = message.session_id
      if (message?.type === 'result') return message as Result
    }
    return undefined
  }
  const readFinish = async () => {
    const finished = (await Bun.file(finishFile(ws.dir, id))
      .json()
      .catch(() => undefined)) as Finish | undefined
    if (finished) Object.assign(record, { summary: finished.summary, missing: finished.missing })
    return finished
  }

  const say = (text: string) => send(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null }))
  const readProposal = async () =>
    (await Bun.file(proposalFile(ws.dir, id))
      .json()
      .catch(() => undefined)) as Propose | undefined
  const evidenceOf = () => Object.fromEntries((record.preview?.results ?? []).map(r => [r.item, `${r.state}: ${r.evidence}`]))
  const overBudget = () => (record.cost_usd ?? 0) + (record.review_cost_usd ?? 0) > worker.max_cost_usd

  let result = await nextResult()
  let failing: string[] = []
  let attempt = 0
  // Each round ends with a result. The worker is sent back while its items still fail where its target can check them; once they
  // pass, an independent reviewer reads the diff, and a first reject sends the worker back once more.
  for (let round = 0; result && !stopped;) {
    const finished = await readFinish()
    record.cost_usd = result.total_cost_usd ?? record.cost_usd
    record.session_id = result.session_id ?? record.session_id
    if (result.is_error || result.subtype !== 'success') break
    // A proposal instead of code: asked for (fix: propose), or the worker found another layer owns the fix.
    const proposal = await readProposal()
    const delivered: Delivered =
      mode === 'fix'
        ? await target.deliver(record, { finish: finished, said: result.result ?? '', proposed: !!proposal, signal: options.signal })
        : { state: 'nothing' }
    if (proposal) {
      record.proposal = { reason: mode === 'propose' ? 'propose' : 'layer', file: 'proposal.md', summary: proposal.problem.slice(0, 300) }
      record.outcome = 'proposal'
      break
    }
    if (delivered.state === 'nothing') break
    record.context = await Bun.file(contextFile(ws.dir, id))
      .text()
      .catch(() => undefined)
    record.preview = delivered.preview
    // not applicable any more (the tracker is gone) is done, not failing; nor is one a person must review (manual)
    failing = record.preview?.results.filter(stillFails).map(r => r.item) ?? []
    await writeRecord(ws, record)
    if (stopped) break
    if (overBudget()) {
      record.error = `over the worker's cost cap of $${worker.max_cost_usd}`
      break
    }
    // Sent back while it fails, until the rounds are used up. Naming something `missing` doesn't stop it: workers put
    // work there they could do (a nonce CSP, a soft 404), so they are sent back and asked again.
    if (failing.length > 0) {
      if (round >= MAX_ROUNDS) break
      round++
      record.rounds = (record.rounds ?? 0) + 1
      await unlink(finishFile(ws.dir, id)).catch(() => {})
      say(target.sendBack({ preview: record.preview!, missing: record.missing }))
      result = await nextResult()
      continue
    }
    // Nothing was checked, or not everything could be yet: not every check passed, so no review yet.
    if (delivered.state === 'waiting') break
    // A worker that answered a reject without a new commit is rejected again: a person decides.
    const head = (await run(['git', 'rev-parse', 'HEAD'], worktree)).stdout.trim()
    if (attempt > 0 && record.reviews?.at(-1)?.sha === head) {
      record.proposal = await proposalFromRejects(ws, record, target.kept(record))
      record.outcome = 'proposal'
      break
    }
    // The check passes: is it a real solution?
    attempt++
    const verdict = await review(ws, record, {
      worker,
      cells: picked,
      checkout,
      worktree,
      attempt,
      evidence: evidenceOf(),
      signal: options.signal,
      onLine: line => {
        events.write(`${JSON.stringify({ type: 'reviewer', attempt, line })}\n`)
        options.emit({ type: 'reviewer', attempt, line })
      },
    })
    record.reviews = [...(record.reviews ?? []), verdict]
    record.review_cost_usd = (record.review_cost_usd ?? 0) + (verdict.cost_usd ?? 0)
    await writeRecord(ws, record)
    options.emit({ type: 'review', review: verdict })
    if (verdict.verdict === 'accept') {
      record.outcome = 'accepted'
      break
    }
    if (verdict.verdict === 'error') {
      record.outcome = 'unreviewed'
      break
    }
    if (attempt >= MAX_REVIEWS) {
      record.proposal = await proposalFromRejects(ws, record, target.kept(record))
      record.outcome = 'proposal'
      break
    }
    if (overBudget()) {
      record.error = `over the worker's cost cap of $${worker.max_cost_usd}`
      break
    }
    await unlink(finishFile(ws.dir, id)).catch(() => {})
    say(target.sendBack({ review: verdict }))
    result = await nextResult()
  }
  open = false
  try {
    proc.stdin.end()
  } catch {
    // already closed
  }
  while (!(await output.next()).done);
  await events.end()
  const code = await proc.exited

  // A rejected change reads as rejected however the run ends.
  const rejected = record.outcome !== 'proposal' && record.reviews?.at(-1)?.verdict === 'reject'
  if (rejected) record.outcome = 'rejected'
  await target.setAside(record)
  // The last moment a stop counts: from here on the run has its result, and closing it changes nothing of that.
  if (stopped) return finish('stopped', `stopped by ${stopped}`)
  if (!result) return finish('failed', `claude exited ${code} without a result`, { text: await stderr, max: -MAX_SAID })
  if (result.is_error || result.subtype !== 'success') return finish('failed', undefined, { text: result.result || result.subtype, max: MAX_SAID })
  const undelivered = await target.settle(record, failing)
  if (record.outcome === 'proposal') return finish('done')
  if (mode === 'propose') return finish('failed', 'no proposal: the worker never called propose')
  if (undelivered) return finish('failed', record.error ?? undelivered)
  const checked = (record.preview?.results.length ?? 0) > 0
  if (checked) record.verified = failing.length === 0
  if (failing.length) record.unverified = failing
  if (!record.outcome && failing.length === 0) record.outcome = 'unreviewed'
  return finish(record.error ? 'failed' : 'done', record.error)
}

/** How many times a worker is sent back to an item that still fails. */
const MAX_ROUNDS = 2
/** Reviews of one run: a first reject sends the worker back once; a second makes the run a proposal. */
const MAX_REVIEWS = 2

const reasonLine = (reason: Review['reasons'][number]) =>
  `- ${reason.rule}${reason.file ? ` in \`${reason.file}${reason.line ? `:${reason.line}` : ''}\`` : ''}: ${reason.why}`

/** The proposal a second reject leaves: what was tried, what is `kept` of it, and both reviews' reasons, for a person to decide on. */
async function proposalFromRejects(ws: Workspace, record: RunRecord, kept: string): Promise<ProposalRef> {
  const reviews = record.reviews ?? []
  const keys = record.items.map(key => `\`${key}\``).join(', ')
  const body = [
    '## Problem',
    `A worker made ${keys} pass on ${record.asset}, and an independent reviewer rejected the change twice. ${kept}`,
    ...reviews.map(rev => [`## Review ${rev.attempt} (${rev.model})`, ...rev.reasons.map(reasonLine)].join('\n')),
    '## Options',
    "1. Fix it by hand along the reviewers' reasons.\n2. Decide the approach, write it in the business context, and start a new run.\n3. Waive the item for this asset, with a reason.",
  ].join('\n\n')
  await Bun.write(join(runsDir(ws), record.id, 'proposal.md'), `${body}\n`)
  return { reason: 'rejected', file: 'proposal.md', summary: reviews.at(-1)?.reasons[0]?.why.slice(0, 300) ?? 'rejected twice' }
}
/**
 * The independent review of a run's diff, again or for the first time (a run from before reviews): its worktree must
 * still hold the change. The verdict is added to the record, and a verdict sets its outcome.
 */
export async function reviewRun(ws: Workspace, id: string, options: { worker?: string; emit?: (event: RunEvent) => void } = {}) {
  const record = await readRecord(ws, id)
  if (record.state === 'running') throw new RunError(`run ${id} is still running: it reviews its own change`)
  const business = ws.businesses.find(b => b.id === record.business)
  const asset = business?.assets.find(a => a.id === record.asset)
  if (!business || !asset?.path) throw new RunError(`${record.business}/${record.asset} is gone, or has no checkout`)
  if (!existsSync(record.worktree)) throw new RunError(`run ${id}: its worktree ${record.worktree} is gone`)
  const worker = ws.workers.find(w => w.id === (options.worker ?? record.worker))
  if (!worker) throw new RunError(`no worker ${options.worker ?? record.worker} in workers.yml`)
  const items = record.items.map(key => resolveKey(ws, key))
  const cells = cellsOf(business, ws).filter(cell => cell.asset.id === asset.id && items.includes(cell.item.key))
  record.base_sha ??= (await run(['git', 'merge-base', 'HEAD', 'origin/HEAD'], record.worktree)).stdout.trim() || undefined
  const attempt = (record.reviews?.length ?? 0) + 1
  const evidence = Object.fromEntries((record.preview?.results ?? []).map(r => [resolveKey(ws, r.item), `${r.state}: ${r.evidence}`]))
  const verdict = await review(ws, record, {
    worker,
    cells,
    checkout: expandHome(asset.path),
    worktree: record.worktree,
    attempt,
    evidence,
    onLine: line => options.emit?.({ type: 'reviewer', attempt, line }),
  })
  record.reviews = [...(record.reviews ?? []), verdict]
  record.review_cost_usd = (record.review_cost_usd ?? 0) + (verdict.cost_usd ?? 0)
  if (verdict.verdict === 'accept') record.outcome = 'accepted'
  if (verdict.verdict === 'reject') record.outcome = 'rejected'
  await writeRecord(ws, record)
  return record
}
