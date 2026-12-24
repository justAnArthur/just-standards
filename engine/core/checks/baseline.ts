// The ratchet (docs/rework/plan-integrity-v2.md, part 7C): an item with `ratchet: true` adopts a repo's existing debt
// without waiving it. Findings already recorded in the repo's baseline don't fail the cell; a new or grown one does; a
// baseline looser than the code fails until it is tightened; and the baseline may only shrink against the one on the
// default branch, so adding an entry in a PR is never a quiet waiver.
import { join } from 'node:path'
import { z } from 'zod'
import { run } from '../shell/index.ts'
import { type Asset, expandHome, type Finding, type LoadedItem, type Outcome } from '../workspace/index.ts'

export const BASELINE = '.standards/baseline.json'

/** Per file, per rule, how many findings: `{ "src/a.ts": { "complexity": 2 } }`. A finding without a rule counts under `*`. */
const Counts = z.record(z.string(), z.record(z.string(), z.number().int().positive()))
type Counts = z.infer<typeof Counts>

const Baseline = z.object({ version: z.literal(1), items: z.record(z.string(), Counts) })
type Baseline = z.infer<typeof Baseline>

export class BaselineError extends Error {}

const ANY = '*'
const MAX_LISTED = 12

/** Repo-relative, so `./src/a.ts` and `src/a.ts` are one file. */
const relative = (path: string) => path.replace(/^(\.\/)+/, '')

export function countFindings(findings: Finding[]): Counts {
  const counts: Counts = {}
  for (const { file: path, rule = ANY } of findings) {
    const file = relative(path)
    const rules = (counts[file] ??= {})
    rules[rule] = (rules[rule] ?? 0) + 1
  }
  return counts
}

function parse(text: string, where: string): Baseline {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new BaselineError(`${where} is not JSON`)
  }
  const parsed = Baseline.safeParse(json)
  if (!parsed.success) throw new BaselineError(`${where} is not a baseline: ${parsed.error.issues[0]?.message ?? 'invalid'}`)
  return parsed.data
}

/** The baseline in the checkout as it is: none yet is an empty one. */
export async function readBaseline(root: string): Promise<Baseline> {
  const file = Bun.file(join(root, BASELINE))
  return (await file.exists()) ? parse(await file.text(), BASELINE) : { version: 1, items: {} }
}

/**
 * The baseline on the default branch (`origin/HEAD`), or undefined when that branch has none yet: an item's first
 * entry may hold anything, every later one is held to it. A checkout whose default branch isn't known or fetched can't
 * be held, so it throws (in CI: fetch the default branch and `git remote set-head origin <branch>`).
 */
export async function defaultBranchBaseline(root: string): Promise<Baseline | undefined> {
  const head = await run(['git', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], root)
  if (!head.ok) throw new BaselineError(`${root} has no default branch to hold its baseline to (git remote set-head origin --auto)`)
  const branch = head.stdout.trim()
  const resolved = await run(['git', 'rev-parse', '--verify', '--quiet', '--end-of-options', `${branch}^{commit}`], root)
  if (!resolved.ok) throw new BaselineError(`${branch}, the default branch, isn't fetched in ${root}: fetch it to hold the baseline to it`)
  const prefix = await run(['git', 'rev-parse', '--show-prefix'], root)
  const path = `${prefix.stdout.trim()}${BASELINE}`
  const at = `${branch}:${path}`
  // only a tree that doesn't list the file has no baseline yet: a tree or a file git can't read is an error
  const listed = await run(['git', 'ls-tree', '-z', '--full-tree', resolved.stdout.trim(), '--', path], root)
  if (!prefix.ok || !listed.ok) throw new BaselineError(`can't read ${at}: ${(prefix.ok ? listed : prefix).stderr}`)
  if (!listed.stdout) return undefined
  const [, , object = ''] = listed.stdout.split(/\s/)
  const shown = await run(['git', 'cat-file', 'blob', object], root)
  if (!shown.ok) throw new BaselineError(`can't read ${at}: ${shown.stderr}`)
  return parse(shown.stdout, `${BASELINE} on ${branch}`)
}

