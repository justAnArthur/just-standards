import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lines } from '../shell/index.ts'

const CLI = join(import.meta.dir, '../../cli/standards.ts')
const dir = await mkdtemp(join(tmpdir(), 'standards-mcp-'))

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

function server(run: string, role = 'fixer') {
  const proc = Bun.spawn(['bun', CLI, 'mcp', '--run', run, '--role', role, '--workspace', dir], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  const replies = lines(proc.stdout)[Symbol.asyncIterator]()
  const send = (message: object) => {
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
    proc.stdin.flush()
  }
  const call = async (id: number, method: string, params: object = {}) => {
    send({ id, method, params })
    return JSON.parse((await replies.next()).value as string)
  }
  return { proc, send, call }
}

test('initialize, tools/list and tools/call finish write finish.json', async () => {
  const { proc, send, call } = server('20261119-120000-acme-readme')

  const init = await call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  expect(init).toEqual({
    jsonrpc: '2.0',
    id: 1,
    result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'standards', version: '1.1.0' } },
  })
  send({ method: 'notifications/initialized' })

  const { result } = await call(2, 'tools/list')
  expect(result.tools.map((tool: { name: string }) => tool.name)).toEqual(['finish', 'context', 'propose'])
  expect(result.tools[0].inputSchema).toMatchObject({ type: 'object', required: ['summary'] })
  expect(Object.keys(result.tools[0].inputSchema.properties)).toEqual(['pr_url', 'summary', 'missing'])

  const bad = await call(3, 'tools/call', { name: 'finish', arguments: { pr_url: 'not a url' } })
  expect(bad.result.isError).toBe(true)
  expect(bad.result.content[0].text).toContain('summary')

  const input = { pr_url: 'https://github.com/acme/widgets/pull/7', summary: 'Wrote the README.', missing: ['A logo'] }
  const done = await call(4, 'tools/call', { name: 'finish', arguments: input })
  expect(done).toEqual({ jsonrpc: '2.0', id: 4, result: { content: [{ type: 'text', text: 'Recorded. The run is finished: stop now.' }] } })
  expect(await Bun.file(join(dir, '.state/runs/20261119-120000-acme-readme/finish.json')).json()).toEqual(input)

  expect((await call(5, 'tools/call', { name: 'other' })).error.code).toBe(-32602)
  expect((await call(6, 'resources/list')).error.code).toBe(-32601)
  expect(await call(7, 'ping')).toEqual({ jsonrpc: '2.0', id: 7, result: {} })

  proc.stdin.end()
  expect(await proc.exited).toBe(0)
})

test("answers an unknown protocol version with its newest, and refuses a run id that isn't one", async () => {
  const { proc, call } = server('some-run')
  const init = await call(1, 'initialize', { protocolVersion: '1999-01-01', capabilities: {} })
  expect(init.result.protocolVersion).toBe('2025-11-25')
  proc.stdin.end()
  await proc.exited

  const climbing = server('../../etc')
  climbing.proc.stdin.end()
  expect(await climbing.proc.exited).toBe(1)
  expect(await new Response(climbing.proc.stderr).text()).toContain('no run ../../etc')
})

test('context writes the note the hook waits for; propose writes the proposal; a reviewer gets only review', async () => {
  const run = '20261206-120000-acme-csp'
  const hook = async (input: object) => {
    const proc = Bun.spawn(['bun', CLI, 'hook', 'context', '--run', run, '--workspace', dir], { stdin: new Blob([JSON.stringify(input)]), stderr: 'pipe' })
    return { code: await proc.exited, stderr: await new Response(proc.stderr).text() }
  }
  // before the note: edits, commits and PRs are refused; reading isn't
  expect(await hook({ tool_name: 'Edit', tool_input: { file_path: 'a.ts' } })).toMatchObject({
    code: 2,
    stderr: expect.stringContaining('mcp__standards__context'),
  })
  expect((await hook({ tool_name: 'Bash', tool_input: { command: 'git commit -m x' } })).code).toBe(2)
  expect((await hook({ tool_name: 'Bash', tool_input: { command: 'rg csp src' } })).code).toBe(0)

  const fixer = server(run)
  await fixer.call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} })
  const note = {
    evidence: 'script-src allows unsafe-inline',
    owning_layer: 'site',
    this_repo: true,
    layer_reason: 'next.config headers',
    files: ['next.config.ts'],
    reuses: ['the existing headers() block'],
    plan: 'Add a nonce.',
  }
  expect((await fixer.call(2, 'tools/call', { name: 'context', arguments: note })).result.content[0].text).toContain('Recorded')
  expect(await Bun.file(join(dir, `.state/runs/${run}/context.md`)).text()).toContain('## Owning layer\nsite (this repo): next.config headers')
  expect((await hook({ tool_name: 'Edit', tool_input: { file_path: 'a.ts' } })).code).toBe(0)

  const proposal = {
    problem: 'No CSP',
    evidence: 'none sent',
    options: [{ title: 'Nonce', tradeoffs: 'dynamic rendering' }],
    recommended: 0,
    blast_radius: 'every page',
  }
  await fixer.call(3, 'tools/call', { name: 'propose', arguments: proposal })
  expect(await Bun.file(join(dir, `.state/runs/${run}/proposal.md`)).text()).toContain('1. **Nonce** (recommended): dynamic rendering')
  fixer.proc.stdin.end()
  await fixer.proc.exited

  const reviewer = server(run, 'reviewer')
  await reviewer.call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} })
  expect((await reviewer.call(2, 'tools/list')).result.tools.map((tool: { name: string }) => tool.name)).toEqual(['review'])
  expect((await reviewer.call(3, 'tools/call', { name: 'finish', arguments: { summary: 'x' } })).error.code).toBe(-32602)
  const verdict = { verdict: 'reject', reasons: [{ rule: 'R1', file: 'next.config.ts', line: 3, why: "'unsafe-inline' kept" }] }
  await reviewer.call(4, 'tools/call', { name: 'review', arguments: verdict })
  expect(await Bun.file(join(dir, `.state/runs/${run}/review.json`)).json()).toEqual(verdict)
  reviewer.proc.stdin.end()
  await reviewer.proc.exited
})

test('the hook reads through options and redirections, and holds a worker to its own note', async () => {
  const { requireContext } = await import('./mcp.ts')
  const run = '20261206-130000-acme-x'
  const bash = (command: string) => JSON.stringify({ tool_name: 'Bash', tool_input: { command } })
  for (const command of [
    'git -C . commit -m x',
    'git -c user.name=x commit',
    'gh pr -R a/b create',
    'cat > src/a.ts',
    'echo x >> .env',
    'sed -i s/a/b/ f',
    'git apply p.diff',
  ]) {
    expect([command, (await requireContext(dir, run, bash(command))).code]).toEqual([command, 2])
  }
  for (const command of ['git log --oneline', 'rg -n csp src 2>&1', 'bun test > /dev/null', 'ls -la']) {
    expect([command, (await requireContext(dir, run, bash(command))).code]).toEqual([command, 0])
  }
  await Bun.write(join(dir, `.state/runs/${run}/context.json`), JSON.stringify({ this_repo: false, owning_layer: 'toolkit' }))
  expect(await requireContext(dir, run, JSON.stringify({ tool_name: 'Edit' }))).toMatchObject({
    code: 2,
    message: expect.stringContaining('call mcp__standards__propose'),
  })
})
