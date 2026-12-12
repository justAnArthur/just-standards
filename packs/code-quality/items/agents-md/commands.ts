// The commands an AGENTS.md names, resolved against the repo without running any: a package manager's script must be
// in a package.json, a program must be a dependency, a tracked file, a Makefile target or a common system tool.

const PMS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const RUNNERS = new Set(['npx', 'bunx', 'pnpx'])
/** Each package manager's own subcommands: not scripts. */
const BUILTIN: Record<string, Set<string>> = {
  npm: new Set([
    'install',
    'i',
    'ci',
    'add',
    'uninstall',
    'exec',
    'init',
    'publish',
    'audit',
    'outdated',
    'update',
    'ls',
    'link',
    'pack',
    'version',
    'why',
    'explain',
    'view',
    'config',
    'cache',
    'login',
    'whoami',
  ]),
  pnpm: new Set([
    'install',
    'i',
    'add',
    'remove',
    'rm',
    'update',
    'up',
    'exec',
    'dlx',
    'create',
    'store',
    'why',
    'list',
    'ls',
    'outdated',
    'publish',
    'audit',
    'link',
    'import',
    'prune',
    'rebuild',
    'approve-builds',
    'self-update',
    'env',
    'setup',
    'deploy',
  ]),
  yarn: new Set([
    'install',
    'add',
    'remove',
    'up',
    'upgrade',
    'dlx',
    'why',
    'workspace',
    'workspaces',
    'info',
    'init',
    'link',
    'npm',
    'set',
    'config',
    'cache',
    'plugin',
    'constraints',
    'dedupe',
  ]),
  bun: new Set([
    'install',
    'i',
    'add',
    'a',
    'remove',
    'rm',
    'update',
    'test',
    'x',
    'build',
    'init',
    'create',
    'c',
    'link',
    'unlink',
    'pm',
    'outdated',
    'publish',
    'patch',
    'patch-commit',
    'upgrade',
    'exec',
    'fmt',
    'audit',
    'info',
    'why',
    'repl',
  ]),
}
/** Subcommands that run a script of the same name when there is one (`npm test` → scripts.test). */
const SCRIPT_ALIASES: Record<string, Set<string>> = {
  npm: new Set(['test', 't', 'start', 'stop', 'restart']),
  pnpm: new Set(['test', 't', 'start']),
  yarn: new Set(['test', 'start']),
}
const INSTALLS = new Set(['install', 'i', 'ci', 'add'])
/** Programs any machine an agent works on has, or installs outside the repo. */
const SYSTEM = new Set(
  (
    'git gh cd ls cp mv rm mkdir cat echo printf export source . curl wget docker docker-compose podman brew apt node deno python python3 pip pip3 uv ' +
    'poetry cargo go rustup open psql createdb dropdb pg_dump mysql redis-cli vercel supabase stripe ssh scp sudo chmod chown touch sed awk grep rg find ' +
    'kill lsof env set unset claude code corepack nvm volta fnm wrangler flyctl fly railway openssl jq yq tar unzip zip make just bash sh zsh pwsh ' +
    'cross-env dotenv xargs timeout time watch tail head less which nix direnv gitleaks true false test exit cmd npm pnpm yarn bun npx bunx pnpx ' +
    'tmux screen'
  ).split(' '),
)
/** Programs whose package is named otherwise. */
const BIN_PACKAGES: Record<string, string[]> = {
  tsc: ['typescript'],
  biome: ['@biomejs/biome'],
  playwright: ['@playwright/test', 'playwright'],
  payload: ['payload'],
  'drizzle-kit': ['drizzle-kit'],
  'next-sitemap': ['next-sitemap'],
  tsx: ['tsx'],
  vitest: ['vitest'],
  jest: ['jest'],
  eslint: ['eslint'],
  prettier: ['prettier'],
  changeset: ['@changesets/cli'],
  'lint-staged': ['lint-staged'],
  husky: ['husky'],
  turbo: ['turbo'],
  nx: ['nx'],
  wrangler: ['wrangler'],
  vercel: ['vercel'],
  supabase: ['supabase'],
  prisma: ['prisma'],
  'ts-node': ['ts-node'],
  vite: ['vite'],
  storybook: ['storybook'],
  'graphql-codegen': ['@graphql-codegen/cli'],
  knip: ['knip'],
}

export interface Repo {
  /** Scripts of the root package.json. */
  scripts: Record<string, string>
  /** Scripts of every package.json in the repo, the root's included. */
  allScripts: Set<string>
  /** What those scripts run: a program they call is the repo's. */
  scriptBodies: string[]
  /** Every dependency name across the package.json files. */
  dependencies: Set<string>
  files: Set<string>
  makeTargets: Set<string>
  /** The package manager the lockfile says, if any. */
  lockedWith?: string
}

