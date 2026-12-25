import { existsSync } from 'node:fs'
import { mkdir, rm, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { blockersOf, callShare, type Cell, cellsOf, cleanEnv, JUDGE_SHARE, readResults } from '../checks/index.ts'
import { lines, run, RunError } from '../shell/index.ts'
import { type Business, expandHome, type ProposalRef, resolveKey, type Review, type RunRecord, type Worker, type Workspace } from '../workspace/index.ts'
import { leastReview, runBudget, workerPart } from './limits/budget.ts'
import { contextFile, type Finish, finishFile, type Propose, proposalFile, toolName } from './mcp.ts'
import { review, reviewChange, reviewerModel } from './review.ts'
import { cellsOfRun, placedAt } from './preview.ts'
import { fixPrompt } from './prompt.ts'
import { readRecord, recordWriter, runsDir, writeRecord } from './runs.ts'
import { shown } from './limits/shown.ts'
import { type Delivered, stillFails } from './targets/target.ts'
import { topOf } from './targets/repo.ts'
import { targetOf } from './targets/targetOf.ts'
import { signIn } from './limits/signIn.ts'
import { type HandOver, partInput } from './targets/handOver.ts'
import { env as settings, ownBun, which } from '../env/index.ts'

export type RunEvent =
  | { type: 'run'; event: 'started' | 'changed' | 'finished'; run: RunRecord }
  | { type: 'claude'; line: string }
  | { type: 'reviewer'; attempt: number; line: string }
  | { type: 'review'; review: Review }
  | HandOver

export interface FixOptions {
  worker: string
  interactive?: boolean
  /** With `interactive`, lines for Claude Code's stdin: the app's control responses. */
  input?: AsyncIterable<string>
  signal?: AbortSignal
  /** The change isn't pushed: it goes out as bundles into `folder`, and `input` says what became of it (handOver.ts). Needs `base`, which has to be there. */
  handOver?: { folder: string }
  /** The commit the worktree starts from, in place of origin's default branch as it is fetched. */
  base?: string
  /** What a look at the items right before the run cost (USD): it counts in the worker's `max_cost_usd`, and in the run's record. */
  beforeUsd?: number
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
/** How Claude Code's result says that its own limit ended the session. */
const OVER_BUDGET = 'error_max_budget_usd'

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

/** Whether a line of Claude Code's repeats what it was told (`--replay-user-messages`): it takes that up now. */
function repeats(message: ReturnType<typeof parse>, told: string) {
  if (message?.type !== 'user') return false
  const content = message.message?.content
  return typeof content === 'string' ? content === told : !!content?.some(part => part.text === told)
}

function killGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal)
  } catch {
    // the group already exited
  }
}

function parse(line: string) {
  try {
    return JSON.parse(line) as { type?: string; subtype?: string; session_id?: string; message?: { content?: string | { text?: string }[] } }
  } catch {
    return undefined
  }
}

/** This CLI's `mcp` command, started the way this process was, so the worker can call `finish`. */
const mcpConfig = (ws: Workspace, id: string) => {
  const [command, ...args] = ownBun(CLI, 'mcp', '--run', id, '--workspace', ws.dir)
  return JSON.stringify({ mcpServers: { standards: { type: 'stdio', command, args } } })
}

function args(
  worker: Worker,
  interactive: boolean,
  packDirs: string[],
  mcp: string,
  tools: string[],
  mode: 'fix' | 'propose',
  settings: string,
  maxUsd: number,
) {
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
    // Claude Code stops the session itself there, over all its rounds
    ...['--max-budget-usd', String(maxUsd)],
    // a recipe can point at files in its pack (the repo pack's skill), which live outside the worktree
    ...packDirs.flatMap(dir => ['--add-dir', dir]),
  ]
}

const packDirsOf = (ws: Workspace, items: string[]) => [
  ...new Set(items.map(key => ws.packs.get(key.split('/')[0] as string)?.dir).filter((dir): dir is string => !!dir)),
]

function env(worker: Worker) {
  const profile = resolve(expandHome(worker.profile))
  return { ...cleanEnv(), ...(profile === join(homedir(), '.claude') ? {} : { CLAUDE_CONFIG_DIR: profile }), ...signIn(worker) }
}

