// Running Claude Code as a judge: one `claude -p` with a JSON schema, read-only tools, and none of the checkout's own
// settings or MCP servers (they would run its code). The AI check kind and the PR review both judge through it.
import { env, toolEnv } from '../env/index.ts'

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
  /** read-only built-in tools it may use */
  tools: string[]
  /** on stdin: prompts with pages or diffs are long */
  prompt: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** the most it may spend (--max-budget-usd), rounded down to whole millionths: never above the caller's hold */
  maxUsd?: number
}

/** What a judge cost is paid whatever its verdict: a judge that gave none still cost its turns. */
export type Judged<T> =
  | { ok: true; output: T; cost_usd?: number }
  /** `prerequisite`: claude isn't installed where this ran; `error`: it ran and gave no answer */
  | { ok: false; reason: 'prerequisite' | 'error'; error: string; cost_usd?: number }

/** One judge's structured answer, or why there is none (not installed, not signed in, no answer). */
export async function runJudge<T>({ cwd, model, schema, tools, prompt, effort, maxUsd }: JudgeOptions): Promise<Judged<T>> {
  const args = [env().STANDARDS_CLAUDE_BIN, '-p', '--model', model, '--output-format', 'json', '--json-schema', schema]
  if (effort) args.push('--effort', effort)
  if (maxUsd !== undefined) args.push('--max-budget-usd', String(Math.floor(maxUsd * 1e6) / 1e6))
  let proc: Bun.Subprocess<Blob, 'pipe', 'pipe'>
  try {
    // The checkout's own settings (hooks, permissions) and MCP servers would run its code: only the user's apply.
    const isolated = ['--setting-sources', 'user', '--strict-mcp-config']
    proc = Bun.spawn([...args, '--tools', ...tools, '--allowedTools', ...tools, ...isolated, '--no-session-persistence'], {
      cwd,
      env: judgeEnv(),
      stdin: new Blob([prompt]),
      stdout: 'pipe',
      stderr: 'pipe',
    })
  } catch (error) {
    return { ok: false, reason: 'prerequisite', error: `claude (Claude Code) is not installed where this ran: ${(error as Error).message}` }
  }
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (code !== 0) return { ok: false, reason: 'error', error: judgeFailure(code, stdout, stderr) }
  let output: { is_error?: boolean; structured_output?: T; total_cost_usd?: number }
  try {
    output = JSON.parse(stdout)
  } catch {
    return { ok: false, reason: 'error', error: judgeFailure(code, stdout, stderr) }
  }
  const cost = typeof output.total_cost_usd === 'number' && output.total_cost_usd > 0 ? { cost_usd: output.total_cost_usd } : {}
  if (output.is_error || !output.structured_output) return { ok: false, reason: 'error', error: judgeFailure(code, stdout, stderr), ...cost }
  return { ok: true, output: output.structured_output, ...cost }
}
