// Running Claude Code as a judge: one `claude -p` with a JSON schema, read-only tools or none, and none of the checkout's
// own settings or MCP servers (they would run its code). The AI check kind and the PR review both judge through it;
// the review of a fix run asks it which claude here may judge (judgeBin).
import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { env, toolEnv, which } from '../env/index.ts'
import { exec, supervised } from '../shell/index.ts'

/**
 * The judge's environment: what a checked repo's tools get (`toolEnv`: PATH, a home, a locale) and the sign-in a sandbox
 * gives it (no one logged in there). Never the run's GitHub, registry or PageSpeed token, nor a site's bypass secret:
 * its prompt holds text a website's or a pull request's author wrote.
 */
export function judgeEnv(e = env()): Record<string, string> {
  const { CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_API_KEY } = e
  return { ...toolEnv(), ...(CLAUDE_CODE_OAUTH_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN } : {}), ...(ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY } : {}) }
}

/**
 * The first Claude Code that may judge: the first that can be told not to expand an `@path` in its prompt
 * (CLAUDE_CODE_DISABLE_FILE_MENTIONS). --restricted is older, from 2.1.248.
 */
export const CLOSED_SINCE = '2.1.299'
const tooOld = (why: string) =>
  `Claude Code is too old where this check ran: update it to ${CLOSED_SINCE} or later, an older one can't be kept to what the judge may read (${why})`
/** What a Claude Code from before --restricted says to it. */
const TOO_OLD = /unknown option '--restricted'/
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
  if (TOO_OLD.test(said)) return tooOld(`${failed}: ${said}`)
  if (!given && (!said || SIGN_IN.test(said)))
    return `claude is not signed in where this check ran: set CLAUDE_CODE_OAUTH_TOKEN (from \`claude setup-token\`) or ANTHROPIC_API_KEY there (${failed}${said ? `: ${said}` : ''})`
  if (given && SIGN_IN.test(said)) return `claude refused the sign-in in ${given} (${failed}: ${said})`
  return `${failed}${said ? `: ${said}` : ''}`
}

export interface JudgeOptions {
  /** where the judge reads: its file tools reach this folder and `root`, nothing else */
  cwd: string
  /** a second folder it may read: the repository `cwd` is an app of */
  root?: string
  model: string
  /** the JSON schema of its answer, as a string */
  schema: string
  /**
   * The read-only built-in tools it may use. The prompt holds text its author may have written to steer the judge, so
   * `--restricted` confines them to `cwd` and `root`, symlinks followed, whatever the user's own settings allow (it loads
   * none). With none, the prompt is all it sees: no file, and no CLAUDE.md, hook or skill of the user's (`--safe-mode`).
   */
  tools: string[]
  /** on stdin: prompts with pages or diffs are long */
  prompt: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** the most it may spend (--max-budget-usd), rounded down to whole millionths: never above the caller's hold */
  maxUsd?: number
  /** stops it, and what it started, when aborted */
  signal?: AbortSignal
  /** how long it then has to end by itself before it is killed */
  graceMs?: number
  /** the most responses it may ask the model for (--max-turns) */
  maxTurns?: number
  /** the most tokens one answer may have */
  maxOutputTokens?: number
  /** its prompt isn't written to the cache */
  noCache?: true
}

/** What a judge cost is paid whatever its verdict: a judge that gave none still cost its turns. */
export type Judged<T> = {
  /** what claude itself said it cost, 0 included, however it exited; absent when it said nothing, so the cost is unknown */
  reported_usd?: number
} & (
  | { ok: true; output: T }
  /** `prerequisite`: claude isn't installed where this ran, can't be run, or is older than CLOSED_SINCE: nothing was spent; `error`: it ran and gave no answer */
  | {
      ok: false
      reason: 'prerequisite' | 'error'
      error: string
      overBudget?: boolean
      /** it ran to its end and gave no answer of the schema */
      unstructured?: true
    }
)

/** What claude's result says of the run, however it exited: its cost, and which limit of ours stopped it. */
function told(stdout: string): { overBudget: boolean; outOfTurns: boolean; reported_usd?: number } {
  try {
    const { subtype, total_cost_usd: usd } = JSON.parse(stdout) as { subtype?: unknown; total_cost_usd?: unknown }
    const limits = { overBudget: subtype === 'error_max_budget_usd', outOfTurns: subtype === 'error_max_turns' }
    return { ...limits, ...(typeof usd === 'number' && usd >= 0 ? { reported_usd: usd } : {}) }
  } catch {
    return { overBudget: false, outOfTurns: false }
  }
}

/** What each claude said of its version, asked once: by its real path, so one updated while this process runs is asked again. */
const versions = new Map<string, Promise<string | undefined>>()