/** Each `file rule` whose count in `a` is above its count in `b`, with both counts. */
function above(a: Counts, b: Counts) {
  const over: { file: string; rule: string; count: number; allowed: number }[] = []
  for (const [file, rules] of Object.entries(a))
    for (const [rule, count] of Object.entries(rules)) {
      const allowed = b[file]?.[rule] ?? 0
      if (count > allowed) over.push({ file, rule, count, allowed })
    }
  return over
}

const label = ({ file, rule }: { file: string; rule: string }) => (rule === ANY ? file : `${file} (${rule})`)

function listed(entries: string[]) {
  const shown = entries.slice(0, MAX_LISTED).join('; ')
  return entries.length > MAX_LISTED ? `${shown}; and ${entries.length - MAX_LISTED} more` : shown
}

/** The lines of every finding in a file and rule that grew: the new ones are among them. */
function where(findings: Finding[], { file, rule }: { file: string; rule: string }) {
  const lines = findings.filter(f => relative(f.file) === file && (f.rule ?? ANY) === rule && f.line).map(f => f.line)
  return lines.length ? `:${lines.join(',')}` : ''
}

/** The outcome of a ratchet item, held to the repo's baseline; any other item's outcome as it is. */
export async function ratchet(item: LoadedItem, asset: Asset, outcome: Outcome): Promise<Outcome> {
  if (!item.ratchet || outcome.state === 'error' || outcome.state === 'na' || outcome.state === 'manual') return outcome
  // a fail that names nothing can't be compared: it stays a fail
  if (outcome.state === 'fail' && !outcome.findings?.length) return outcome
  if (!asset.path) return { state: 'error', reason: 'prerequisite', evidence: `${item.key} is a ratchet: it needs the asset's local checkout (path)` }
  const root = expandHome(asset.path)
  try {
    const counts = countFindings(outcome.state === 'fail' ? (outcome.findings ?? []) : [])
    const recorded = (await readBaseline(root)).items[item.key] ?? {}
    const base = await defaultBranchBaseline(root)
    // the default branch's entry for this item holds the PR's; with none yet (the item is being adopted) the first may hold anything
    const before = base?.items[item.key]
    const grown = before ? above(recorded, before) : []
    if (grown.length)
      return {
        state: 'fail',
        evidence: `${BASELINE} grew against the default branch, which only a fix may shrink: ${listed(grown.map(g => `${label(g)} ${g.allowed} → ${g.count}`))}`,
      }
    const added = above(counts, recorded)
    if (added.length)
      return {
        state: 'fail',
        evidence: `${added.reduce((sum, a) => sum + a.count - a.allowed, 0)} new past the baseline: ${listed(added.map(a => `${label(a)}${where(outcome.findings ?? [], a)} ${a.count} (baseline ${a.allowed})`))}. ${outcome.evidence}`,
        findings: outcome.findings,
      }
    const slack = above(recorded, counts)
    if (slack.length)
      return {
        state: 'fail',
        evidence: `the baseline allows more than the code has, room a regression would use: tighten it with \`standards baseline\` (${listed(slack.map(s => `${label(s)} ${s.count} → ${s.allowed}`))})`,
      }
    const known = Object.values(counts).reduce((sum, rules) => sum + Object.values(rules).reduce((a, b) => a + b, 0), 0)
    return known
      ? { state: 'pass', evidence: `no finding past ${BASELINE}; ${known} known there to fix. ${outcome.evidence}` }
      : { state: 'pass', evidence: outcome.evidence }
  } catch (error) {
    if (error instanceof BaselineError) return { state: 'error', reason: 'prerequisite', evidence: error.message }
    throw error
  }
}

/** Records `findings` as the item's baseline in the checkout, sorted so a diff shows only what changed. */
export async function writeBaseline(root: string, key: string, findings: Finding[]) {
  const baseline = await readBaseline(root)
  const counts = countFindings(findings)
  const items = { ...baseline.items, [key]: counts }
  if (Object.keys(counts).length === 0) delete items[key]
  const byKey = <T>(record: Record<string, T>) => Object.entries(record).sort(([x], [y]) => x.localeCompare(y))
  const out = Object.fromEntries(
    byKey(items).map(([item, files]) => [item, Object.fromEntries(byKey(files).map(([file, rules]) => [file, Object.fromEntries(byKey(rules))]))]),
  )
  await Bun.write(join(root, BASELINE), `${JSON.stringify({ version: 1, items: out }, null, 2)}\n`)
}
