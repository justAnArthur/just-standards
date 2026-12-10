import { dirname, join, normalize } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { above, checkout, type Checkout, isOutcome } from 'just-standards/sdk/checkout'
import { listed } from 'just-standards/sdk/exec'
import { commandsOf, type Repo, shellLines, unresolved } from './commands.ts'

const DOCS = ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']
const PM = '(?:npm|pnpm|yarn|bun|npx|bunx|pnpx)'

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

/**
 * The doc's text with the files it imports (`@AGENTS.md`, Claude Code's import syntax), one level deep; `own` is the
 * root docs alone, whose commands are resolved (an imported file, like a toolkit's `.github/AGENTS.md`, is someone else's).
 */
async function docText(co: Checkout) {
  const found = DOCS.filter(path => co.files.includes(path))
  const parts: string[] = []
  const own: string[] = []
  for (const path of found) {
    const text = (await co.read(path)) ?? ''
    parts.push(text)
    own.push(text)
    for (const [, target] of text.matchAll(/(?:^|\s)@([\w./-]+\.md)\b/g)) {
      const imported = normalize(join(dirname(path), target as string))
      if (co.files.includes(imported) && !found.includes(imported)) parts.push((await co.read(imported)) ?? '')
    }
  }
  return { found, text: parts.join('\n'), own: own.join('\n') }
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
  const { found, text, own } = await docText(co)
  if (found.length === 0) return { state: 'fail', evidence: `no AGENTS.md or CLAUDE.md at the root of ${co.where}` }
  const code = codeOf(text)
  const shows = (pattern: RegExp) => code.some(line => pattern.test(line))

  const manifest = co.files.includes('package.json') ? JSON.parse((await co.read('package.json')) ?? '{}') : undefined
  const scripts: Record<string, string> = manifest?.scripts ?? {}
  const pm = LOCKFILES.find(([lockfile]) => co.files.some(path => lockfile.test(path)))?.[1] ?? 'npm'

  // a script is shown when the doc runs it through a package manager, or shows the command it runs
  const showsScript = (name: string) => {
    const command = commandOf(scripts[name] ?? '')
    return shows(new RegExp(`\\b${PM}\\b.*(\\s|^)${escape(name)}(\\s|$)`)) || (command !== '' && shows(new RegExp(escape(command))))
  }
  const missing: string[] = []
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
  // every command it names resolves: a script, a dependency, a file, a Makefile target, a system tool (none is run)
  const locked = LOCKFILES.find(([lockfile]) => co.files.some(path => lockfile.test(path)))?.[1] ?? (co.files.includes('package-lock.json') ? 'npm' : undefined)
  const repo = await repoOf(co, scripts, locked)
  const lines = shellLines(own)
  const wrong = [
    ...new Set(
      lines
        .flatMap(commandsOf)
        .map(words => unresolved(words, repo))
        .filter((why): why is string => !!why),
    ),
  ]
  const problems = [...(missing.length ? [`doesn't show how to ${missing.join(', ')}`] : []), ...wrong]
  if (problems.length > 0) return { state: 'fail', evidence: `${found.join(' + ')}: ${listed(problems, 6)}` }
  return {
    state: 'pass',
    evidence: `${found.join(' + ')} shows how to install, run, build, test and lint (the ones package.json has), and its ${lines.length} commands resolve to the repo's scripts and tools`,
  }
}

/** What the commands may name: the package.json files' scripts and dependencies, tracked files, Makefile targets. */
async function repoOf(co: Checkout, scripts: Record<string, string>, lockedWith: string | undefined): Promise<Repo> {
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
  const makefile = co.files.includes('Makefile') ? ((await co.read('Makefile')) ?? '') : ''
  const makeTargets = new Set([...makefile.matchAll(/^([\w.-]+)\s*:(?!=)/gm)].map(match => match[1] as string))
  return { scripts, allScripts, scriptBodies, dependencies, files: new Set(co.files), makeTargets, lockedWith }
}
