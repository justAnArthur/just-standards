#!/usr/bin/env -S bun --no-install --config=/dev/null --no-env-file --tsconfig-override=/dev/null
// The command is standards.sh beside this, which starts Bun away from the folder it is given in.
import '../core/env/started-in.ts'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  BASELINE,
  type Cell,
  type CellStatus,
  checkBusiness,
  inRun,
  commandBudgetFromEnv,
  capture,
  closeBrowser,
  notApplicable,
  runCheck,
  BypassError,
  scan,
  type ScanSelection,
  leftOutOf,
  selectItems,
  withBypass,
  MAX_SECONDS,
  within,
  scannable,
  tally,
  SelectionError,
  selectCells,
  writeBaseline,
} from '../core/checks/index.ts'
import {
  allowWorker,
  clone,
  ConfigError,
  expandHome,
  initWorkspace,
  Interval,
  BUNDLED_PACKS,
  loadPacks,
  type Journey,
  type LoadedItem,
  loadWorkspace,
  readSources,
  removeBusiness,
  resolveKey,
  removeWorker,
  type Result,
  setBusiness,
  setWorker,
  syncSources,
  type Workspace,
} from '../core/workspace/index.ts'
import {
  askFix,
  fix,
  fixPrompt,
  githubLogin,
  githubStatus,
  listRuns,
  mergePr,
  PromptError,
  prView,
  recheckLabeled,
  requireContext,
  reviewedStatus,
  reviewCommit,
  reviewRun,
  scanReport,
  serveMcp,
  specOf,
  syncRuns,
  transcriptOf,
} from '../core/fix/index.ts'
import {
  adoptionWarnings,
  checkSources,
  droppedWaivers,
  lockSavedPage,
  SourceError,
  importProblems,
  modelProblems,
  recipeProblems,
  strictProblems,
  taxonomyProblems,
} from '../core/catalog/index.ts'
import { CLOSED_SINCE } from '../core/judge/index.ts'
import { ghBin, killGroups, lines, refuseRepoCode, run, RunError } from '../core/shell/index.ts'
import {
  leaks,
  MAX_MINUTES,
  MAX_USD,
  readCases,
  renderReview,
  ReviewFailed,
  reviewPullRequest,
  runBench,
  type Scored,
  visible,
} from '../core/shortcuts/index.ts'
import { excludeHosts } from '../core/guard/index.ts'
import { env, secretFromEnv, secretVar, tokenVars } from '../core/env/index.ts'

