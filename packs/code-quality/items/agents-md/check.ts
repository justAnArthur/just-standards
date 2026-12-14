import { dirname, join, normalize } from 'node:path'
import { type Context, type Outcome, run } from 'just-standards/sdk'
import { above, checkout, type Checkout, isOutcome, trackedAbove } from 'just-standards/sdk/checkout'
import { listed } from 'just-standards/sdk/exec'
import { commandsOf, type Repo, shellLines, unresolved } from './commands.ts'

const DOCS = ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']
const PM = '(?:npm|pnpm|yarn|bun|npx|bunx|pnpx)'

/** Whether `text` names `name` as a whole path or package: `apps/web` is not named by `apps/web-admin`. */
const namesPath = (text: string, name: string) => new RegExp(`(?<![\\w@-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(text)

/** What an agent must be told how to do, and the package.json scripts that do it. */
const TASKS: { task: string; scripts: RegExp; words: RegExp }[] = [
  { task: 'run', scripts: /^(dev|start|serve|preview)(:.*)?$/, words: /\b(dev|start|serve|run)\b/ },
  { task: 'build', scripts: /^build(:.*)?$/, words: /\bbuild\b/ },
  { task: 'test', scripts: /^test(:.*)?$/, words: /\btest\b/ },
  { task: 'lint', scripts: /^(lint|check|typecheck|format)(:.*)?$/, words: /\b(lint|check|typecheck|clippy|ruff|eslint|biome)\b/ },
]
const LOCKFILES: [RegExp, string][] = [
  [/^bun\.lockb?$/, 'bun'],
  [/^pnpm-lock\.yaml$/, 'pnpm'],
  [/^yarn\.lock$/, 'yarn'],
]
const INSTALL = new RegExp(
  `\\b${PM}\\s+(install|i|ci)\\b|\\b(pip|uv|poetry|bundle|cargo|go|composer|mvn|gradle)\\b.*\\b(install|sync|build|mod download|fetch)\\b`,
)

/** The lockfiles that say which package manager a repo uses, by exact name. */
const LOCKFILE_NAMES = ['bun.lock', 'bun.lockb', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json']

/**
 * The instruction files that apply to the checkout: its own at its root, else (a monorepo app) the nearest tracked ones
 * above it, as agents.md says ("the closest AGENTS.md to the edited file wins"). `up` is the path from the checkout to
 * their folder (`../../`), empty for its own.
 */
async function docsOf(co: Checkout) {
  const own = DOCS.filter(path => co.files.includes(path))
  if (own.length > 0) return { found: own, up: '' }
  const tracked = await trackedAbove(co, DOCS)
  const up = tracked[0]?.match(/^(?:\.\.\/)+/)?.[0] ?? ''
  return { found: tracked.filter(path => path.startsWith(up) && !path.slice(up.length).startsWith('../')), up }
}

/**
 * The docs' text with the files they import (`@AGENTS.md`, Claude Code's import syntax), one level deep; `own` is the
 * docs alone, whose commands are resolved (an imported file, like a toolkit's `.github/AGENTS.md`, is someone else's).
 */
async function docText(co: Checkout, found: string[]) {
  const parts: string[] = []
  const own: string[] = []
  const isTracked = async (path: string) =>
    co.files.includes(path) || (path.startsWith('../') && (await trackedAbove(co, [path.replace(/^(\.\.\/)+/, '')])).includes(path))
  for (const path of found) {
    const text = (await co.read(path)) ?? ''
    parts.push(text)
    own.push(text)
    for (const [, target] of text.matchAll(/(?:^|\s)@([\w./-]+\.md)\b/g)) {
      const imported = normalize(join(dirname(path), target as string))
      if (!found.includes(imported) && (await isTracked(imported))) parts.push((await co.read(imported)) ?? '')
    }
  }
  return { text: parts.join('\n'), own: own.join('\n') }
}

/** Where the checkout sits from the docs' folder `up` (`apps/www`), from git's prefix of the checkout's folder. */
async function appPathFrom(co: Checkout, up: string) {
  const prefix = await run(['git', 'rev-parse', '--show-prefix'], co.where)
  const parts = prefix.ok ? prefix.stdout.trim().split('/').filter(Boolean) : []
  return parts.slice(parts.length - up.split('../').length + 1).join('/')
}

/** Code the doc shows: fenced blocks and inline code spans, one entry per line. */
const codeOf = (markdown: string) => [
  ...[...markdown.matchAll(/^(```|~~~)[^\n]*\n([\s\S]*?)^\1/gm)].flatMap(match => (match[2] as string).split('\n')),
  ...[...markdown.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').matchAll(/`([^`\n]+)`/g)].map(match => match[1] as string),
]

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A script's command without its env prefix: `cross-env NODE_OPTIONS=… next build` → `next build`. */
const commandOf = (body: string) =>
  body
    .split('&&')[0]!
    .replace(/^\s*(cross-env\s+)?([A-Z_][A-Z0-9_]*=("[^"]*"|\S*)\s+)*/, '')
    .trim()

export default async function agentsMd(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const { found, up } = await docsOf(co)
  if (found.length === 0) return { state: 'fail', evidence: `no AGENTS.md or CLAUDE.md at the root of ${co.where} (nor above it, up to the repo's root)` }
  const { text, own } = await docText(co, found)
  const shown = found.map(path => path.replace(/^(\.\.\/)+/, ''))
  const code = codeOf(text)
  const shows = (pattern: RegExp) => code.some(line => pattern.test(line))

  const manifest = co.files.includes('package.json') ? JSON.parse((await co.read('package.json')) ?? '{}') : undefined
  const scripts: Record<string, string> = manifest?.scripts ?? {}
  // a monorepo app's lockfile sits at the workspace root, above its folder
  const lockfiles = [...co.files.filter(path => LOCKFILE_NAMES.includes(path)), ...(await trackedAbove(co, LOCKFILE_NAMES))]
  const lockName = (path: string) => path.replace(/^(\.\.\/)+/, '')
  const locked =
    LOCKFILES.find(([lockfile]) => lockfiles.some(path => lockfile.test(lockName(path))))?.[1] ??
    (lockfiles.some(path => lockName(path) === 'package-lock.json') ? 'npm' : undefined)
  const pm = locked ?? 'npm'

  // a script is shown when the doc runs it through a package manager, or shows the command it runs
  const showsScript = (name: string) => {
    const command = commandOf(scripts[name] ?? '')
    return shows(new RegExp(`\\b${PM}\\b.*(\\s|^)${escape(name)}(\\s|$)`)) || (command !== '' && shows(new RegExp(escape(command))))
  }
  const missing: string[] = []
  const problems: string[] = []
  if (!shows(INSTALL)) missing.push(manifest ? `install (\`${pm} install\`)` : 'install')
  for (const { task, scripts: names, words } of TASKS) {
    if (!manifest) {
      if (!shows(words)) missing.push(task)
      continue
    }
    // a task package.json has no script for has nothing to show
    const own = Object.keys(scripts).filter(name => names.test(name))
    if (own.length > 0 && !own.some(showsScript)) missing.push(`${task} (\`${pm} run ${own[0]}\`)`)
  }
  // docs above a monorepo app give its instructions only when they name it: its folder or its package's name
  if (up) {
    const app = await appPathFrom(co, up)
    const names = [app, manifest?.name].filter((name): name is string => !!name)
    if (!names.some(name => namesPath(text, name)))
      problems.push(
        `${shown.join(' + ')} above the app doesn't mention ${names.map(name => `\`${name}\``).join(' or ')}: it gives no instructions for this app`,
      )
  }
  // every command it names resolves: a script, a dependency, a file, a Makefile target, a system tool (none is run)
  const repo = await repoOf(co, scripts, locked, up)
  const lines = shellLines(own)
  const wrong = [
    ...new Set(
      lines
        .flatMap(commandsOf)
        .map(words => unresolved(words, repo))
        .filter((why): why is string => !!why),
    ),
  ]
  problems.unshift(...(missing.length ? [`doesn't show how to ${missing.join(', ')}`] : []))
  problems.push(...wrong)
  const where = up
    ? `${shown.join(' + ')} (the nearest, ${up.split('../').length - 1 === 1 ? 'a folder' : `${up.split('../').length - 1} folders`} above the app)`
    : found.join(' + ')
  if (problems.length > 0) return { state: 'fail', evidence: `${where}: ${listed(problems, 6)}` }
  return {
    state: 'pass',
    evidence: `${where} shows how to install, run, build, test and lint (the ones package.json has), and its ${lines.length} commands resolve to the repo's scripts and tools`,
  }
}

/** What the commands may name: the package.json files' scripts and dependencies, tracked files, Makefile targets. */
async function repoOf(co: Checkout, scripts: Record<string, string>, lockedWith: string | undefined, up: string): Promise<Repo> {
  const allScripts = new Set(Object.keys(scripts))
  const scriptBodies = Object.values(scripts)
  const dependencies = new Set<string>()
  // an app in a monorepo: the root's package.json too, whose scripts `pnpm -w <script>` and `--filter` run
  const own = co.files.filter(file => /(^|\/)package\.json$/.test(file) && !file.includes('node_modules/'))
  const upper = await above(co, ['package.json'])
  for (const path of [...own, ...upper]) {
    try {
      const text = own.includes(path) ? await co.read(path) : await Bun.file(join(co.where, path)).text()
      const m = JSON.parse(text ?? '{}') as { scripts?: Record<string, string>; dependencies?: object; devDependencies?: object }
      for (const [name, body] of Object.entries(m.scripts ?? {})) {
        allScripts.add(name)
        scriptBodies.push(body)
      }
      for (const name of Object.keys({ ...m.dependencies, ...m.devDependencies })) dependencies.add(name)
    } catch {
      // a manifest that doesn't parse names nothing
    }
  }
  // docs above the app name files and Makefile targets from their own folder, and run its package.json's scripts
  const files = new Set(co.files)
  let makefile = co.files.includes('Makefile') ? ((await co.read('Makefile')) ?? '') : ''
  let rootScripts = scripts
  if (up) {
    const listedUp = await run(['git', 'ls-files'], join(co.where, up))
    for (const file of listedUp.ok ? listedUp.stdout.split('\n').filter(Boolean) : []) files.add(file)
    if (files.has('Makefile')) makefile = (await co.read(`${up}Makefile`)) ?? makefile
    try {
      const root = JSON.parse((await co.read(`${up}package.json`)) ?? '{}') as { scripts?: Record<string, string> }
      rootScripts = { ...scripts, ...root.scripts }
    } catch {
      // a manifest that doesn't parse names nothing
    }
  }
  const makeTargets = new Set([...makefile.matchAll(/^([\w.-]+)\s*:(?!=)/gm)].map(match => match[1] as string))
  return { scripts: rootScripts, allScripts, scriptBodies, dependencies, files, makeTargets, lockedWith }
}
