#!/usr/bin/env bun
// Stands in for `claude -p --input-format stream-json --output-format stream-json` in the runs tests.
// FAKE_CLAUDE=no-pr ends without a PR URL; FAKE_CLAUDE=hang starts a child and waits forever. FAKE_CLAUDE=slow is that, but
// takes a moment to end on SIGTERM; FAKE_CLAUDE=deaf ignores it.
// FAKE_CLAUDE=refused ends with an error that says FAKE_SAID; FAKE_CLAUDE=silent prints it to stderr and ends without a result.
// FAKE_FINISH='<json>' starts the `standards` MCP server from --mcp-config, as Claude Code does, and calls finish with it.
// A later user message is a send-back: FAKE_FIX=<path> writes that file in the worktree, then the turn ends with a result.
// FAKE_CONTEXT=1 calls `context` first; FAKE_PROPOSE=1 calls `propose` instead of opening a PR.
// Started as a reviewer (its MCP server has `--role reviewer`), it calls `review` with the next verdict of FAKE_REVIEWS
// (`reject,accept`; accept when unset), counting reviews in the file FAKE_REVIEW_COUNT.
// Costs: FAKE_COSTS is the session's cost after each of the worker's turns (`0.1,0.2`; `-` reports none), FAKE_REVIEW_COSTS
// each review's. FAKE_OVER_BUDGET=<turn> ends that turn of the worker by its --max-budget-usd, FAKE_REVIEW_OVER_BUDGET=1 a
// review by its own, without a verdict, FAKE_REVIEW_DIES=1 kills a review before any word of it. FAKE_FIX_FIRST=1 does FAKE_FIX in the first turn too. FAKE_HANG_TURN=<turn> never
// ends that turn, FAKE_CRASH_TURN=<turn> dies in it.
// Started as a judge of an AI check (`--json-schema`), it fails the check at the cost its prompt names (`cost=0.5`; `cost=-`
// says none), or at its --max-budget-usd when that is less; with `cost=over` that limit ends it. `log=<file>` in the prompt
// gets a line for each call: a judge gets none of the variables above. FAKE_REVIEW_HANGS=1 never ends a review.
// FAKE_LATE_COST and FAKE_LAST_COST are the session's cost after a turn the worker takes by itself: before it takes up the first
// send-back, and once its stdin is closed. FAKE_LAST_TURN_DIES=1 begins such a turn there and dies in it. FAKE_ATTRIBUTES=1 has its fix call every file binary. FAKE_DEAF_TO=1 never repeats a send-back.
// FAKE_OWN_TURN=1 begins a turn by itself once a review has begun (the file FAKE_REVIEW_COUNT is there); `commit` commits in it.
import { appendFileSync } from 'node:fs'
import { lines } from '../../shell/index.ts'

// the reviewer's claude is asked its version first
if (Bun.argv.includes('--version')) {
  console.log('2.1.299 (Claude Code)')
  process.exit(0)
}

if (Bun.argv.includes('--json-schema')) {
  const asked = await Bun.stdin.text()
  const cost = asked.match(/cost=([\d.]+|-|over)/)?.[1]
  const log = asked.match(/log=(\S+)/)?.[1]
  if (log) appendFileSync(log, `${cost}\n`)
  // as Claude Code does, a judge that was given a limit keeps to it
  const limit = Bun.argv.includes('--max-budget-usd') ? Number(Bun.argv[Bun.argv.indexOf('--max-budget-usd') + 1]) : Infinity
  if (cost === 'over') {
    console.log(JSON.stringify({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: limit }))
    process.exit(0)
  }
  const structured_output = { state: 'fail', evidence: 'the judge says no', quote: '', source: '' }
  console.log(JSON.stringify({ is_error: false, result: '', structured_output, ...(cost === '-' ? {} : { total_cost_usd: Math.min(Number(cost), limit) }) }))
  process.exit(0)
}

const interactive = Bun.argv.includes('--permission-prompt-tool')
const mode = process.env.FAKE_CLAUDE
const session_id = 'fake-session'
const PR = 'https://github.com/acme/widgets/pull/7'