/** Two runs of one item started in the same second would share an id. */
async function newRunDir(ws: Workspace, base: string) {
  await mkdir(runsDir(ws), { recursive: true })
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`
    // what a run keeps (its transcript) is for this user alone
    const created = await mkdir(join(runsDir(ws), id), { mode: 0o700 }).then(
      () => true,
      error => (error.code === 'EEXIST' ? false : Promise.reject(error)),
    )
    if (created) return id
  }
}

/** The programs the items need that aren't on PATH. */
const missingTools = (tools: string[]) => tools.filter(tool => !which(tool))

/** `beforeUsd`: what the look before the run cost. `asking`: that look is still to come, and may clear what `items` build on among themselves. */
async function validate(
  ws: Workspace,
  business: Business,
  assetId: string,
  items: string[],
  workerId: string,
  { beforeUsd, asking, handOver }: { beforeUsd?: number; asking?: boolean; handOver?: Parameters<typeof targetOf>[3] } = {},
) {
  const worker = ws.workers.find(w => w.id === workerId)
  if (!worker) throw new RunError(`no worker ${workerId} in workers.yml`)
  const asset = business.assets.find(a => a.id === assetId)
  if (!asset) throw new RunError(`${business.id} has no asset ${assetId}`)
  signIn(worker)
  const target = targetOf(ws, business, asset, handOver)
  // which stacks the asset has is read from the files the run opens (applies)
  const cells = cellsOf(business, ws, { anyStack: true }).filter(cell => cell.asset.id === assetId)
  const stray = items.find(key => !cells.some(cell => cell.item.key === key))
  if (stray) throw new RunError(`${stray} does not apply to ${business.id}/${assetId}`)
  const picked = cells.filter(cell => items.includes(cell.item.key))
  // what blocks it as far as is known without its files: refused before anything is opened
  await unblocked(ws, business, picked, asking ? items : [])

  const tools = [...new Set(picked.flatMap(cell => cell.item.tools))]
  const missing = missingTools(tools)
  if (missing.length) throw new RunError(`${items.join(', ')} needs ${missing.join(', ')}, which isn't installed (brew install ${missing.join(' ')})`)
  const mode = modeOf(picked)
  // a proposal asks no judge
  const lookUsd = mode === 'fix' ? payable(worker, picked) : 0
  const reviewUsd = mode === 'fix' ? leastReview(reviewerModel(worker, picked)) : 0
  const cap = worker.max_cost_usd
  const { share } = worker.review
  // with less than half of its part, a worker is paid for work that its limit cuts off
  if (beforeUsd && workerPart(cap, mode, { lookUsd, beforeUsd, reviewUsd, share }) < workerPart(cap, mode, { share }) / 2)
    throw new RunError(`the check before the fix cost $${beforeUsd.toFixed(2)} of ${worker.id}'s max_cost_usd of $${cap}: too little is left for the fix`)
  return { worker, target, tools, picked, mode, lookUsd, reviewUsd }
}

/**
 * Refuses what a fix of these items would be refused for, by the asset's folder as it is, and starts nothing: for a caller that pays for a
 * look at them first.
 */
export async function askFix(ws: Workspace, business: Business, assetId: string, keys: string[], workerId: string): Promise<void> {
  const items = keys.map(key => resolveKey(ws, key))
  await validate(ws, business, assetId, items, workerId, { asking: true })
  await applies(ws, business, assetId, items, items)
}

/** Throws where something an item builds on doesn't pass yet: a worker sent before it exists would only hand the gap back to a person. `cleared` is not asked for. */
async function unblocked(ws: Workspace, business: Business, cells: Cell[], cleared: string[] = []) {
  const results = await readResults(ws, business.id)
  for (const cell of cells) {
    const blockers = blockersOf(business, ws, cell, results).filter(key => !cleared.includes(key))
    if (blockers.length) throw new RunError(`${cell.item.key} on ${cell.asset.id} is blocked by ${blockers.join(', ')}: fix that first`)
  }
}

