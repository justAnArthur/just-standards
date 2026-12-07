import { join } from 'node:path'
import { z } from 'zod'
import { runDir } from './runs.ts'

/** The input of the `finish` tool, as a worker calls it at the end of a run. */
export const Finish = z.object({
  pr_url: z
    .string()
    .regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/)
    .optional()
    .describe('The URL of the pull request you opened. Leave it out when there is none.'),
  summary: z.string().min(1).describe('A short summary of what you changed, or why you could not.'),
  missing: z
    .array(z.string())
    .optional()
    .describe('What a person must provide or fix before the pull request can merge, one entry each. Not checks to run after merging.'),
})
export type Finish = z.infer<typeof Finish>

/** The context note a worker writes before any edit (docs/rework, part 2.3). */
export const Context = z.object({
  evidence: z.string().min(1).describe('The failing evidence, in your own words.'),
  owning_layer: z.enum(['site', 'toolkit', 'ui', 'cms-content', 'infra', 'person']).describe('Which layer owns the fix.'),
  this_repo: z.boolean().describe('Whether this repo is that layer. If not, call `propose` instead of editing.'),
  layer_reason: z.string().min(1).describe('Why that layer owns it.'),
  files: z.array(z.string()).describe('The files you will touch, and their callers.'),
  reuses: z.array(z.string()).describe('Existing helpers you will reuse (searched by name and by behaviour), or why none fit.'),
  plan: z.string().min(1).max(800).describe('The plan, in at most five lines.'),
})
export type Context = z.infer<typeof Context>

/** A proposal for a person: problem, evidence, options with trade-offs, the recommended one, and what it touches. */
export const Propose = z.object({
  problem: z.string().min(1),
  evidence: z.string().min(1),
  options: z
    .array(z.object({ title: z.string().min(1), tradeoffs: z.string().min(1) }))
    .min(1)
    .describe('The ways to solve it, each with its trade-offs.'),
  recommended: z.number().int().nonnegative().describe('The index of the option you recommend.'),
  blast_radius: z.string().min(1).describe('What the recommended option changes: repos, sites, data, people.'),
})
export type Propose = z.infer<typeof Propose>

/** The reviewer's verdict on a diff. */
export const ReviewInput = z.object({
  verdict: z.enum(['accept', 'reject']),
  reasons: z
    .array(
      z.object({
        rule: z.string().min(1).describe('The rubric line: A1, R2…'),
        file: z.string().optional(),
        line: z.number().int().positive().optional(),
        why: z.string().min(1),
      }),
    )
    .describe('Why: for a reject, every rule the diff breaks; for an accept, the rules it was checked against.'),
})
export type ReviewInput = z.infer<typeof ReviewInput>

export type Role = 'fixer' | 'reviewer'

/** Newest first; the client's version is echoed when it is one of these. */
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

interface Tool {
  name: string
  description: string
  schema: z.ZodType
  /** the file in the run's folder the input is written to */
  file: (dir: string) => string
  done: string
  render?: (input: never) => string
}

export const finishFile = (wsDir: string, runId: string) => join(runDir({ dir: wsDir }, runId), 'finish.json')
export const contextFile = (wsDir: string, runId: string) => join(runDir({ dir: wsDir }, runId), 'context.md')
export const proposalFile = (wsDir: string, runId: string) => join(runDir({ dir: wsDir }, runId), 'proposal.json')
export const reviewFile = (wsDir: string, runId: string) => join(runDir({ dir: wsDir }, runId), 'review.json')

/** The context note as Markdown: what the hook looks for before it lets an edit through. */
export const renderContext = (note: Context) =>
  [
    '# Context note',
    `## Failing evidence\n${note.evidence}`,
    `## Owning layer\n${note.owning_layer}${note.this_repo ? ' (this repo)' : ' (not this repo)'}: ${note.layer_reason}`,
    `## Files and callers\n${note.files.map(file => `- ${file}`).join('\n') || '- none'}`,
    `## Reuses\n${note.reuses.map(helper => `- ${helper}`).join('\n') || '- nothing'}`,
    `## Plan\n${note.plan}`,
  ].join('\n\n')

/** A proposal as Markdown, for the PR, the web app and a person. */
export const renderProposal = (proposal: Propose) =>
  [
    `## Problem\n${proposal.problem}`,
    `## Evidence\n${proposal.evidence}`,
    `## Options\n${proposal.options.map((option, i) => `${i + 1}. **${option.title}**${i === proposal.recommended ? ' (recommended)' : ''}: ${option.tradeoffs}`).join('\n')}`,
    `## Blast radius\n${proposal.blast_radius}`,
  ].join('\n\n')