const USAGE = `standards <command> [options]

  check [business…]                  run the checks and save the results
        --item <pack/item>…  --asset <id>  (--item again for several items)
        --repo-code skip|only            leave out the items that run the repo's own programs (its linter, tsc), or check
                                         those alone, which refuses to start with a GitHub or packages token in its environment
                                     (AI-judged items within STANDARDS_AI_RUN_USD, one budget for the whole command; no limit without it)
        --excluded-hosts <file>      ask nothing of these hosts, one domain a line, each with all under it: a check that would
                                     have to couldn't be measured (excluded), and nothing says which. For scan too
  baseline <business> <asset>        record the ratchet items' findings in the asset's .standards/baseline.json
        --item <pack/item>…          (default: every ratchet item the asset has)
  review-pr <owner/repo> <number>    review a pull request for shortcuts: finders quote the change, a refuter tries to
                                     disprove each. The change is never checked out, and the judges get no tools.
                                     Needs Claude Code ${CLOSED_SINCE} or later; a sign-in set only in its settings.json isn't used
        --path <checkout>            a local checkout of the repo (default: the current folder)
        --samples <n>                finder samples (default 3); with 1, the refuter alone can clear a blocking
                                     finding that more finders would have kept  --post (comment the review on the PR)  --json
        --max-usd <usd>              the most it may spend (default ${MAX_USD})  --timeout <minutes> (default ${MAX_MINUTES})
                                     exits 0 when nothing blocks the merge, 1 when a finding blocks it, 2 when it couldn't
                                     review or post: not an answer, so never read it as a pass
  review-pr bench <cases.yml>        run the review's benchmark of known shortcuts, --samples, --max-usd and --timeout for
                                     each pull request; --json: every review in full, a line as each ends.
                                     exits 1 below its bar or with a case not run, 2 when it couldn't run or was stopped
        --max-run-usd <usd>          required: the most the whole run may spend. A case starts only when what is spent,
                                     and --max-usd for it and for each review still running, fit in it. Claude Code checks
                                     a limit after each response, by its own estimate, not the bill: at worst the run ends
                                     over this by about one response of each judge then running (two reviews' judges), and
                                     of each judge stopped before it said its cost, which counts at its own limit
  status [business…]                 the saved state of every cell
  scan <url>                         every anonymous item on a URL, no workspace: results as they land, then a summary;
                                     --json: the v1 result contract (engine/contract/sample-result.md), --stream: results first,
                                     --screenshot <dir>: desktop.jpg and mobile.jpg of the page above the fold,
                                     --max-seconds <n>: the most it takes, screenshots included (they get 15 % of it); a check not finished by then
                                     couldn't be measured, and the whole result still comes within a few seconds
                                     (AI-judged items within STANDARDS_AI_RUN_USD, else STANDARDS_AI_DAILY_USD spent from STANDARDS_AI_LEDGER)
        --item <pack/item>…          only these items, with what decides their results; one that can't run is refused
        --interval daily|weekly|monthly…
                                     only the items re-checked this often; with --item, both. The result says what it
                                     covers ("coverage"), and joinResults (just-standards/report) joins several into one
        --without <pack/item>…       don't run these items of the scan, and ask nothing for them: each couldn't be measured,
                                     and says it was left out; one that isn't in the scan is refused
        --coverage                   say what the result covers for a full scan too: needed to join it with later ones
        --journey <dir>              after the checks, a model (claude) walks the site toward one task, a booking, a price
                                     or a way to make contact, and only reads it: up to $0.40 of the AI budget and four
                                     minutes; its pictures and steps go into <dir>. No result, count or exit code changes
        --owner-agreed               the site's owner agreed to the named items that need it: an intrusive probe
                                     (security/exposed-files), or an item for saved sites only
        --check-bypass               send the site's own firewall secret, read from STANDARDS_SECRET_CHECK_BYPASS, to the site
                                     (its host, with and without www., over HTTPS only) and to nobody else
  prompt <business> <asset> <item…>  the fix instructions for a worker
        --branch <name>              (default standards/<asset>-<first item>)
  sources                            read every source the items cite and compare with their pack's sources.lock.json
        --add                        write the sources not in the lock yet (changed ones stay as locked)
        --update                     write every new hash, accepting changed sources (after re-reading them)
        --pack <id>…                 only these packs (--pack again for several)
        --from-file <html> --url <u> lock one source a site blocks (a 202 bot challenge) from the page the owner saved in
                                     their own browser ("Save Page As", HTML only), with --add or --update and one --pack;
                                     <u> is the URL as the item cites it, #fragment included, and the file must be that page
  spec <business> <asset>            every standard the asset adopted, by category, with its recipe: a definition of done (Markdown)
        --severity must,should  --category seo,sharing
  fix <business> <asset> <item…>     a worker fixes the items in a new worktree and opens a PR; NDJSON
        --worker <id>  --interactive (permission questions on stdout, answers on stdin)
        --base <commit>  start from this commit (default: origin's default branch)
        --spent <usd>    what a check right before it cost: it counts in the worker's max_cost_usd
        --hand-over <folder>  push nothing: write each round's commits into <folder> as a git bundle, say so on stdout, and wait on
                         stdin for what became of them; needs --base, a commit that is there
        --dry-run        only say whether it could start: exits 1 with the reason if not, before anything is paid or opened
  runs [business…]                   the fix runs, newest first
  runs transcript <id>               everything Claude Code printed in a run
  runs sync [run…]                   read open PRs and check their previews; clean up after merged and closed ones;
                                     without runs, also re-check the std: labels of PRs merged and deployed since the last sync
  pr view <run>                      the run's pull request: state, checks, files, body
  pr merge <run>                     merge it, then sync the run
        --method merge|squash|rebase (default merge)
  validate                           load the workspace and every pack, hold every pack to the model and strict packs to the strict rules
        --warnings                   list the findings that are warnings: strict rules of packs not strict yet, fixtures of packs not verified
  packs                              every loaded pack: id, version, items, and where it came from
  packs sync                         clone or update the git pack sources listed in the workspace's packs.yml
  workspace                          the whole model as one JSON object: businesses, packs and their items, workers
  workspace init <dir>               make a workspace: businesses/, workers.yml with the presets, .gitignore
  worker set --json '<Worker>'       add a worker to workers.yml, or replace the one with its id
  worker remove <id>
  worker allow <id> <rule>           add a rule such as 'Bash(python3 -)' to the worker's allow list
  business set --json '<Business>'   write businesses/<id>.yml
  business remove <id>
  clone <business> <asset>           clone the asset's repo (or reuse a checkout) and set its path
        --into <dir>                 (default ~/Projects/<owner>/<name>)
  github status                      who gh is signed in as
  github login                       sign gh in through the browser
  review <run>                       the independent review of a run's diff, again (its worktree must still exist); NDJSON
  review <business> <asset> <item…>  the same of any commits in the asset's checkout; exits 2 without a verdict, 1 when it can't start
        --base <commit>  --head <commit>  --worker <id>  --max-usd <usd>
        --evidence <file>  JSON, by item: what its check said of the change
  mcp --run <id> [--role reviewer]   the MCP server of a run (stdio): finish, context and propose for its worker, review for its reviewer
  hook context --run <id>            the PreToolUse hook of a run: refuses edits, commits and PRs until its context note exists

  --workspace <dir>   default $STANDARDS_WORKSPACE, then the current directory
  --json              one JSON object per line (also when stdout is not a terminal)`

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    workspace: { type: 'string' },
    json: { type: 'boolean' },
    item: { type: 'string', multiple: true },
    'excluded-hosts': { type: 'string' },
    asset: { type: 'string' },
    branch: { type: 'string' },
    worker: { type: 'string' },
    interactive: { type: 'boolean' },
    run: { type: 'string' },
    role: { type: 'string' },
    into: { type: 'string' },
    method: { type: 'string' },
    severity: { type: 'string' },
    category: { type: 'string' },
    update: { type: 'boolean' },
    add: { type: 'boolean' },
    pack: { type: 'string', multiple: true },
    'from-file': { type: 'string' },
    url: { type: 'string' },
    warnings: { type: 'boolean' },
    path: { type: 'string' },
    samples: { type: 'string' },
    post: { type: 'boolean' },
    'max-usd': { type: 'string' },
    'max-run-usd': { type: 'string' },
    timeout: { type: 'string' },
    stream: { type: 'boolean' },
    screenshot: { type: 'string' },
    'max-seconds': { type: 'string' },
    interval: { type: 'string', multiple: true },
    without: { type: 'string', multiple: true },
    coverage: { type: 'boolean' },
    'owner-agreed': { type: 'boolean' },
    journey: { type: 'string' },
    'check-bypass': { type: 'boolean' },
    'repo-code': { type: 'string' },
    base: { type: 'string' },
    spent: { type: 'string' },
    'dry-run': { type: 'boolean' },
    'hand-over': { type: 'string' },
    head: { type: 'string' },
    evidence: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
})

/** Options of `scan` that no other command reads. */
const SCAN_ONLY = ['interval', 'without', 'coverage', 'owner-agreed', 'check-bypass', 'max-seconds', 'stream', 'screenshot', 'journey'] as const

const json = flags.json || !process.stdout.isTTY
const tty = process.stdout.isTTY
const paint = (code: number, text: string) => (tty ? `\x1b[${code}m${text}\x1b[0m` : text)
const GLYPH: Record<CellStatus['state'], string> = {
  pass: paint(32, '✓'),
  'pass-older': paint(32, 'v'),
  fail: paint(31, '✕'),
  error: paint(33, '!'),
  manual: paint(36, '?'),
  na: paint(90, '∅'),
  'pass-unreviewed': paint(33, 'u'),
  rejected: paint(31, 'r'),
  proposal: paint(36, 'p'),
  stale: paint(90, '◷'),
  unchecked: paint(90, '·'),
  waived: paint(90, '–'),
}