/** Throws unless every item applies to the asset as its files in `business` are, and nothing that it builds on is missing. */
async function applies(ws: Workspace, business: Business, assetId: string, items: string[], cleared: string[] = []) {
  const cells = cellsOf(business, ws).filter(cell => cell.asset.id === assetId && items.includes(cell.item.key))
  const stray = items.find(key => !cells.some(cell => cell.item.key === key))
  if (stray) throw new RunError(`${stray} does not apply to ${business.id}/${assetId}`)
  await unblocked(ws, business, cells, cleared)
}

/** The least cap, in whole cents, of which `part` comes to `usd`; no cent for the hair that shares added up leave. */
const capFor = (usd: number, part: number) => Math.ceil(Number(((usd / part) * 100).toFixed(6))) / 100

/**
 * What one look at the items' AI judges has to hold. Refuses a run whose cap can't pay for it, or for the review beside it: the worker would be
 * paid for a change that nobody could check, or accept.
 */
function payable(worker: Worker, cells: Cell[]): number {
  const { STANDARDS_AI_CALL_USD: callUsd } = settings()
  const judged = cells.filter(({ item }) => item.cost === 'model' && item.preview)
  // a check in code names its model itself: the cheapest is the least it takes
  const look = judged.reduce((sum, { item }) => sum + callShare('model' in item.check ? item.check.model : 'haiku', callUsd), 0)
  const reviewer = reviewerModel(worker, cells)
  const forJudges = capFor(look, JUDGE_SHARE)
  const forReview = capFor(leastReview(reviewer) + look, worker.review.share)
  const needed = Math.max(forJudges, forReview)
  if (worker.max_cost_usd < needed) {
    const why = [
      judged.length && `judged by AI (${judged.map(({ item }) => item.key).join(', ')})`,
      `reviewed by ${reviewer}${forReview > forJudges ? ', where a cheaper reviewer takes less' : ''}`,
    ]
    throw new RunError(
      `${cells.map(({ item }) => item.key).join(', ')}: ${why.filter(Boolean).join(' and ')}, which takes a max_cost_usd of at least $${needed}; ${worker.id}'s is $${worker.max_cost_usd}`,
    )
  }
  return look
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
  const { beforeUsd } = options
  if (options.handOver && !(options.input && options.base))
    throw new RunError('a change can be handed over only from a given commit, and to somebody who answers')
  const parted = options.handOver && partInput(options.input!, options.interactive)
  const handOver = options.handOver && parted && { folder: options.handOver.folder, emit: options.emit, answers: parted.answers }
  const {
    worker,
    target,
    tools: needed,
    picked,
    mode,
    lookUsd,
    reviewUsd,
  } = await validate(ws, business, assetId, items, options.worker, { beforeUsd, handOver })
  // The asset in the name: several sites can share one repo, and each gets its own worktree and branch.
  const name = `${assetId}-${items[0]!.split('/')[1]!}`
  const { checkout, branch, worktree, base_sha, app_dir } = await target.open(name, {
    base: options.base,
    signal: options.signal,
    accept: folder => applies(ws, placedAt(business, assetId, folder), assetId, items),
  })
  const here = placedAt(business, assetId, join(worktree, app_dir ?? ''))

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
    ...(app_dir ? { app_dir } : {}),
    mode,
    base_sha,
    started_at: started.toISOString(),
    state: 'running',
    stage: 'working',
  }
  const budget = runBudget(record, worker.max_cost_usd, mode, {
    lookUsd,
    beforeUsd,
    reviewUsd,
    share: worker.review.share,
    // a check says of any error only that it couldn't measure: the run says why (`written`)
    keep: () => save().catch(error => Promise.reject((unwritten ??= error))),
    signal: options.signal,
  })
  const write = recordWriter(ws, record)
  let ended = false
  /** Keeps the record as it is now, and tells whoever follows the run. */
  const save = async (stage?: RunRecord['stage']) => {
    if (stage) record.stage = stage
    await write()
    if (!ended) options.emit({ type: 'run', event: 'changed', run: record })
  }
  /** Why the record couldn't be kept before a judge was asked. */
  let unwritten: unknown

  /** `why` is the engine's own words; what anything else `said` comes after it, as others may read it (`shown`). */
  const finish = async (state: RunRecord['state'], why?: string, said?: { text: string; max: number }) => {
    await budget.judgesDone(options.signal)
    const finished = new Date()
    const error = [why, said && (await shown(ws, said.text, said.max))].filter(Boolean).join(' ') || undefined
    Object.assign(record, { finished_at: finished.toISOString(), ms: finished.getTime() - started.getTime(), state, error, stage: undefined })
    options.signal?.removeEventListener('abort', stop)
    await write()
    ended = true
    options.emit({ type: 'run', event: 'finished', run: record })
    return record
  }

  // The caller gets the error itself, so one of this step's own is only printed.
  begun.breakOff = async thrown => {
    if (ended) return
    if (!record.session_id) budget.neverBegan()
    try {
      await (options.signal?.aborted ? finish('stopped', stoppedBy(options.signal)) : finish('failed', undefined, { text: wordsOf(thrown), max: MAX_SAID }))
    } catch (failure) {
      console.error(`${id}: couldn't record how the run ended: ${wordsOf(failure)}`)
    }
  }
  await write()
  options.emit({ type: 'run', event: 'started', run: record })

  const { setup: installed, session } = await target.prepare(worktree, options.signal)
  const setup = installed?.error ? { ...installed, error: await shown(ws, installed.error) } : installed
  record.setup = setup
  if (options.signal?.aborted) return finish('stopped', stoppedBy(options.signal))
  // in the record before a cent of it is spent
  budget.turnBegins()
  await save()
  const prompt = await fixPrompt(ws, here, assetId, items, branch, { setup, tools: needed, mode, packFiles: 'local', app_dir, delivery: target.delivery })
  // What the target gives the worker, and the programs the items need.
  const tools = [...session.allow, ...needed.map(tool => `Bash(${tool} *)`)]

  let stopped: string | undefined
  let open = true
  let proc: Bun.Subprocess<'pipe', 'pipe', 'pipe'>
  try {
    proc = Bun.spawn(args(worker, !!options.interactive, packDirsOf(ws, items), mcpConfig(ws, id), tools, mode, hookSettings(ws, id), budget.workerUsd), {
      cwd: worktree,
      env: env(worker),
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      detached: true,
    })
  } catch (error) {
    budget.neverBegan()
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
  const toClaude = parted?.others ?? options.input
  if (options.interactive && toClaude) {
    void (async () => {
      for await (const line of toClaude) if (line.trim()) send(line)
    })()
  }

  const transcript = join(runsDir(ws), id, 'events.ndjson')
  await writeFile(transcript, '', { mode: 0o600 })
  const events = Bun.file(transcript).writer()
  /** The result that the run waits for: of what Claude Code was `told`, or of its first turn. */
  let awaited: { told?: string; resolve: (result: Result | undefined) => void } | undefined
  let over = false
  /**
   * Reads Claude Code's output as it comes, also while the change is checked and reviewed: records it, passes it on, and counts each turn when
   * it begins and when it ends. A turn that nobody waits for is one it took by itself (a task of its own that ended). Its result is no
   * answer, and only its cost counts. After a send-back that holds until Claude Code repeats the message.
   */
  async function read() {
    try {
      for await (const line of lines(proc.stdout)) {
        // it broke off for another reason: the record is closed
        if (ended) return
        events.write(`${line}\n`)
        events.flush()
        options.emit({ type: 'claude', line })
        const message = parse(line)
        if (awaited?.told !== undefined && repeats(message, awaited.told)) {
          awaited.told = undefined
          clearTimeout(unheard)
        }
        if (message?.type === 'system' && message.subtype === 'init') {
          record.session_id = message.session_id
          budget.turnBegins()
          // one that was asked for is in the record already
          if (!awaited) await save()
        }
        if (message?.type !== 'result') continue
        const result = message as Result
        record.session_id = result.session_id ?? record.session_id
        if (awaited && awaited.told === undefined) {
          budget.worked(result.total_cost_usd)
          awaited.resolve(result)
          awaited = undefined
          continue
        }
        budget.worked(result.total_cost_usd, true)
        // the turn it was sent back for is still to come
        if (awaited) budget.turnBegins()
        else await save()
      }
    } finally {
      over = true
      awaited?.resolve(undefined)
    }
  }
  /** The result of what Claude Code was last told; undefined when its output ends first. */
  function nextResult(told?: string): Promise<Result | undefined> {
    return new Promise(resolve => {
      if (over) resolve(undefined)
      else awaited = { told, resolve }
    })
  }
  const readFinish = async () => {
    const finished = (await Bun.file(finishFile(ws.dir, id))
      .json()
      .catch(() => undefined)) as Finish | undefined
    if (finished) Object.assign(record, { summary: finished.summary, missing: finished.missing })
    return finished
  }

  /** Runs out where Claude Code never takes up a message; the run would wait for its result for good. */
  let unheard: ReturnType<typeof setTimeout> | undefined
  let neverHeard = false
  /** Sends the worker back, and waits for its result. */
  const sendBack = (text: string) => {
    unheard = setTimeout(() => {
      neverHeard = true
      killGroup(proc.pid, 'SIGTERM')
      setTimeout(() => killGroup(proc.pid, 'SIGKILL'), KILL_AFTER_MS).unref()
    }, settings().STANDARDS_SENT_BACK_MS)
    send(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null }))
    return nextResult(text)
  }
  const readProposal = async () =>
    (await Bun.file(proposalFile(ws.dir, id))
      .json()
      .catch(() => undefined)) as Propose | undefined
  const evidenceOf = () => Object.fromEntries((record.preview?.results ?? []).map(r => [r.item, `${r.state}: ${r.evidence}`]))
  const atMaximum = (why: string) => Object.assign(record, { max_cost_reached: true, error: why })
  const OVER = `over the run's cost cap of $${worker.max_cost_usd}`
  /** Whether the worker may be sent back; the record says why not. */
  const mayGoOn = () => {
    if (result?.subtype === OVER_BUDGET) {
      atMaximum(OVER)
      return false
    }
    const another = budget.another()
    if (another === 'too_big') atMaximum(`another round doesn't fit in what is left of the run's cost cap of $${worker.max_cost_usd}`)
    if (another === 'unsaid') record.error = "the worker didn't say what it cost, so it wasn't sent back"
    return another === 'fits'
  }

  const first = nextResult()
  const reading = read()
  // told where it is waited for, below
  reading.catch(() => {})
  let result = await first
  let failing: string[] = []
  let attempt = 0
  // Each round ends with a result. The worker is sent back while its items still fail where its target can check them; once they
  // pass, an independent reviewer reads the diff, and a first reject sends the worker back once more.
  for (let round = 0; result && !stopped;) {
    const finished = await readFinish()
    // A proposal instead of code: asked for (fix: propose), or the worker found another layer owns the fix.
    const proposal = await readProposal()
    const told = { finish: finished, said: result.result ?? '', proposed: !!proposal, judges: budget.judges, outside: budget.outside, signal: options.signal }
    // its limit ended it after it had said that it was finished, or had proposed: it had done what it had to
    const complete = result.subtype === OVER_BUDGET && (!!proposal || (mode === 'fix' && target.finished(finished)))
    if (result.subtype === OVER_BUDGET && !complete) {
      atMaximum(OVER)
      // what it opened so far is kept with the run
      if (mode === 'fix') await target.deliver(record, { ...told, check: false })
    }
    if ((result.is_error || result.subtype !== 'success') && !complete) break
    await save('checking')
    const delivered: Delivered = mode === 'fix' ? await target.deliver(record, { ...told, check: true }) : { state: 'nothing' }
    await budget.judgesDone(options.signal)
    if (unwritten) throw unwritten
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
    await save()
    if (stopped) break
    // no work of the worker's makes the others pass: their judge wasn't asked, or its call was cut off
    const mendable = record.preview?.results.filter(result => stillFails(result) && result.reason !== 'budget') ?? []
    if (failing.length > mendable.length && !mendable.length) {
      if (budget.judgeRefused()) atMaximum(`too little is left of the run's cost cap of $${worker.max_cost_usd} for its AI-judged checks`)
      else record.error = 'an AI-judged check needed more than one of its calls may cost (STANDARDS_AI_CALL_USD)'
      break
    }
    // Sent back while it fails, until the rounds are used up. Naming something `missing` doesn't stop it: workers put
    // work there they could do (a nonce CSP, a soft 404), so they are sent back and asked again.
    if (failing.length > 0) {
      if (round >= MAX_ROUNDS) break
      if (!mayGoOn()) break
      round++
      record.rounds = (record.rounds ?? 0) + 1
      await unlink(finishFile(ws.dir, id)).catch(() => {})
      budget.turnBegins()
      await save('working')
      result = await sendBack(target.sendBack({ preview: { ...record.preview!, results: mendable }, missing: record.missing }))
      continue
    }
    // Nothing was checked, or not everything could be yet: not every check passed, so no review yet.
    if (delivered.state === 'waiting') break
    // A worker that answered a reject without a new commit is rejected again: a person decides.
    const head = await target.delivered(record)
    if (attempt > 0 && record.reviews?.at(-1)?.sha === head) {
      record.proposal = await proposalFromRejects(ws, record, target.kept(record))
      record.outcome = 'proposal'
      break
    }
    // The check passes: is it a real solution?
    const max_usd = budget.reviewLeft()
    // what the last one cost says best what one takes
    const least = Math.min(leastReview(reviewerModel(worker, picked)), record.reviews?.at(-1)?.cost_usd ?? Infinity)
    if (!max_usd || max_usd < least) {
      atMaximum(`too little is left of the run's cost cap of $${worker.max_cost_usd} for its review`)
      break
    }
    attempt++
    budget.reviewBegins(max_usd)
    await save('reviewing')
    const verdict = await target.review(record, {
      worker,
      cells: picked,
      checkout,
      worktree,
      attempt,
      max_usd,
      evidence: evidenceOf(),
      signal: options.signal,
      onLine: line => {
        events.write(`${JSON.stringify({ type: 'reviewer', attempt, line })}\n`)
        options.emit({ type: 'reviewer', attempt, line })
      },
    })
    record.reviews = [...(record.reviews ?? []), verdict]
    budget.reviewed(verdict)
    await save()
    options.emit({ type: 'review', review: verdict })
    if (verdict.verdict === 'accept') {
      record.outcome = 'accepted'
      break
    }
    if (verdict.verdict === 'error') {
      // one that its limit ended gives no verdict
      if ((verdict.cost_usd ?? 0) >= max_usd) record.max_cost_reached = true
      record.outcome = 'unreviewed'
      break
    }
    if (attempt >= MAX_REVIEWS) {
      record.proposal = await proposalFromRejects(ws, record, target.kept(record))
      record.outcome = 'proposal'
      break
    }
    if (!mayGoOn()) break
    await unlink(finishFile(ws.dir, id)).catch(() => {})
    budget.turnBegins()
    await save('working')
    result = await sendBack(target.sendBack({ review: verdict }))
  }
  clearTimeout(unheard)
  open = false
  try {
    proc.stdin.end()
  } catch {
    // already closed
  }
  await reading
  await events.end()
  const code = await proc.exited

  // A rejected change reads as rejected however the run ends.
  const rejected = record.outcome !== 'proposal' && record.reviews?.at(-1)?.verdict === 'reject'
  if (rejected) record.outcome = 'rejected'
  await target.setAside(record)
  if (!record.session_id) budget.neverBegan()
  // The last moment a stop counts: from here on the run has its result, and closing it changes nothing of that.
  if (stopped) return finish('stopped', `stopped by ${stopped}`)
  if (neverHeard) return finish('failed', 'Claude Code never took up the message that sent its worker back')
  if (!result) return finish('failed', `claude exited ${code} without a result`, { text: await stderr, max: -MAX_SAID })
  if (record.max_cost_reached && result.subtype === OVER_BUDGET && mode === 'fix') {
    // unfinished work reads as a draft
    await target.settle(record, failing.length ? failing : items)
    if (record.preview?.results.length) Object.assign(record, { verified: false, unverified: failing.length ? failing : items })
  }
  // one that its limit ended has its reason, unless it was finished by then
  const broken = result.subtype === OVER_BUDGET ? record.max_cost_reached && !record.outcome : result.is_error || result.subtype !== 'success'
  if (record.outcome !== 'proposal' && broken)
    return record.error ? finish('failed', record.error) : finish('failed', undefined, { text: result.result || result.subtype, max: MAX_SAID })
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
 * still hold the change. The verdict is added to the record, and a verdict sets its outcome. A person starts it, apart from the run's
 * cost cap: it may cost what a run keeps for its reviews.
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
  const cells = cellsOfRun(ws, record)
  record.base_sha ??= (await run(['git', 'merge-base', 'HEAD', 'origin/HEAD'], record.worktree)).stdout.trim() || undefined
  const attempt = (record.reviews?.length ?? 0) + 1
  const evidence = Object.fromEntries((record.preview?.results ?? []).map(r => [resolveKey(ws, r.item), `${r.state}: ${r.evidence}`]))
  const verdict = await review(ws, record, {
    worker,
    cells,
    checkout: expandHome(asset.path),
    worktree: record.worktree,
    attempt,
    max_usd: worker.max_cost_usd * worker.review.share,
    evidence,
    onLine: line => options.emit?.({ type: 'reviewer', attempt, line }),
  })
  record.reviews = [...(record.reviews ?? []), verdict]
  record.review_cost_usd = (record.review_cost_usd ?? 0) + (verdict.cost_usd ?? 0)
  if (verdict.uncounted_usd) record.uncounted_usd = (record.uncounted_usd ?? 0) + verdict.uncounted_usd
  if (verdict.verdict === 'accept') record.outcome = 'accepted'
  if (verdict.verdict === 'reject') record.outcome = 'rejected'
  await writeRecord(ws, record)
  return record
}

