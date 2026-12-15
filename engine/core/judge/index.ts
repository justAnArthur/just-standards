// Running Claude Code as a judge: one `claude -p` with a JSON schema, read-only tools or none, and none of the checkout's
// own settings or MCP servers (they would run its code). The AI check kind and the PR review both judge through it.
import { env, toolEnv } from '../env/index.ts'
import { exec, supervised } from '../shell/index.ts'

/**
 * The judge's environment: what a checked repo's tools get (`toolEnv`: PATH, a home, a locale) and the sign-in a sandbox
 * gives it (no one logged in there). Never the run's GitHub, registry or PageSpeed token, nor a site's bypass secret:
 * it runs in the checkout, where the repo's own `.claude` config could start a program.
 */
export function judgeEnv(e = env()): Record<string, string> {
  const { CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_API_KEY } = e
  return { ...toolEnv(), ...(CLAUDE_CODE_OAUTH_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN } : {}), ...(ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY } : {}) }
}

const SIGN_IN = /log ?in|logged in|api key|oauth|authenticat|unauthori[sz]ed|\b401\b|credential|token/i

/**
 * Why `claude -p` gave no verdict, in words a person can act on. It prints its error as JSON on stdout (`Invalid API
 * key · Please run /login`), often with nothing on stderr; without a sign-in in the environment, that is the cause.
 */
export function judgeFailure(code: number, stdout: string, stderr: string, e = env()) {
  let said = stderr.trim()
  try {
    const result = (JSON.parse(stdout) as { result?: unknown }).result
    if (typeof result === 'string' && result.trim()) said = `${result.trim()}${said ? ` ${said}` : ''}`
  } catch {
    // not JSON: stderr says it, if anything does
  }
  said = said.replace(/\s+/g, ' ').slice(0, 240)
  const given = e.CLAUDE_CODE_OAUTH_TOKEN ? 'CLAUDE_CODE_OAUTH_TOKEN' : e.ANTHROPIC_API_KEY ? 'ANTHROPIC_API_KEY' : undefined
  const failed = code === 0 ? 'claude gave no verdict' : `claude exited ${code}`
  if (!given && (!said || SIGN_IN.test(said)))
    return `claude is not signed in where this check ran: set CLAUDE_CODE_OAUTH_TOKEN (from \`claude setup-token\`) or ANTHROPIC_API_KEY there (${failed}${said ? `: ${said}` : ''})`
  if (given && SIGN_IN.test(said)) return `claude refused the sign-in in ${given} (${failed}: ${said})`
  return `${failed}${said ? `: ${said}` : ''}`
}

export interface JudgeOptions {
  /** where the judge reads: a checkout, never one whose settings should apply */
  cwd: string
  model: string
  /** the JSON schema of its answer, as a string */
  schema: string
  /**
   * The read-only built-in tools it may use. None for a judge of text its author may have written to steer it:
   * `--allowedTools Read` also allows paths outside `cwd`, so a judge that has it can be asked for any file of the user's.
   * With none, the prompt is all it sees: no file, no `@path` mention expanded, and no CLAUDE.md, hook or skill of the
   * user's (`--safe-mode`).
   */
  tools: string[]
  /** on stdin: prompts with pages or diffs are long */
  prompt: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** the most it may spend (--max-budget-usd), rounded down to whole millionths: never above the caller's hold */
  maxUsd?: number
  /** stops it, and what it started, when aborted */
  signal?: AbortSignal
}

/** What a judge cost is paid whatever its verdict: a judge that gave none still cost its turns. */
export type Judged<T> = {
  /** what claude itself said it cost, 0 included, however it exited; absent when it said nothing, so the cost is unknown */
  reported_usd?: number
} & (
  | { ok: true; output: T; cost_usd?: number }
  /** `prerequisite`: claude isn't installed where this ran; `error`: it ran and gave no answer */
  | { ok: false; reason: 'prerequisite' | 'error'; error: string; overBudget?: boolean; cost_usd?: number }
)