const line = (value: object) => console.log(JSON.stringify(value))
const short = (text: string, max = 110) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

function pick(ws: Workspace, ids: string[]) {
  if (ids.length === 0) return ws.businesses
  return ids.map(id => {
    const business = ws.businesses.find(b => b.id === id)
    if (!business) throw new ConfigError(`no business ${id} in ${ws.dir}/businesses`)
    return business
  })
}

/** What this command's AI judges cost, summed from the results that called one. */
const spend = { results: 0, usd: 0 }

function printResult(result: Result) {
  if (result.cost_usd) {
    spend.results++
    spend.usd += result.cost_usd
  }
  if (json) return line({ type: 'result', ...result })
  const glyph = GLYPH[result.state]
  console.log(`  ${glyph} ${result.asset.padEnd(10)} ${result.item.padEnd(28)} ${paint(90, short(result.evidence))}`)
}

/** Whether `check` takes a cell, by `--repo-code`. A run of the repo's programs alone never starts with a token they could read. */
function repoCodeOnly(): (cell: Cell) => boolean {
  const which = flags['repo-code']
  if (which === undefined) return () => true
  if (which !== 'skip' && which !== 'only') throw new RunError(`--repo-code takes skip or only, not ${which}`)
  const held = which === 'only' ? tokenVars() : []
  if (held.length) throw new RunError(`--repo-code only runs the repo's own programs, which could read ${held.join(', ')}: start it without`)
  return ({ item }) => runsRepoCode(item) === (which === 'only')
}

const runsRepoCode = ({ check }: LoadedItem) => check.kind === 'script' && !!check.runs_repo_code

/** Said once, on stderr, to a person who starts a checked repo's own programs beside a token: nothing is refused. */
function warnOfTokens(what: string, how: string) {
  const held = tokenVars()
  if (held.length) console.error(`warning: ${what} beside ${held.join(', ')}, which they can read. ${how}`)
}

/** Takes the hosts to leave alone from a file, before anything is asked: the list isn't in the command, which other users of the machine can read. */
async function leaveAlone(file: string) {
  if (!file) throw new RunError('--excluded-hosts needs a file')
  const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    throw new RunError(`--excluded-hosts can't be read (${error.code})`)
  })
  // no list at all is said by leaving the option out: an empty file is a list that went missing
  if (!text.trim()) throw new RunError('--excluded-hosts names a file without a host in it')
  try {
    excludeHosts(text.split('\n').map(line => line.trim()))
  } catch (error) {
    throw new RunError(`--excluded-hosts, by line: ${(error as Error).message}`)
  }
}

async function check(ws: Workspace, ids: string[]) {
  const taken = repoCodeOnly()
  const items = (flags.item ?? []).map(item => resolveKey(ws, item))
  // Every selection is made before anything runs. A business named on the command line must have what is asked for;
  // with none named, the ones that don't are skipped and said, unless none has it.
  const selections = pick(ws, ids).map(business => {
    try {
      return { business, cells: selectCells(business, ws, { items, asset: flags.asset }).filter(taken) }
    } catch (error) {
      if (!(error instanceof SelectionError)) throw error
      return { business, error }
    }
  })
  const missed = selections.flatMap(selection => (selection.error ? [selection.error] : []))
  if (missed.length && (ids.length > 0 || missed.length === selections.length)) throw missed[0]
  for (const error of missed) console.error(`skipped: ${error.message}`)
  if (flags['repo-code'] === undefined && selections.some(({ cells }) => cells?.some(({ item, asset }) => runsRepoCode(item) && asset.path)))
    warnOfTokens("the repo's own linter and tsc will run", 'Leave them out with --repo-code skip, or run them alone with --repo-code only.')
  // an item that runs the repo's programs without saying so is in neither step by mistake: here it ends in an error
  if (flags['repo-code'] === 'skip')
    refuseRepoCode(selections.flatMap(({ business }) => business.assets.flatMap(({ path }) => (path ? [expandHome(path)] : []))))
  // one for the whole command, however many businesses; undefined without STANDARDS_AI_RUN_USD
  const budget = commandBudgetFromEnv()
  // one run for the whole command: businesses that share a site read it once
  await inRun(async () => {
    for (const { business, cells } of selections) {
      if (!cells) continue
      if (!json) console.log(`\n${business.name} · ${cells.length} checks`)
      await checkBusiness(ws, business, cells, printResult, budget)
    }
  })
  // browser items share one Chromium; closed now rather than after its idle wait
  await closeBrowser()
  if (spend.results && !json) console.log(paint(90, `AI judges: ${spend.results} result${spend.results > 1 ? 's' : ''}, $${spend.usd.toFixed(4)}`))
}

/** Records what each ratchet item finds now as the asset's baseline; the check then fails only what is new. */
async function baseline(ws: Workspace, [businessId, assetId]: string[]) {
  if (!businessId || !assetId) throw new ConfigError('usage: standards baseline <business> <asset> [--item <pack/item>…]')
  const [business] = pick(ws, [businessId])
  const items = (flags.item ?? []).map(item => resolveKey(ws, item))
  const cells = selectCells(business!, ws, { items, asset: assetId }).filter(cell => cell.item.ratchet)
  if (cells.length === 0) throw new SelectionError(`no ratchet item applies to ${businessId}/${assetId}`)
  const path = cells[0]!.asset.path
  if (!path) throw new SelectionError(`${businessId}/${assetId} has no path: a baseline is written in the local checkout`)
  await inRun(async () => {
    for (const cell of cells) {
      const outcome =
        (await notApplicable(cell.item, cell.asset)) ?? (await runCheck({ business: business!, asset: cell.asset, item: cell.item, wsDir: ws.dir }))
      if (outcome.state === 'error') throw new RunError(`${cell.item.key} couldn't check: ${outcome.evidence}`)
      if (outcome.state === 'fail' && !outcome.findings?.length) throw new RunError(`${cell.item.key} failed without naming findings: ${outcome.evidence}`)
      const findings = outcome.state === 'fail' ? (outcome.findings ?? []) : []
      await writeBaseline(expandHome(path), cell.item.key, findings)
      console.log(`${cell.item.key}: ${findings.length} findings recorded in ${BASELINE}`)
    }
  })
}

