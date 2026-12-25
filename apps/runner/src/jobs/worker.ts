// The worker a fix uses, as the app sends it and as it may be here. The app picks the model and the preset; what Claude Code may do
// without asking, and as whom, is this machine's to limit. It limits, it doesn't end it: whoever controls the app still puts text
// into the prompt and answers the questions, so can run commands in a fix of a repo marked as trusted here.
import { Worker } from 'just-standards/schema'
import { z } from 'zod'

const model = z.string().regex(/^\w[\w.:[\]-]{0,79}$/, 'a model is like sonnet or claude-opus-5-5')
/** The engine's own rule: one that starts with `-` would be read as a flag. */
const engineRule = Worker.shape.allow.unwrap().element
/**
 * Whether `rule` is one rule to Claude Code, which splits its argument at spaces and commas outside parentheses: a name, then at
 * most one pair of them, which ends the rule. Pairs inside it (a route group like `app/(marketing)`) must close within it.
 */
function oneRule(rule: string) {
  const [, name, args] = /^([^\s,()\p{Cc}]+)(\(.*\))?$/su.exec(rule) ?? []
  if (!name || /\p{Cc}/u.test(rule)) return false
  const chars = [...(args ?? '')]
  let depth = 0
  for (const [i, c] of chars.entries()) {
    depth += c === '(' ? 1 : c === ')' ? -1 : 0
    if (depth === 0 && i < chars.length - 1) return false
  }
  return depth === 0
}
const effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max'])

/** What the app may send, and nothing else: each value ends in Claude Code's arguments or the engine's own files. */
export const JobWorker = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
  runtime: z.literal('claude-code').default('claude-code'),
  profile: z.string().min(1).max(300).default('~/.claude'),
  model,
  effort: effort.optional(),
  permission_mode: z.enum(['manual', 'acceptEdits', 'auto', 'dontAsk', 'plan', 'bypassPermissions']),
  allow: z.array(z.string().min(1).max(200)).max(100).default([]),
  /** What the person confirmed, for everything the fix costs: without it none runs. */
  max_cost_usd: z.number().positive().max(500),
  context_window: z.number().int().min(100_000).max(1_000_000).optional(),
  review: z.strictObject({ must_model: model.optional(), model: model.optional(), effort: effort.optional() }).optional(),
})
export type JobWorker = z.infer<typeof JobWorker>

/**
 * Tools that look things up or keep a list, and file tools for named paths in the worktree: from its root, never up or out of it
 * (`/…`, `~/…`). A file tool without a path reaches the whole computer, the runner's own files included.
 */
const TOOLS =
  /^(WebFetch(\([^()\p{Cc}]+\))?|WebSearch|TodoWrite|(Read|Edit|MultiEdit|Write|NotebookEdit|Glob|Grep)\((?!\/|[^()]*\.\.)[\p{L}\p{N}.@_*[][\p{L}\p{N}.@_*[\]/+, -]*\))$/u
/** Commands with a narrow use of their own: git's and gh's daily ones, a package manager's and the repo's own scripts by name, and a few readers. */
const COMMANDS = [
  /^git (status|diff|log|show|add|commit|push|fetch|branch|checkout|switch|restore|stash|rev-parse|merge|mv|rm)( .*|:\*)?$/,
  /^gh (pr|issue|run|release|label|repo (view|edit))( .*|:\*)?$/,
  /^(bun|npm|pnpm|yarn) (install|ci|add|remove|update|test|outdated|audit|why|ls)( .*|:\*)?$/,
  /^(bun|npm|pnpm|yarn) run [\w:.-]+( .*|:\*)?$/,
  /^(ls|cat|head|tail|wc|grep|rg|pwd)( .*|:\*)?$/,
]

/**
 * Whether an allow rule is known to be narrow; any other is asked about, as `Bash(bun *)`, `Bash(make *)` and whatever else can run
 * anything. This stops slips in a preset, not a web app in somebody else's hands: a test or a script of the repo can be made to
 * run anything too, and the app answers what is asked.
 */
export function isNarrow(rule: string): boolean {
  if (TOOLS.test(rule)) return true
  const command = rule.match(/^Bash\(([^()\p{Cc};&|<>`$\\]+)\)$/u)?.[1]
  return !!command && COMMANDS.some(known => known.test(command))
}

const ON = 'run `just-standards-runner bypass on` on the machine'

/**
 * The worker as a run uses it here, with the notes to show for what was changed. On a machine that doesn't allow bypassing: a
 * preset that bypasses permissions asks in the app instead, as Accept edits does, and a rule that isn't known to be narrow
 * is left out, so what it allows is asked about. Throws when the app sent something else than a worker, or a Claude Code profile
 * that isn't one of this machine's.
 */
export function workerHere(sent: unknown, allowBypass: boolean, profiles: string[]): { worker: JobWorker; notes: string[] } {
  const parsed = JobWorker.safeParse(sent)
  if (!parsed.success) {
    const [issue] = parsed.error.issues
    throw new Error(`the app sent a worker this runner doesn’t take (${issue?.path.join('.') || 'worker'}: ${issue?.message})`)
  }
  const worker = parsed.data
  if (!profiles.includes(worker.profile))
    throw new Error(`${worker.profile} isn’t a Claude Code profile of this machine (${profiles.join(', ') || 'it has none'})`)
  // even where everything is allowed, a rule is one argument of Claude Code's, never a flag
  const flag = worker.allow.find(rule => !engineRule.safeParse(rule).success || !oneRule(rule))
  if (flag !== undefined) throw new Error(`the app sent an allow rule that isn’t one: ${JSON.stringify(flag)}`)
  if (allowBypass) return { worker, notes: [] }
  const broad = worker.allow.filter(rule => !isNarrow(rule))
  const bypasses = worker.permission_mode === 'bypassPermissions'
  return {
    worker: { ...worker, allow: worker.allow.filter(isNarrow), ...(bypasses ? { permission_mode: 'acceptEdits' as const } : {}) },
    notes: [
      ...(bypasses ? [`this preset bypasses permissions, but this machine doesn’t allow that: it asks in the app instead. To allow it, ${ON}.`] : []),
      ...(broad.length
        ? [
            `rules of this preset that could let anything through are left out here (${broad.join(', ')}): what they allow is asked about in the app instead. To keep them, ${ON}.`,
          ]
        : []),
    ],
  }
}