/** What claude's result says of the run, however it exited: its cost, and whether it stopped itself at --max-budget-usd. */
function told(stdout: string): { overBudget: boolean; reported_usd?: number } {
  try {
    const { subtype, total_cost_usd: usd } = JSON.parse(stdout) as { subtype?: unknown; total_cost_usd?: unknown }
    return { overBudget: subtype === 'error_max_budget_usd', ...(typeof usd === 'number' && usd >= 0 ? { reported_usd: usd } : {}) }
  } catch {
    return { overBudget: false }
  }
}

/** The first Claude Code that can be told not to expand `@path` in a prompt (CLAUDE_CODE_DISABLE_FILE_MENTIONS). */
const CLOSED_SINCE = '2.1.299'

/** Why this claude can't judge with no way to the user's files, or undefined when it can: an older one ignores the switch. */
export async function cantClose(signal?: AbortSignal): Promise<string | undefined> {
  const asked = await exec([env().STANDARDS_CLAUDE_BIN, '--version'], { timeoutMs: 30_000, signal })
  if (asked.code === 127) return `claude (Claude Code) is not installed where this ran: ${asked.stderr.trim()}`
  const version = asked.stdout.match(/\d+\.\d+\.\d+/)?.[0]
  if (version && Bun.semver.order(version, CLOSED_SINCE) >= 0) return undefined
  return `this needs Claude Code ${CLOSED_SINCE} or later, which can be kept from the user's files; this one is ${version ?? 'of no known version'}`
}

/**
 * One judge's structured answer, or why there is none (not installed, not signed in, no answer). Throws when claude
 * exits 0 with something that isn't its JSON: what that cost is unknown, so the caller must not book it as nothing.
 */
export async function runJudge<T>({ cwd, model, schema, tools, prompt, effort, maxUsd, signal }: JudgeOptions): Promise<Judged<T>> {
  const args = [env().STANDARDS_CLAUDE_BIN, '-p', '--model', model, '--output-format', 'json', '--json-schema', schema]
  if (effort) args.push('--effort', effort)
  if (maxUsd !== undefined) args.push('--max-budget-usd', String(Math.floor(maxUsd * 1e6) / 1e6))
  if (tools.length) args.push('--tools', ...tools, '--allowedTools', ...tools)
  else args.push('--tools', '', '--disallowedTools', 'mcp__*', '--safe-mode')
  let proc: Bun.Subprocess<Blob, 'pipe', 'pipe'>
  try {
    // The checkout's own settings (hooks, permissions) and MCP servers would run its code: only the user's apply.
    const isolated = ['--setting-sources', 'user', '--strict-mcp-config']
    proc = Bun.spawn([...args, ...isolated, '--no-session-persistence'], {
      cwd,
      env: { ...judgeEnv(), ...(tools.length ? {} : { CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1' }) },
      stdin: new Blob([prompt]),
      stdout: 'pipe',
      stderr: 'pipe',
      // its own process group, so stopping it stops what it started; without a signal it stays in the caller's, and Ctrl-C reaches it
      detached: signal !== undefined,
    })
  } catch (error) {
    return { ok: false, reason: 'prerequisite', error: `claude (Claude Code) is not installed where this check ran: ${(error as Error).message}` }
  }
  const { stdout, stderr, code } = await supervised(proc, { signal })
  const { overBudget, ...reported } = told(stdout)
  const failed = { ok: false, reason: 'error', error: judgeFailure(code, stdout, stderr), overBudget, ...reported } as const
  if (code !== 0) return failed
  const output = JSON.parse(stdout) as { is_error?: boolean; structured_output?: T; total_cost_usd?: number }
  const cost = typeof output.total_cost_usd === 'number' && output.total_cost_usd > 0 ? { cost_usd: output.total_cost_usd } : {}
  if (output.is_error || !output.structured_output) return { ...failed, ...cost }
  return { ok: true, output: output.structured_output, ...cost, ...reported }
}