async function status(ws: Workspace, ids: string[]) {
  for (const business of pick(ws, ids)) {
    const cells = await reviewedStatus(ws, business)
    if (json) {
      for (const cell of cells) line({ type: 'cell', business: business.id, ...cell })
      continue
    }
    // X of Y as the scan counts it (R11): met of met-or-not-met
    const { met, of } = tally(cells.map(cell => cell.state))
    console.log(`\n${business.name} · ${met} of ${of} met`)
    for (const cell of cells) {
      const note = cell.waiver ? `waived: ${cell.waiver.reason}` : (cell.result?.evidence ?? '')
      console.log(`  ${GLYPH[cell.state]} ${cell.asset.padEnd(10)} ${cell.item.padEnd(28)} ${paint(90, short(note))}`)
    }
  }
}

const readRecipe = async (dir: string) => {
  const file = Bun.file(join(dir, 'recipe.md'))
  return (await file.exists()) ? (await file.text()).trim() : undefined
}

/** What an app needs to draw the grid and its details: the config as loaded, each item with its recipe instead of its folder. */
async function model(ws: Workspace) {
  const packs = await Promise.all(
    [...ws.packs.values()].map(async ({ dir: _, entries, ...pack }) => ({
      ...pack,
      items: await Promise.all(entries.map(async ({ dir, ...item }) => ({ ...item, recipe: await readRecipe(dir) }))),
    })),
  )
  // Old keys of moved items, and the items that moved out of each pack: an app maps saved results and waivers with them.
  return {
    dir: ws.dir,
    businesses: ws.businesses,
    packs,
    workers: ws.workers,
    aliases: Object.fromEntries(ws.aliases),
    pack_aliases: Object.fromEntries(ws.packAliases),
    // the old keys of items merged into another: their waivers don't carry over
    merged: [...ws.packs.values()].flatMap(pack => pack.entries.flatMap(item => item.merged)).sort(),
  }
}

/** Set by a command that ends by itself on a signal (`stopSignal`), which the first one then only aborts. */
let stopping: AbortController | undefined
const stopSignal = () => (stopping = new AbortController()).signal

/**
 * A judge, a scanner or a git-lfs download runs in a process group of its own, which neither Ctrl-C nor a kill of this
 * command reaches: any command, on any of these, ends them before it goes. SIGHUP only for `scan` and `review-pr`: a
 * handler would undo `nohup`'s ignore, and a `fix` started that way goes on after its terminal closes.
 */
function endOnSignals(command: string | undefined) {
  for (const [signal, number] of [
    ['SIGINT', 2],
    ['SIGTERM', 15],
    ...(command === 'scan' || command === 'review-pr' ? ([['SIGHUP', 1]] as const) : []),
  ] as const)
    process.on(signal, () => {
      if (stopping && !stopping.signal.aborted) return stopping.abort(signal)
      // two signals are a fix's normal stop (a terminal's Ctrl-C and its runner's): the first one's stop goes on, and a check
      // under way in the re-check runs to its end
      if (stopping && command === 'fix') return
      killGroups()
      process.exit(128 + number)
    })
}