/** A shell line's commands: `$ ` prompts, comments and env prefixes off, split at `&&`, `||`, `;` and `|`. */
export function commandsOf(line: string) {
  const bare = line
    .replace(/^\s*[$>%]\s+/, '')
    .replace(/\s+#.*$/, '')
    .trim()
  if (!bare || bare.startsWith('#')) return []
  return (
    bare
      .split(/&&|\|\||;|\|/)
      .map(part => part.trim().replace(/^([A-Z_][A-Z0-9_]*=("[^"]*"|'[^']*'|\S*)\s+)+/, ''))
      // a line that only sets variables (`APP_URL=http://localhost:3000`, an .env shown in a bash block) runs nothing
      .filter(part => part && !/^[A-Za-z_]\w*=("[^"]*"|'[^']*'|\S*)$/.test(part))
      .map(part => part.split(/\s+/))
  )
}

const WORKSPACE_FLAGS = /^(--filter|-F|--cwd|-C|--workspace|-w|--workspaces|--dir|-r|--recursive|--prefix)(=|$)/

/** Workspace flags that take no value. */
const BARE_FLAGS = /^(-r|--recursive|--workspaces|-ws)$/

/** The script a workspace-scoped command runs: past the flags (and the values they take) and an optional `run`. */
function scriptAfterFlags(pm: string, rest: string[]) {
  const words = [...rest]
  if (pm === 'yarn' && words[0] === 'workspace') words.splice(0, 2)
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    if (word.startsWith('-')) {
      // pnpm's -w is --workspace-root, which takes no value; npm's -w is --workspace <name>
      const bare = BARE_FLAGS.test(word) || (pm === 'pnpm' && (word === '-w' || word === '--workspace-root'))
      if (WORKSPACE_FLAGS.test(word) && !word.includes('=') && !bare) i++
      continue
    }
    return word === 'run' ? words.slice(i + 1).find(next => !next.startsWith('-')) : word
  }
  return undefined
}

/** Why one command doesn't resolve in the repo; undefined when it does. */
export function unresolved(words: string[], repo: Repo): string | undefined {
  const [first = '', ...rest] = words
  const shown = words.join(' ')
  if (PMS.has(first)) {
    const args = rest.filter(arg => !arg.startsWith('-'))
    const scoped = rest.some(arg => WORKSPACE_FLAGS.test(arg)) || (first === 'yarn' && rest[0] === 'workspace')
    const sub = args[0]
    if (repo.lockedWith && first !== repo.lockedWith && (sub === undefined || INSTALLS.has(sub) || sub === 'run'))
      return `\`${shown}\` uses ${first}, but the repo locks its dependencies with ${repo.lockedWith}`
    if (sub === undefined || INSTALLS.has(sub)) return undefined
    const scripts = scoped ? repo.allScripts : new Set(Object.keys(repo.scripts))
    // with a workspace flag the script is the first word after the flags and their values (`bun --filter web build`,
    // `yarn workspace web build`); the words after it are the script's arguments (`migrate:create add_hours`)
    const name = scoped ? scriptAfterFlags(first, rest) : sub === 'run' ? args[1] : sub
    // `bun run` with no script names the command (it lists the scripts), as in "use `bun install`, `bun run`"
    if (sub === 'run' && !scoped && name === undefined) return undefined
    if (sub === 'run' || scoped)
      return name && scripts.has(name)
        ? undefined
        : `\`${shown}\` runs ${name ? `a script ${name}` : 'no script'} that ${scoped ? 'no package.json has' : 'the root package.json lacks'}`
    if (SCRIPT_ALIASES[first]?.has(sub))
      return scripts.has(sub === 't' ? 'test' : sub) || sub === 'start' ? undefined : `\`${shown}\`: package.json has no ${sub} script`
    if (BUILTIN[first]?.has(sub)) return undefined
    if (scripts.has(sub)) return undefined
    if (first === 'bun' && (repo.files.has(sub) || repo.files.has(sub.replace(/^\.\//, '')))) return undefined
    if (first !== 'npm' && (repo.dependencies.has(sub) || BIN_PACKAGES[sub]?.some(pkg => repo.dependencies.has(pkg)))) return undefined
    return `\`${shown}\` runs ${sub}, which is no script, file or dependency of the repo`
  }
  if (RUNNERS.has(first)) return undefined
  if (first === 'make') return !rest[0] || repo.makeTargets.has(rest[0]) ? undefined : `\`${shown}\`: the Makefile has no ${rest[0]} target`
  if (SYSTEM.has(first)) return undefined
  const path = first.replace(/^\.\//, '')
  if (repo.files.has(path)) return undefined
  if (repo.dependencies.has(first) || BIN_PACKAGES[first]?.some(pkg => repo.dependencies.has(pkg))) return undefined
  const word = new RegExp(`(^|[\\s&;|])${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`)
  if (repo.scriptBodies.some(body => word.test(body))) return undefined
  return `\`${shown}\` runs ${first}, which no script, dependency or file of the repo provides`
}

/** Shell lines of the doc: every line of sh/bash/console blocks; package manager lines of blocks without a language and of inline code. */
export function shellLines(markdown: string) {
  const lines: string[] = []
  for (const match of markdown.matchAll(/^(```|~~~)([^\n]*)\n([\s\S]*?)^\1/gm)) {
    const lang = (match[2] ?? '').trim().toLowerCase()
    const body = (match[3] as string).split('\n')
    if (['sh', 'bash', 'shell', 'console', 'zsh', 'shell-session', 'terminal'].includes(lang)) lines.push(...body)
    else if (lang === '')
      lines.push(
        ...body.filter(line =>
          PMS.has(
            line
              .trim()
              .replace(/^[$>%]\s+/, '')
              .split(/\s+/)[0] ?? '',
          ),
        ),
      )
  }
  for (const match of markdown.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').matchAll(/`([^`\n]+)`/g)) {
    const span = (match[1] as string).trim()
    if (PMS.has(span.split(/\s+/)[0] ?? '') && span.split(/\s+/).length > 1) lines.push(span)
  }
  return lines
}