/** A claude's version, a prerelease's suffix included; undefined when it answers something else. Rejects when it doesn't answer. */
async function versionOf(bin: string) {
  const path = await realpath(bin)
  const known = versions.get(path)
  if (known) return known
  const asking = exec([bin, '--version'], { cwd: tmpdir(), timeoutMs: 30_000 }).then(({ stdout, timedOut }) => {
    if (timedOut) throw new Error("it didn't say its version in 30 s")
    return stdout.match(/^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?) \(Claude Code\)/m)?.[1]
  })
  versions.set(path, asking)
  // no answer isn't one to keep
  asking.catch(() => versions.delete(path))
  return asking
}

/**
 * The claude that may judge here, by its full path, or why none may: older than CLOSED_SINCE, it would expand an `@path` its
 * prompt holds. One that doesn't say its version as Claude Code does (a wrapper, a stand-in in a test) may be that old.
 * Start this path, not the name: from the judged checkout a relative name or PATH entry would find the checkout's own.
 */
export async function judgeBin(): Promise<{ bin: string } | { refused: string }> {
  const { STANDARDS_CLAUDE_BIN } = env()
  const found = which(STANDARDS_CLAUDE_BIN)
  if (!found) return { refused: `claude (Claude Code) is not installed where this check ran: no ${STANDARDS_CLAUDE_BIN} to run` }
  const bin = resolve(found)
  try {
    const version = await versionOf(bin)
    if (!version) return { refused: tooOld("this one doesn't say its version") }
    return Bun.semver.order(version, CLOSED_SINCE) < 0 ? { refused: tooOld(`this one is ${version}`) } : { bin }
  } catch (error) {
    return { refused: `claude (Claude Code) can't be run where this check ran: ${(error as Error).message}` }
  }
}

/**
 * One judge's structured answer, or why there is none (not installed, not signed in, no answer). Throws when claude
 * exits 0 with something that isn't its JSON: what that cost is unknown, so the caller must not book it as nothing.
 */
export async function runJudge<T>(options: JudgeOptions): Promise<Judged<T>> {
  const { cwd, root = cwd, model, schema, tools, prompt, effort, maxUsd, signal, graceMs, maxTurns, maxOutputTokens, noCache } = options
  const claude = await judgeBin()
  if ('refused' in claude) return { ok: false, reason: 'prerequisite', error: claude.refused }
  if (signal?.aborted) return { ok: false, reason: 'error', error: 'stopped before it was asked', reported_usd: 0 }
  const args = [claude.bin, '-p', '--model', model, '--output-format', 'json', '--json-schema', schema]
  if (effort) args.push('--effort', effort)
  if (maxUsd !== undefined) args.push('--max-budget-usd', String(Math.floor(maxUsd * 1e6) / 1e6))
  if (maxTurns !== undefined) args.push('--max-turns', String(maxTurns))
  if (root !== cwd) args.push('--add-dir', root)
  if (tools.length) args.push('--tools', ...tools, '--allowedTools', ...tools)
  else args.push('--tools', '', '--disallowedTools', 'mcp__*', '--safe-mode')
  let proc: Bun.Subprocess<Blob, 'pipe', 'pipe'>
  try {
    // The checkout's own settings (hooks, permissions) and MCP servers would run its code: --restricted loads no settings file.
    proc = Bun.spawn([...args, '--restricted', '--strict-mcp-config', '--no-session-persistence'], {
      cwd,
      // an `@path` in the prompt stays text
      env: {
        ...judgeEnv(),
        CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
        ...(maxOutputTokens ? { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxOutputTokens) } : {}),
        ...(noCache ? { DISABLE_PROMPT_CACHING: '1' } : {}),
      },
      // on stdin: prompts are long
      stdin: new Blob([prompt]),
      stdout: 'pipe',
      stderr: 'pipe',
      // its own process group, so stopping it stops what it started; without a signal it stays in the caller's, and Ctrl-C reaches it
      detached: signal !== undefined,
    })
  } catch (error) {
    return { ok: false, reason: 'prerequisite', error: `claude (Claude Code) is not installed where this check ran: ${(error as Error).message}` }
  }
  const { stdout, stderr, code } = await supervised(proc, { signal, graceMs })
  const { overBudget, outOfTurns, ...reported } = told(stdout)
  const unstructured = outOfTurns ? ({ unstructured: true } as const) : {}
  const failed = { ok: false, reason: 'error', error: judgeFailure(code, stdout, stderr), overBudget, ...unstructured, ...reported } as const
  if (code !== 0) return TOO_OLD.test(stderr) ? { ...failed, reason: 'prerequisite' } : failed
  const output = JSON.parse(stdout) as { is_error?: boolean; structured_output?: T }
  if (output.is_error) return failed
  if (!output.structured_output) return { ...failed, unstructured: true }
  return { ok: true, output: output.structured_output, ...reported }
}