async function main() {
  const [command, ...rest] = positionals
  endOnSignals(command)
  if (flags.help || !command) return console.log(USAGE)
  const dir = flags.workspace ?? env().STANDARDS_WORKSPACE ?? process.cwd()

  // an option that does nothing here would leave its caller thinking it did
  const misplaced = command === 'scan' ? undefined : SCAN_ONLY.find(name => flags[name] !== undefined)
  if (misplaced) throw new RunError(`--${misplaced} is for standards scan, not standards ${command}`)
  if (flags['excluded-hosts'] !== undefined) {
    if (command !== 'scan' && command !== 'check') throw new RunError(`--excluded-hosts is for standards check and scan, not standards ${command}`)
    await leaveAlone(flags['excluded-hosts'])
  }
  if (flags['dry-run'] && command !== 'fix') throw new RunError(`--dry-run is for standards fix, not standards ${command}`)
  if (flags.spent !== undefined && command !== 'fix') throw new RunError(`--spent is for standards fix, not standards ${command}`)
  if (flags['hand-over'] !== undefined && command !== 'fix') throw new RunError(`--hand-over is for standards fix, not standards ${command}`)
  for (const name of ['head', 'evidence'] as const)
    if (flags[name] !== undefined && command !== 'review') throw new RunError(`--${name} is for standards review, not standards ${command}`)
  if (flags.base !== undefined && command !== 'fix' && command !== 'review')
    throw new RunError(`--base is for standards fix and review, not standards ${command}`)
  if (flags['repo-code'] !== undefined && command !== 'check') throw new RunError(`--repo-code is for standards check, not standards ${command}`)

  // These run without a loaded workspace: there may not be one yet, and the MCP server must start fast.
  if (command === 'mcp') {
    if (!flags.run) throw new RunError('usage: standards mcp --run <id> [--role fixer|reviewer]')
    const role = flags.role === 'reviewer' ? 'reviewer' : 'fixer'
    return serveMcp(dir, flags.run, lines(Bun.stdin.stream()), text => process.stdout.write(`${text}\n`), role)
  }
  // Claude Code's PreToolUse hook in a fix run: no edit, commit or PR before the context note.
  if (command === 'hook' && rest[0] === 'context') {
    if (!flags.run) throw new RunError('usage: standards hook context --run <id>')
    const verdict = await requireContext(dir, flags.run, await Bun.stdin.text())
    if (verdict.message) console.error(verdict.message)
    process.exit(verdict.code)
  }
  if (command === 'github') return github(rest[0])
  if (command === 'review-pr') process.exit(await reviewPr(rest))
  if (command === 'scan') {
    await scanUrl(rest[0])
    // a check the limit stopped may still hold a socket open: the result is out, so nothing is waited for
    if (flags['max-seconds'] !== undefined) process.exit(0)
    return
  }
  if (command === 'workspace' && rest[0] === 'init') {
    if (!rest[1]) throw new ConfigError('usage: standards workspace init <dir>')
    return line({ dir: await initWorkspace(rest[1]) })
  }

  // Before loading: a git source that was never cloned can't be loaded yet.
  if (command === 'packs' && rest[0] === 'sync') {
    const root = expandHome(dir)
    for (const synced of await syncSources(root, await readSources(root))) line(synced)
    return
  }

  const ws = await loadWorkspace(dir)

  if (command === 'packs') {
    for (const pack of ws.packs.values()) line({ id: pack.id, version: pack.version, source: pack.source, items: pack.entries.length, dir: pack.dir })
    return
  }

  if (command === 'check') return check(ws, rest)
  if (command === 'baseline') return baseline(ws, rest)
  if (command === 'status') return status(ws, rest)
  if (command === 'validate') {
    const items = [...ws.packs.values()].reduce((sum, pack) => sum + pack.entries.length, 0)
    const counts = `${ws.businesses.length} businesses, ${ws.workers.length} workers, ${ws.packs.size} packs, ${items} items`
    // A recipe that doesn't say when it is done, or when to hand off, sends a worker off to guess (packs/RECIPE.md).
    const recipes = await recipeProblems(ws)
    // A pack that imports another pack's files, or the engine's, can't live in its own repo (packs/README.md).
    const imports = await importProblems(ws)
    // A pass means a real solution only if junk fails: strict packs must hold to these, the rest are warned (packs/README.md).
    const findings = await strictProblems(ws)
    const taxonomy = taxonomyProblems(ws)
    // The model every pack follows: an area, a basis, where and how often an item runs (packs/README.md, "The model").
    const modelled = await modelProblems(ws)
    const model = modelled.filter(finding => finding.strict).map(finding => `${finding.item}: ${finding.problem}`)
    const modelWarned = modelled.filter(finding => !finding.strict)
    for (const warning of [...adoptionWarnings(ws), ...droppedWaivers(ws), ...(ws.shadowed ?? [])]) console.error(`warning: ${warning}`)
    const strict = findings.filter(finding => finding.strict).map(finding => `${finding.item}: ${finding.problem}`)
    const warned = findings.filter(finding => !finding.strict)
    const report = (title: string, problems: string[]) => (problems.length ? [`${problems.length} ${title}:`, ...problems.map(p => `  ${p}`)] : [])
    if (warned.length) {
      const items = new Set(warned.map(finding => finding.item)).size
      console.error(`warning: ${warned.length} strict-rule findings on ${items} items of packs not yet strict (standards validate --warnings lists them)`)
      if (flags.warnings) console.error(warned.map(finding => `  ${finding.item}: ${finding.problem}`).join('\n'))
    }
    if (modelWarned.length) {
      const items = new Set(modelWarned.map(finding => finding.item)).size
      console.error(
        `warning: ${modelWarned.length} model findings on ${items} items: fixtures of packs not verified yet, the deprecated applies_when.dependency (standards validate --warnings lists them)`,
      )
      if (flags.warnings) console.error(modelWarned.map(finding => `  ${finding.item}: ${finding.problem}`).join('\n'))
    }
    if (recipes.length + imports.length + strict.length + taxonomy.length + model.length === 0) return console.log(`${counts}: valid`)
    console.error(
      [
        counts,
        ...report("recipes don't follow packs/RECIPE.md", recipes),
        ...report('imports reach outside their pack', imports),
        ...report('items break the strict rules of their pack', strict),
        ...report('items contradict their own declaration or requires', taxonomy),
        ...report('packs and items break the model (packs/README.md)', model),
      ].join('\n'),
    )
    process.exit(1)
  }
  if (command === 'workspace') return console.log(JSON.stringify(await model(ws)))
  if (command === 'prompt') {
    const [businessId, assetId, ...items] = rest
    if (!businessId || !assetId || items.length === 0) throw new PromptError('usage: standards prompt <business> <asset> <item…>')
    const [business] = pick(ws, [businessId])
    const branch = flags.branch ?? `standards/${assetId}-${items[0]!.split('/')[1]}`
    return console.log(await fixPrompt(ws, business!, assetId, items, branch))
  }
  if (command === 'sources') {
    if (flags['from-file'] || flags.url) return sourceFromFile(ws)
    const changes = await checkSources(ws, { update: flags.update, add: flags.add, packs: flags.pack })
    for (const change of changes) {
      if (json) line(change)
      else if (change.state === 'blocked' && change.saved_at) {
        console.log(`blocked  ${change.url}  (${change.items.join(', ')}), kept from saved page dated ${change.saved_at.slice(0, 10)}`)
      } else if (change.state === 'changed' && change.saved_at) {
        console.log(
          `changed  ${change.url}  (${change.items.join(', ')}), locked from a saved page dated ${change.saved_at.slice(0, 10)}: the difference may come from how that page was saved`,
        )
      } else if (change.state !== 'same') console.log(`${change.state.padEnd(8)} ${change.url}  (${change.items.join(', ')})`)
    }
    const blocked = changes.filter(change => change.state === 'blocked' && !change.saved_at)
    if (!json && blocked.length && (flags.add || flags.update)) {
      console.error(
        `warning: ${blocked.length} sources answered with a bot challenge and stay as locked, or unlocked if new: open each in your browser, save the page (HTML only) and run standards sources --add --pack <id> --from-file <saved.html> --url <cited url>`,
      )
    }
    const wrote = flags.update ? '; locks updated' : flags.add ? '; new sources added to the locks' : ''
    if (!json) console.log(`${changes.length} sources, ${changes.filter(c => c.state !== 'same').length} new, changed or gone${wrote}`)
    return
  }
  if (command === 'spec') {
    const [businessId, assetId] = rest
    if (!businessId || !assetId) throw new PromptError('usage: standards spec <business> <asset> [--severity must,should] [--category seo,…]')
    const [business] = pick(ws, [businessId])
    const list = (value?: string) =>
      value
        ?.split(',')
        .map(part => part.trim())
        .filter(Boolean)
    return console.log(await specOf(ws, business!, assetId, { severities: list(flags.severity), categories: list(flags.category) }))
  }
  if (command === 'fix') return runFix(ws, rest)
  if (command === 'runs') return runs(ws, rest)
  if (command === 'pr') return pr(ws, rest)
  if (command === 'review') {
    if (rest.length > 1) return reviewOfCommit(ws, rest)
    if (!rest[0] || flags.base || flags.head || flags.evidence || flags['max-usd']) throw new RunError(REVIEW_USAGE)
    return line(await reviewRun(ws, rest[0], { worker: flags.worker, emit: line }))
  }
  if (command === 'worker') return worker(ws, rest)
  if (command === 'business') return business(ws, rest)
  if (command === 'clone') {
    const [businessId, assetId] = rest
    if (!businessId || !assetId) throw new ConfigError('usage: standards clone <business> <asset> [--into <dir>]')
    return line({ path: await clone(ws, businessId, assetId, flags.into) })
  }
  throw new ConfigError(`unknown command ${command}\n\n${USAGE}`)
}