const TOOLS: Record<Role, Tool[]> = {
  fixer: [
    {
      name: 'finish',
      description: 'Ends the run: records the pull request, a short summary and what a person must still do. Call it once, last, then stop.',
      schema: Finish,
      file: dir => join(dir, 'finish.json'),
      done: 'Recorded. The run is finished: stop now.',
    },
    {
      name: 'context',
      description:
        'Records your context note: the failing evidence, the owning layer, the files you will touch, the helpers you reuse, the plan. Call it before any edit: edits are refused until it exists.',
      schema: Context,
      file: dir => join(dir, 'context.json'),
      done: 'Recorded. If this repo owns the fix, go ahead; if not, call `propose` instead of editing.',
      render: renderContext as (input: never) => string,
    },
    {
      name: 'propose',
      description:
        'Files a proposal for a person instead of code: the problem, the evidence, options with trade-offs, the one you recommend and its blast radius. Then call `finish` without a PR and stop.',
      schema: Propose,
      file: dir => join(dir, 'proposal.json'),
      done: 'Recorded. Now call `finish` without a pull request, and stop.',
      render: renderProposal as (input: never) => string,
    },
  ],
  reviewer: [
    {
      name: 'review',
      description: 'Records your verdict on the diff: accept or reject, with a reason per rubric rule. Call it once, then stop.',
      schema: ReviewInput,
      file: dir => join(dir, 'review.json'),
      done: 'Recorded. Stop now.',
    },
  ],
}

interface Request {
  id?: string | number | null
  method: string
  params?: { protocolVersion?: string; name?: string; arguments?: unknown }
}

const text = (value: string, isError = false) => ({ content: [{ type: 'text', text: value }], ...(isError ? { isError } : {}) })

async function answer(request: Request, dir: string, tools: Tool[]) {
  const { method, params } = request
  if (method === 'initialize') {
    const asked = params?.protocolVersion ?? ''
    return {
      result: {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'standards', version: '1.1.0' },
      },
    }
  }
  if (method === 'ping') return { result: {} }
  if (method === 'tools/list')
    return { result: { tools: tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: z.toJSONSchema(tool.schema) })) } }
  if (method === 'tools/call') {
    const tool = tools.find(candidate => candidate.name === params?.name)
    if (!tool) return { error: { code: -32602, message: `no tool ${params?.name}` } }
    const parsed = tool.schema.safeParse(params?.arguments ?? {})
    // A tool error, not a protocol error, so the worker sees what to fix and can call again.
    if (!parsed.success) return { result: text(parsed.error.issues.map(i => `${i.path.join('.') || '(input)'}: ${i.message}`).join('\n'), true) }
    await Bun.write(tool.file(dir), `${JSON.stringify(parsed.data, null, 2)}\n`)
    if (tool.render) await Bun.write(tool.file(dir).replace(/\.json$/, '.md'), `${tool.render(parsed.data as never)}\n`)
    return { result: text(tool.done) }
  }
  return { error: { code: -32601, message: `no method ${method}` } }
}

/**
 * A Model Context Protocol server over newline-delimited JSON-RPC. A fixer gets `finish`, `context` and `propose`; a
 * reviewer gets `review`. Each writes its input to the run's folder.
 */
export async function serveMcp(wsDir: string, runId: string, input: AsyncIterable<string>, write: (line: string) => void, role: Role = 'fixer') {
  const dir = runDir({ dir: wsDir }, runId)
  const tools = TOOLS[role]
  for await (const line of input) {
    if (!line.trim()) continue
    let request: Request
    try {
      request = JSON.parse(line)
    } catch {
      write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }))
      continue
    }
    // Notifications (`notifications/initialized` among them) get no answer.
    if (request.id === undefined || request.id === null) continue
    write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...(await answer(request, dir, tools)) }))
  }
}

/** Tool names a run's Claude Code session may call, as it spells them. */
export const toolName = (name: string) => `mcp__standards__${name}`

/**
 * The PreToolUse hook a fixer's session runs: an edit, a commit, a push or a PR is refused until the run's context
 * note exists, and for good when the note says another layer owns the fix. Reads Claude Code's hook input; exit code 2
 * blocks the tool and shows the reason to the worker.
 */
export async function requireContext(wsDir: string, runId: string, hookInput: string): Promise<{ code: 0 | 2; message?: string }> {
  let input: { tool_name?: string; tool_input?: { command?: string } } = {}
  try {
    input = JSON.parse(hookInput)
  } catch {
    // no input: judge by nothing, and refuse below
  }
  const command = input.tool_input?.command ?? ''
  // Reading is free; what changes files or history waits for the note: editors, commits, pushes, patches, PRs, and
  // shell redirections into files.
  const changes = input.tool_name !== 'Bash' || WRITES.test(command)
  if (!changes) return { code: 0 }
  const note = (await Bun.file(join(runDir({ dir: wsDir }, runId), 'context.json'))
    .json()
    .catch(() => undefined)) as Context | undefined
  if (!note) {
    return {
      code: 2,
      message: `Write your context note first: call ${toolName('context')} with the failing evidence, the owning layer, the files you will touch, the helpers you reuse and the plan. No edits, commits or pull requests before it.`,
    }
  }
  if (!note.this_repo)
    return {
      code: 2,
      message: `Your context note says this repo doesn't own the fix (${note.owning_layer}): call ${toolName('propose')} instead of changing it.`,
    }
  return { code: 0 }
}

/** Shell commands that change files or history: git's commit, push, apply, am, merge, rebase, reset, checkout of files (whatever options come first), gh's pr create, and output redirected into a file. */
const WRITES =
  /\bgit\b(\s+(-[cC]\s+\S+|--?[\w-]+(=\S+)?))*\s+(commit|push|apply|am|merge|rebase|reset|cherry-pick|revert|restore|rm|mv)\b|\bgh\b[^|;&]*\bpr\b[^|;&]*\b(create|merge)\b|(^|[^0-9&>])>{1,2}\s*(?!\/dev\/null\b|&)[^\s>]|\btee\b|\bsed\s+-i\b/