/** The review of the commits from `base` to `head` in the asset's checkout, which has both, without a run that made them. */
export async function reviewCommit(
  ws: Workspace,
  business: Business,
  assetId: string,
  keys: string[],
  options: {
    worker: string
    base: string
    head: string
    max_usd: number
    evidence?: Record<string, string>
    signal?: AbortSignal
    emit?: (event: RunEvent) => void
  },
): Promise<Review> {
  const { base, head, max_usd, evidence = {}, signal } = options
  const asset = business.assets.find(a => a.id === assetId)
  if (!asset?.path) throw new RunError(`${business.id}/${assetId} is no asset with a checkout`)
  const worker = ws.workers.find(w => w.id === options.worker)
  if (!worker) throw new RunError(`no worker ${options.worker} in workers.yml`)
  const items = keys.map(key => resolveKey(ws, key))
  const cells = cellsOf(business, ws, { anyStack: true }).filter(cell => cell.asset.id === assetId && items.includes(cell.item.key))
  const stray = items.find(key => !cells.some(cell => cell.item.key === key))
  if (stray) throw new RunError(`${stray} does not apply to ${business.id}/${assetId}`)
  const elsewhere = Object.keys(evidence).find(key => !items.includes(resolveKey(ws, key)))
  if (elsewhere) throw new RunError(`evidence for ${elsewhere}, which isn't reviewed`)
  // the whole repo, also where the asset is an app in a folder of it
  const checkout = await topOf(expandHome(asset.path))
  const said = Object.fromEntries(
    await Promise.all(Object.entries(evidence).map(async ([key, text]) => [resolveKey(ws, key), await shown(ws, text.replace(/\s+/g, ' '), 1000)])),
  )
  // its verdict comes through a file in a folder like a run's, which is over with it: no run has it
  const id = await newRunDir(ws, `review-${head.slice(0, 12)}`)
  try {
    return await reviewChange(
      ws,
      { id, base, head },
      {
        worker,
        cells,
        checkout,
        worktree: checkout,
        attempt: 1,
        max_usd,
        evidence: said,
        signal,
        onLine: line => options.emit?.({ type: 'reviewer', attempt: 1, line }),
      },
    )
  } finally {
    await rm(join(runsDir(ws), id), { recursive: true, force: true })
  }
}