const REVIEW_USAGE =
  'usage: standards review <run> [--worker <id>], or <business> <asset> <item…> --base <commit> --head <commit> --worker <id> --max-usd <usd>'
const COMMIT = /^[0-9a-f]{40}$/

function evidenceOf(said: unknown): Record<string, string> {
  if (!said || typeof said !== 'object' || Array.isArray(said) || Object.values(said).some(text => typeof text !== 'string'))
    throw new RunError('--evidence takes a JSON object: by item, what its check said')
  return said as Record<string, string>
}

/** Ends the process: 0 with a verdict, 2 without. */
async function reviewOfCommit(ws: Workspace, [businessId, assetId, ...items]: string[]): Promise<never> {
  const { base, head, worker } = flags
  const max_usd = Number(flags['max-usd'])
  if (!businessId || !assetId || !items.length || !worker || !COMMIT.test(base ?? '') || !COMMIT.test(head ?? '') || !(max_usd > 0 && Number.isFinite(max_usd)))
    throw new RunError(REVIEW_USAGE)
  const [business] = pick(ws, [businessId])
  const evidence = flags.evidence
    ? evidenceOf(
        await Bun.file(flags.evidence)
          .json()
          .catch(() => undefined),
      )
    : undefined
  const review = await reviewCommit(ws, business!, assetId, items, { worker, base: base!, head: head!, max_usd, evidence, signal: stopSignal(), emit: line })
  line({ type: 'review', review })
  process.exit(review.verdict === 'error' ? 2 : 0)
}

async function runFix(ws: Workspace, [businessId, assetId, ...items]: string[]) {
  if (!businessId || !assetId || items.length === 0 || !flags.worker) {
    throw new RunError('usage: standards fix <business> <asset> <item…> --worker <id> [--interactive]')
  }
  if (flags.base !== undefined && !COMMIT.test(flags.base)) throw new RunError(`--base takes a whole commit, not ${flags.base}`)
  if (flags.spent !== undefined && !/^\d+(\.\d+)?$/.test(flags.spent)) throw new RunError(`--spent takes an amount in USD, not ${flags.spent}`)
  const [business] = pick(ws, [businessId])
  if (flags['dry-run']) return askFix(ws, business!, assetId, items, flags.worker)
  warnOfTokens("the repo's own scripts will run", 'Start the fix without it: Claude Code and gh use your sign-in.')
  const record = await fix(ws, business!, assetId, items, {
    worker: flags.worker,
    interactive: flags.interactive,
    input: flags.interactive || flags['hand-over'] ? lines(Bun.stdin.stream()) : undefined,
    ...(flags['hand-over'] ? { handOver: { folder: resolve(flags['hand-over']) } } : {}),
    signal: stopSignal(),
    ...(flags.base ? { base: flags.base } : {}),
    ...(flags.spent ? { beforeUsd: Number(flags.spent) } : {}),
    emit: line,
  })
  // stdin may still be open, and would keep the process alive.
  process.exit(record.state === 'done' ? 0 : 1)
}

async function runs(ws: Workspace, [sub, ...rest]: string[]) {
  if (sub === 'transcript') {
    if (!rest[0]) throw new RunError('usage: standards runs transcript <id>')
    return process.stdout.write(await transcriptOf(ws, rest[0]).text())
  }
  const records = sub === 'sync' ? await syncRuns(ws, rest) : await listRuns(ws, sub ? [sub, ...rest] : [])
  for (const record of records) line(record)
  // A full sync also checks again what labeled PRs changed, once they are deployed.
  if (sub === 'sync' && rest.length === 0) for (const recheck of await recheckLabeled(ws)) line(recheck)
}

async function pr(ws: Workspace, [sub, id]: string[]) {
  if (sub === 'view' && id) return line(await prView(ws, id))
  if (sub === 'merge' && id) return line(await mergePr(ws, id, flags.method))
  throw new RunError('usage: standards pr view <run> | pr merge <run> [--method merge|squash|rebase]')
}

// `--json` is the output flag, so the object after it arrives as a positional.
async function worker(ws: Workspace, [sub, ...args]: string[]) {
  if (sub === 'set') return line(await setWorker(ws, args[0]))
  if (sub === 'remove' && args[0]) return removeWorker(ws, args[0])
  if (sub === 'allow' && args[0] && args[1]) return line(await allowWorker(ws, args[0], args[1]))
  throw new ConfigError("usage: standards worker set --json '<Worker>' | worker remove <id> | worker allow <id> <rule>")
}

async function business(ws: Workspace, [sub, arg]: string[]) {
  if (sub === 'set') return line(await setBusiness(ws, arg))
  if (sub === 'remove' && arg) return removeBusiness(ws, arg)
  throw new ConfigError("usage: standards business set --json '<Business>' | business remove <id>")
}