const say = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`)
const argAfter = (flag: string) => Bun.argv[Bun.argv.indexOf(flag) + 1]!

/** The `nth` (from 0) cost of the list in `name`; `usd` without one, undefined for `-`. */
const costOf = (name: string, nth: number, usd: number) => {
  const listed = process.env[name]?.split(',')[nth]
  if (listed === '-') return undefined
  return listed === undefined ? usd : Number(listed)
}
const overBudget = { type: 'result', subtype: 'error_max_budget_usd', is_error: true, session_id }

/** What FAKE_FIX has the worker do in its `turn`: a little different each time, so a commit always has something in it. */
async function fixTurn(turn: number) {
  if (!process.env.FAKE_FIX) return
  await Bun.write(process.env.FAKE_FIX, `.env*\nnode_modules/\ndist/\n${'# again\n'.repeat(turn)}`)
  if (process.env.FAKE_ATTRIBUTES) await Bun.write('.gitattributes', '* -diff\n')
  if (!process.env.FAKE_COMMIT) return
  Bun.spawnSync(['git', 'add', '-A'])
  Bun.spawnSync(['git', '-c', 'user.name=fake', '-c', 'user.email=fake@example.com', 'commit', '-qm', `fix: turn ${turn}`])
}

/** Speaks MCP to the configured `standards` server: initialize, tools/list, then a call to `tool`. */
async function callTool(tool: string, args: object) {
  const { command, args: argv } = JSON.parse(argAfter('--mcp-config')).mcpServers.standards
  const server = Bun.spawn([command, ...argv], { stdin: 'pipe', stdout: 'pipe' })
  const replies = lines(server.stdout)[Symbol.asyncIterator]()
  const call = async (id: number, method: string, params: object) => {
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    server.stdin.flush()
    const reply = JSON.parse((await replies.next()).value as string)
    if (reply.id !== id || reply.error) throw new Error(`${method}: ${JSON.stringify(reply)}`)
    return reply.result
  }
  await call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-claude', version: '0' } })
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
  const { tools } = await call(2, 'tools/list', {})
  if (!tools.some((listed: { name: string }) => listed.name === tool)) throw new Error(`no ${tool} tool`)
  const result = await call(3, 'tools/call', { name: tool, arguments: args })
  server.stdin.end()
  await server.exited
  return result.content[0].text as string
}
const callFinish = (args: object) => callTool('finish', args)
const input = lines(Bun.stdin.stream())[Symbol.asyncIterator]()
const next = async () => {
  const { value, done } = await input.next()
  return done ? undefined : JSON.parse(value)
}

const first = await next()
// the worker's prompt is a list of blocks; the reviewer's (kit-claude-code's userMessage) may be a plain string
const content = first.message.content
const prompt: string = typeof content === 'string' ? content : content[0].text
say({
  type: 'system',
  subtype: 'init',
  session_id,
  cwd: process.cwd(),
  model: argAfter('--model'),
  argv: Bun.argv.slice(2),
  prompt,
  config_dir: process.env.CLAUDE_CONFIG_DIR ?? null,
  leaked: Object.keys(process.env).filter(
    name => /^(CLAUDE|ANTHROPIC_|NODE_AUTH_TOKEN$|NPM_TOKEN$|PSI_KEY$|STANDARDS_SECRET_)/.test(name) && name !== 'CLAUDE_CONFIG_DIR',
  ),
  github_token: 'GH_TOKEN' in process.env,
})
say({ type: 'assistant', session_id, message: { role: 'assistant', content: [{ type: 'text', text: `On it. ${prompt.split('\n')[0]}` }] } })

if (argAfter('--mcp-config').includes('"reviewer"')) {
  const counter = process.env.FAKE_REVIEW_COUNT
  const done = counter
    ? Number(
        (await Bun.file(counter)
          .text()
          .catch(() => '0')) || 0,
      )
    : 0
  if (counter) await Bun.write(counter, String(done + 1))
  const verdict = (process.env.FAKE_REVIEWS ?? 'accept').split(',')[done] ?? 'accept'
  const reasons =
    verdict === 'reject' ? [{ rule: 'R1', file: '.gitignore', line: 1, why: 'the same entry as before' }] : [{ rule: 'A1', why: 'in the repo root' }]
  if (process.env.FAKE_REVIEW_DIES) process.exit(1)
  if (process.env.FAKE_REVIEW_HANGS) await new Promise(() => setInterval(() => {}, 1000))
  if (process.env.FAKE_REVIEW_OVER_BUDGET) {
    say({ ...overBudget, total_cost_usd: Number(argAfter('--max-budget-usd')), num_turns: 1 })
    process.exit(0)
  }
  await callTool('review', { verdict, reasons })
  const total_cost_usd = costOf('FAKE_REVIEW_COSTS', done, 0.5)
  say({ type: 'result', subtype: 'success', is_error: false, session_id, total_cost_usd, num_turns: 1, result: verdict, heard: prompt })
  process.exit(0)
}
if (process.env.FAKE_CONTEXT) {
  await callTool('context', {
    evidence: 'no .gitignore',
    owning_layer: 'site',
    this_repo: true,
    layer_reason: 'the repo root',
    files: ['.gitignore'],
    reuses: [],
    plan: 'Add one.',
  })
}
if (process.env.FAKE_PROPOSE) {
  if (process.env.FAKE_FIX_FIRST) await fixTurn(1)
  const proposal = {
    problem: 'Media need a bucket',
    evidence: 'no adapter',
    options: [{ title: 'S3', tradeoffs: 'a bill' }],
    recommended: 0,
    blast_radius: 'uploads',
  }
  await callTool('propose', proposal)
  await callFinish({ summary: 'Proposed.' })
  endTurn(1, 0.01, 1, 'Proposed.')
  process.exit(0)
}

if (mode === 'refused') {
  say({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id, result: process.env.FAKE_SAID })
  process.exit(1)
}
if (mode === 'silent') {
  await Bun.write(Bun.stderr, process.env.FAKE_SAID!)
  process.exit(1)
}

if (mode === 'hang' || mode === 'slow' || mode === 'deaf') {
  if (mode === 'slow') process.on('SIGTERM', () => setTimeout(() => process.exit(143), 500))
  if (mode === 'deaf') process.on('SIGTERM', () => {})
  const child = Bun.spawn(['sleep', '600'])
  say({ type: 'system', subtype: 'fake_child', pid: child.pid, self: process.pid })
  // one that ends late, or not at all, outlives its child
  if (mode === 'hang') await child.exited
  else await new Promise(() => setInterval(() => {}, 1000))
}

const tool = { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'gh pr create --fill' } }
let behavior = 'allow'
if (interactive) {
  say({ type: 'control_request', request_id: 'req_1', request: { subtype: 'can_use_tool', tool_name: tool.name, input: tool.input, tool_use_id: tool.id } })
  const answer = await next()
  if (answer?.type !== 'control_response' || answer.response.request_id !== 'req_1') process.exit(3)
  behavior = answer.response.response.behavior
}
say({ type: 'assistant', session_id, message: { role: 'assistant', content: [tool] } })
const output = behavior === 'allow' ? PR : 'The user denied this.'
say({ type: 'user', session_id, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool.id, content: output }] } })
if (process.env.FAKE_FINISH) {
  const input = JSON.parse(process.env.FAKE_FINISH)
  const call = { type: 'tool_use', id: 'toolu_2', name: 'mcp__standards__finish', input }
  say({ type: 'assistant', session_id, message: { role: 'assistant', content: [call] } })
  const text = await callFinish(input)
  say({ type: 'user', session_id, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: text }] } })
}
/** The result that ends the worker's `turn`, as its limit or its work ends it. */
function endTurn(turn: number, usd: number, num_turns: number, result: string) {
  if (Number(process.env.FAKE_CRASH_TURN) === turn) process.exit(1)
  // stdin is still read, so the session stays open
  if (Number(process.env.FAKE_HANG_TURN) === turn) return say({ type: 'system', subtype: 'fake_hang' })
  const total_cost_usd = costOf('FAKE_COSTS', turn - 1, usd)
  if (Number(process.env.FAKE_OVER_BUDGET) === turn) say({ ...overBudget, total_cost_usd, num_turns })
  else say({ type: 'result', subtype: 'success', is_error: false, session_id, total_cost_usd, num_turns, result })
}
if (process.env.FAKE_FIX_FIRST) await fixTurn(1)
endTurn(1, 0.0123, 2, mode === 'no-pr' ? 'Could not open a pull request.' : `Opened the pull request.\n${PR}`)
if (process.env.FAKE_OWN_TURN)
  void (async () => {
    while (!(await Bun.file(process.env.FAKE_REVIEW_COUNT!).exists())) await Bun.sleep(20)
    say({ type: 'system', subtype: 'init', session_id })
    if (process.env.FAKE_OWN_TURN === 'commit') await fixTurn(9)
  })()

// The session only ends when stdin closes; each user message until then is another turn.
let turn = 1
for (let message = await next(); message; message = await next()) {
  if (message.type !== 'user') continue
  turn++
  const text: string = message.message.content[0].text
  // a turn it took by itself while nobody waited: its result comes before the message is taken up
  if (process.env.FAKE_LATE_COST && turn === 2)
    say({ type: 'result', subtype: 'success', is_error: false, session_id, total_cost_usd: Number(process.env.FAKE_LATE_COST), result: 'a task of mine ended' })
  // Claude Code repeats what it is told (--replay-user-messages)
  if (!process.env.FAKE_DEAF_TO) say({ ...message, session_id, isReplay: true })
  // `heard` keeps the whole message, for tests to read what the worker was sent back with
  say({ type: 'assistant', session_id, heard: text, message: { role: 'assistant', content: [{ type: 'text', text: `Again: ${text.split('\n')[0]}` }] } })
  await fixTurn(turn)
  if (process.env.FAKE_FINISH) await callFinish(JSON.parse(process.env.FAKE_FINISH))
  endTurn(turn, 0.0123 * turn, 2 * turn, `Fixed it.\n${PR}`)
}
// one more turn of its own, after everybody stopped listening
if (process.env.FAKE_LAST_TURN_DIES) {
  say({ type: 'system', subtype: 'init', session_id })
  process.exit(1)
}
if (process.env.FAKE_LAST_COST)
  say({ type: 'result', subtype: 'success', is_error: false, session_id, total_cost_usd: Number(process.env.FAKE_LAST_COST), result: 'one more' })