/** `review-pr` and its benchmark, as an exit code: 1 is an answer (it blocks, or is below the bar), 2 is none. */
async function reviewPr([first, second]: string[]): Promise<0 | 1 | 2> {
  const signal = stopSignal()
  try {
    const options = {
      samples: numberFlag('samples', n => Number.isInteger(n) && n >= 1 && n <= 4, 'is 1 to 4'),
      maxUsd: numberFlag('max-usd', n => n > 0, 'is an amount over 0'),
      timeoutMs: numberFlag('timeout', n => n > 0 && n <= 24 * 60, 'is minutes, over 0 and up to a day', 60_000),
      signal,
    }
    const maxRunUsd = numberFlag('max-run-usd', n => n > 0, 'is an amount over 0')
    if (first !== 'bench' && maxRunUsd !== undefined) throw new RunError('--max-run-usd is for review-pr bench: one review has --max-usd')
    const passed = first === 'bench' ? await bench(second, maxRunUsd, options) : await reviewOne(first, second, options)
    return passed ? 0 : 1
  } catch (error) {
    console.error(error instanceof RunError ? error.message : error)
    if (error instanceof ReviewFailed && error.cost_usd) console.error(`spent ${spentOf(error)}`)
    return 2
  }
}

/** A cost, and how much of it is only the most it could be. */
const spentOf = ({ cost_usd, unreported_usd }: { cost_usd: number; unreported_usd: number }) =>
  `$${cost_usd.toFixed(2)}${unreported_usd ? `, of which up to $${unreported_usd.toFixed(2)} by judges that never said` : ''}`

type ReviewFlags = Omit<Parameters<typeof reviewPullRequest>[2], 'checkout'>

/** One pull request's review, printed and, with --post, commented on it: whether the merge may go on. */
async function reviewOne(repo: string | undefined, number: string | undefined, options: ReviewFlags) {
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !number || !/^\d+$/.test(number))
    throw new RunError(
      'usage: standards review-pr <owner/repo> <number> [--path <checkout>] [--samples <n>] [--max-usd <usd>] [--timeout <minutes>] [--post] [--json]',
    )
  const review = await reviewPullRequest(repo, Number(number), { ...options, checkout: expandHome(flags.path ?? process.cwd()) })
  const report = renderReview(review)
  if (flags.json) line(review)
  else console.log(report)
  if (flags.post) {
    const secrets = leaks(review)
    if (secrets.length)
      throw new RunError(`not posted: the review holds what looks like a secret (${secrets.join(', ')}). Read it here, and rotate the secret if it is real`)
    const temp = await mkdtemp(join(tmpdir(), 'standards-review-'))
    try {
      await Bun.write(join(temp, 'review.md'), report)
      const posted = await run([ghBin(), 'pr', 'comment', number, '--repo', repo, '--body-file', join(temp, 'review.md')])
      if (!posted.ok) throw new RunError(`gh pr comment: ${posted.stderr}`)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }
  return !review.blocking
}

/** A number given as a flag, times `unit`; undefined when it isn't given. */
function numberFlag(name: 'samples' | 'max-usd' | 'max-run-usd' | 'timeout', valid: (n: number) => boolean, rule: string, unit = 1) {
  const given = flags[name]
  if (given === undefined) return undefined
  const n = given.trim() === '' ? NaN : Number(given)
  if (!valid(n)) throw new RunError(`--${name} ${rule}`)
  return n * unit
}

async function bench(file: string | undefined, maxRunUsd: number | undefined, options: ReviewFlags) {
  if (!file || maxRunUsd === undefined)
    throw new RunError('usage: standards review-pr bench <cases.yml> --max-run-usd <usd> [--samples <n>] [--max-usd <usd>] [--timeout <minutes>] [--json]')
  const cases = await readCases(expandHome(file))
  const onScored = (s: Scored) =>
    json
      ? line({ type: 'case', ...s })
      : console.log(
          visible(
            [
              `${s.case.repo}#${s.case.pr}  ${spentOf(s)}${s.error ? `  ${s.notRun ? '' : "couldn't review: "}${s.error}` : ''}`,
              ...s.found.map(f => `  ✓ ${f.must ? 'must ' : ''}${f.note} (${f.by})`),
              ...s.missed.flatMap(m => [
                `  ✗ ${m.must ? 'must ' : ''}${m.note}${m.refuted ? ` (refuted ${m.refuted})` : ''}`,
                ...(m.unchecked ? [`    ? claimed but unchecked, so not found: ${m.unchecked}`] : []),
              ]),
              ...s.falseBlocking.map(f => `  ! blocks a clean PR: ${f}`),
            ].join('\n'),
          ),
        )
  const { scored: _, ...summary } = await runBench(cases, { ...options, maxRunUsd, onScored })
  const { must, found, falseBlocking, errors, notRun, passed } = summary
  if (json) line({ type: 'summary', ...summary })
  else
    console.log(
      `\nmust found ${must.found}/${must.of}, all found ${found.found}/${found.of}, false blocking ${falseBlocking}, couldn't review ${errors}, not run ${notRun}, ${spentOf(summary)}: ${passed ? 'passed' : 'not passed'}`,
    )
  if (summary.stopped) throw new RunError('the benchmark was stopped')
  return passed
}

/** The share of the time limit the screenshots may take: what is left is for the checks, also when the browser hangs. */
const SHOTS_SHARE = 0.15

/** One line of what the walk found; `stopped` alone is a finding. */
function journeyLine(journey: Journey) {
  const said = journey.state === 'reached' || journey.state === 'stopped' ? journey.proof.kind : journey.reason
  return `journey${journey.task ? ` (${journey.task})` : ''}: ${journey.state.replace('_', ' ')} (${said})`
}

/** `--max-seconds`, counted from the start of the process; undefined without one. */
function scanLimit() {
  const given = flags['max-seconds']
  if (given === undefined) return undefined
  const seconds = Number(given)
  if (!given.trim() || !(seconds > 0 && seconds <= MAX_SECONDS))
    throw new RunError(`--max-seconds needs a number of seconds over 0, at most ${MAX_SECONDS}, not "${given}"`)
  const left = () => Math.max(0, seconds * 1000 - performance.now())
  const controller = new AbortController()
  const { promise: up, resolve } = Promise.withResolvers<void>()
  // the command exits by itself once it has printed: this timer needn't be cleared
  setTimeout(() => {
    controller.abort()
    resolve()
  }, left())
  return { left, up, shots: () => AbortSignal.any([controller.signal, AbortSignal.timeout(Math.min(left(), seconds * 1000 * SHOTS_SHARE))]) }
}

/** `--item`, `--interval` and `--owner-agreed`. */
function scanSelection(): ScanSelection {
  const intervals = flags.interval?.map(given => {
    const interval = Interval.safeParse(given)
    if (!interval.success) throw new RunError(`--interval is ${Interval.options.join(', ')}, not "${given}"`)
    return interval.data
  })
  return { ...(flags.item ? { items: flags.item } : {}), ...(intervals ? { intervals } : {}), ownerAgreed: flags['owner-agreed'] }
}

/** The name of the secret `--check-bypass` sends, as an asset's `check_bypass` would name it. */
const BYPASS = 'check-bypass'

/** The site's firewall secret, from the environment only: an argument is there for every user of the machine to read. */
function scanBypass() {
  if (!flags['check-bypass']) return undefined
  const secret = secretFromEnv(BYPASS)
  if (!secret) throw new RunError(`--check-bypass reads the site's secret from ${secretVar(BYPASS)}, which isn't set`)
  return secret
}

/**
 * The anonymous scan of a URL, or of some of its items. With --json (or when stdout isn't a terminal): the v1 result contract, one JSON object
 * (engine/contract/sample-result.md); --stream puts each engine result on a line of its own first, as it lands. Otherwise
 * each result as it lands, then "X of Y met" and what needs a person.
 */
async function scanUrl(url: string | undefined) {
  if (!url)
    throw new RunError(
      'usage: standards scan <url> [--json] [--stream] [--screenshot <dir>] [--max-seconds <n>] [--item <pack/item>…] [--interval <interval>…] [--without <pack/item>…] [--excluded-hosts <file>] [--owner-agreed] [--check-bypass] [--journey <dir>]',
    )
  if (flags.journey === '') throw new RunError('--journey needs a folder')
  const selection = scanSelection()
  const bypass = scanBypass()
  const packs = await loadPacks([BUNDLED_PACKS])
  // said before anything is asked of the site or of its name
  leftOutOf(selectItems(packs, selection), flags.without)
  const limit = scanLimit()
  // a URL that can't be scanned (not http(s), a private address) is the caller's error, said plainly
  await (limit ? within(limit.up, url) : scannable(url)).catch(error => {
    throw new RunError((error as Error).message)
  })
  if (!json) console.log(`\n${url}`)
  const onResult = json ? (flags.stream ? (result: Result) => line({ type: 'result', ...result }) : undefined) : printResult
  try {
    // the screenshots first, in two page loads of their own (the scan's checks load the page again). One that can't be
    // taken is said on stderr, never in the result: the result contract carries no picture, and a scan without one is
    // still the scan
    if (flags.screenshot !== undefined) {
      if (!flags.screenshot) throw new RunError('--screenshot needs a folder')
      await mkdir(flags.screenshot, { recursive: true })
      const signal = limit?.shots()
      for (const viewport of ['desktop', 'mobile'] as const) {
        const path = join(flags.screenshot, `${viewport}.jpg`)
        const shot = await withBypass(url, bypass, () => capture(url, viewport, path, signal))
        if (!shot.written) console.error(`no ${viewport} screenshot: ${shot.reason}`)
      }
    }
    const summary = await scan(url, {
      packs,
      ...selection,
      bypass,
      coverage: flags.coverage,
      without: flags.without,
      ...(flags.journey ? { journey: { dir: flags.journey } } : {}),
      ...(onResult ? { onResult } : {}),
      ...(limit ? { maxSeconds: limit.left() / 1000 } : {}),
    })
    if (json) return console.log(JSON.stringify(await scanReport(summary, packs)))
    const { met, of, manual, error } = summary.tally
    console.log(`\n${met} of ${of} met${manual ? ` · ${manual} need a manual review` : ''}${error ? ` · ${error} couldn't be measured` : ''}`)
    if (summary.unfinished.length)
      console.log(paint(33, `the scan's time ran out: ${summary.unfinished.length} checks unfinished (${summary.unfinished.join(', ')})`))
    if (summary.paused.length) console.log(paint(33, `AI checks paused: ${summary.paused.length} (${summary.paused.join(', ')})`))
    if (summary.left_out.length) console.log(paint(90, `left out on purpose: ${summary.left_out.length} (${summary.left_out.join(', ')})`))
    for (const entry of summary.manual) console.log(`  ${GLYPH.manual} ${entry.item.padEnd(28)} ${paint(90, short(entry.look_at.join('; ')))}`)
    if (summary.jurisdiction) console.log(paint(90, `jurisdiction: ${summary.jurisdiction.evidence}`))
    if (summary.journey) console.log(paint(90, journeyLine(summary.journey)))
  } finally {
    await closeBrowser()
  }
}

async function github(sub: string | undefined) {
  if (sub === 'status') return line(await githubStatus())
  if (sub === 'login') process.exit(await githubLogin())
  throw new RunError('usage: standards github status | github login')
}

/** `standards sources --from-file <html> --url <url>`: one blocked source, locked from the page the owner saved. */
async function sourceFromFile(ws: Workspace) {
  const file = flags['from-file']
  const url = flags.url
  const usage = 'usage: standards sources --add|--update --pack <id> --from-file <saved.html> --url <cited url>'
  if (!file || !url || flags.pack?.length !== 1 || !(flags.add || flags.update)) throw new SourceError(usage)
  const change = await lockSavedPage(ws, { pack: flags.pack[0]!, url, file: expandHome(file), update: flags.update })
  if (json) return line(change)
  const dated = change.saved_at!.slice(0, 10)
  if (change.state === 'new') return console.log(`locked   ${url}  (${change.items.join(', ')}) from the page saved ${dated}`)
  if (change.state === 'changed' && flags.update) return console.log(`updated  ${url}  (${change.items.join(', ')}) from the page saved ${dated}`)
  if (change.state === 'changed') {
    return console.log(`changed  ${url}  (${change.items.join(', ')}): the saved page differs from the lock, which stays; --update after re-reading it`)
  }
  console.log(`same     ${url}  (${change.items.join(', ')})`)
}

main().catch(error => {
  if (!(
    error instanceof ConfigError ||
    error instanceof SourceError ||
    error instanceof PromptError ||
    error instanceof RunError ||
    error instanceof SelectionError ||
    error instanceof BypassError
  ))
    throw error
  console.error(error.message)
  process.exit(1)
})
