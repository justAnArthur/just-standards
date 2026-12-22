import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { withoutTokens } from '../env/index.ts'

// What a checkout's own settings may say for git to run there at all, and which remotes are on GitHub.

/**
 * What git is told over whatever a checkout's settings say: to run no hook and no file-system monitor (husky points git at
 * a folder the repo tracks, and code that ran in a worktree can have written the config it shares), and to stay out of
 * submodules, whose own settings nothing here reads.
 */
const QUIET = {
  'core.hooksPath': '/dev/null',
  'core.fsmonitor': 'false',
  'fetch.recurseSubmodules': 'false',
  'submodule.recurse': 'false',
  'push.recurseSubmodules': 'no',
  // a fetch reaches the remotes it is given, which is what a token is decided on, not every one there is
  'fetch.all': 'false',
}

/** `environment` with git given QUIET on its command scope. For git, and for gh, which runs git. */
export const quietGit = (environment: Record<string, string>) => withSettings(environment, Object.entries(QUIET))

/** `environment` with `added` settings on git's command scope, after those it has. */
export function withSettings(environment: Record<string, string>, added: [string, string][]): Record<string, string> {
  const given = Number(environment.GIT_CONFIG_COUNT) || 0
  const settings = added.flatMap(([key, value], i) => [
    [`GIT_CONFIG_KEY_${given + i}`, key],
    [`GIT_CONFIG_VALUE_${given + i}`, value],
  ])
  return { ...environment, GIT_CONFIG_COUNT: String(given + added.length), ...Object.fromEntries(settings) }
}

/** An address on github.com over https, or in one of its ssh forms: the only place a GitHub token is for. */
const GITHUB = /^(https:\/\/([^/@?#\\\s]*@)?github\.com(:443)?\/|ssh:\/\/git@github\.com(:22)?\/|git@github\.com:)/i

export const onGithub = (address: string) => GITHUB.test(address)

// The patterns a setting's subsection and value are judged by. A key alone allows nothing.

/** A remote or a submodule's remote: no leading `-`, no space, `;` or `=`. */
const REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/
// `@` first too: a branch named after a scoped package
const REF = /^[\p{L}\p{N}_@][\p{L}\p{N}._/@#+-]*$/u
/** One line that no program would take for an option. */
const LINE = /^(?!-)\P{Cc}+$/u
/** A submodule is named by its path. */
const SUBMODULE_NAME = /^(?!-)[^\p{Cc};=]+$/u
/** git reads a setting with no `=` as true, and an empty one as false. */
const BOOL = /^(true|false|yes|no|on|off|1|0)?$/i
const oneOf = (...values: string[]) => new RegExp(`^(${values.join('|')})$`, 'i')
const BOOL_OR = (...values: string[]) => new RegExp(`^(true|false|yes|no|on|off|1|0|${values.join('|')})?$`, 'i')
const GITHUB_ADDRESS = new RegExp(`${GITHUB.source}[A-Za-z0-9._/-]+$`, 'i')
/** A path, or an address git reaches by itself: never `<transport>::<address>` or another scheme, for which it runs `git-remote-<name>`. */
const ADDRESS = /^(?!-)(?![a-z0-9][a-z0-9+.-]*::)(?:(?:https?|ssh|git|file):\/\/|(?!\P{Cc}*:\/\/))[^\p{Cc};]+$/iu
/** What a branch's remote is: this repository (`.`), a remote's name, or the address `gh pr checkout` writes. */
const BRANCH_REMOTE = new RegExp(`^\\.$|${REMOTE_NAME.source}|${GITHUB_ADDRESS.source}`, 'i')
const REFSPEC = /^[+^]?[\p{L}\p{N}_][\p{L}\p{N}._/@#+*-]*(:[\p{L}\p{N}._/@#+*-]*)?$/u
const PARTIAL_FILTER = /^(blob:none|blob:limit=\d+[kmg]?|tree:\d+|object:type=(blob|tree|commit|tag))$/
/** The LFS endpoint of a GitHub repository, the subsection git-lfs writes after a sign-in. */
const LFS_ENDPOINT = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(\.git)?\/info\/lfs$/
/** `owner#repository#number-or-branch`, as VS Code's GitHub extension is said to write it (not confirmed here). */
const PULL_REQUEST = /^[\w.-]+#[\w.-]+#[\p{L}\p{N}._/@+-]+$/u

interface Rule {
  /** `<section>.<variable>`, lower case as git lists it. */
  key: RegExp
  /** What the subsection must match; without it the key has none. */
  name?: RegExp
  value: RegExp
}

const rule = (key: string, value: RegExp, name?: RegExp): Rule => ({ key: new RegExp(`^(${key})$`), name, value })

/**
 * The settings a checkout's own config (local, worktree, and what they include) may hold, each with the names and values it
 * may have: plain ones, and what common tools write. Any other key, subsection or value, known or not, is refused. This narrows
 * what a checkout's own settings can make git do; it doesn't make a checkout from someone you don't trust safe to run in.
 */
const RULES: Rule[] = [
  rule('core\\.repositoryformatversion', /^[01]$/),
  // longpaths is Git for Windows' own, not in this git's documentation
  rule('core\\.(filemode|bare|ignorecase|precomposeunicode|symlinks|quotepath|sparsecheckout|sparsecheckoutcone|longpaths)', BOOL),
  rule('core\\.logallrefupdates', BOOL_OR('always')),
  rule('core\\.autocrlf', BOOL_OR('input')),
  rule('core\\.eol', oneOf('lf', 'crlf', 'native')),
  // a submodule's own only (`submodulesOwn`)
  rule('core\\.worktree', LINE),
  rule('index\\.sparse', BOOL),
  rule('lfs\\.repositoryformatversion', /^\d+$/),
  // the value git-lfs's documentation names
  rule('lfs\\.access', oneOf('basic'), LFS_ENDPOINT),
  rule('lfs\\.locksverify', oneOf('true', 'false'), LFS_ENDPOINT),
  rule('extensions\\.(worktreeconfig|relativeworktrees)', BOOL),
  rule('extensions\\.objectformat', oneOf('sha1', 'sha256')),
  // a bare format name; with a `://` it also says where the refs are
  rule('extensions\\.refstorage', /^(files|reftable)$/),
  rule('extensions\\.partialclone', REMOTE_NAME),
  rule('remote\\.url', ADDRESS, REMOTE_NAME),
  rule('remote\\.pushurl', GITHUB_ADDRESS, REMOTE_NAME),
  rule('remote\\.fetch', REFSPEC, REMOTE_NAME),
  rule('remote\\.tagopt', /^--(no-)?tags$/, REMOTE_NAME),
  rule('remote\\.(prune|mirror|promisor|github-pr-remote)', BOOL, REMOTE_NAME),
  rule('remote\\.partialclonefilter', PARTIAL_FILTER, REMOTE_NAME),
  rule('remote\\.gh-resolved', /^[\w.][\w.-]*(\/[\w.-]+){0,2}$/, REMOTE_NAME),
  rule('branch\\.(remote|pushremote)', BRANCH_REMOTE, REF),
  rule('branch\\.(merge|vscode-merge-base|gh-merge-base)', REF, REF),
  rule('branch\\.rebase', BOOL_OR('merges', 'm', 'interactive', 'i'), REF),
  rule('branch\\.description', /^(?!-)(?:\P{Cc}|[\n\t])*$/u, REF),
  rule('branch\\.github-pr-(owner-number|base-branch)', PULL_REQUEST, REF),
  // GitLens and GitKraken are said to write these (not confirmed here)
  rule('branch\\.gk-(merge-base|merge-target|target-base|associated-issues|last-accessed|last-modified)', LINE, REF),
  rule('submodule\\.active', LINE),
  rule('submodule\\.url', ADDRESS, SUBMODULE_NAME),
  rule('submodule\\.active', BOOL, SUBMODULE_NAME),
  // never `!<command>`
  rule('submodule\\.update', /^(checkout|rebase|merge|none)$/, SUBMODULE_NAME),
  rule('user\\.(name|email|signingkey)', LINE),
  rule('(commit|tag)\\.gpgsign', BOOL),
  rule('gpg\\.format', oneOf('openpgp', 'x509', 'ssh')),
  rule('pull\\.rebase', BOOL_OR('merges', 'm', 'interactive', 'i')),
  rule('pull\\.ff', BOOL_OR('only')),
  rule('fetch\\.prune', BOOL),
  rule('push\\.autosetupremote', BOOL),
  rule('http\\.postbuffer', /^\d+[kmg]?$/i),
  // the shape actions/checkout is said to save the job's token in (not confirmed here)
  rule('http\\.extraheader', /^AUTHORIZATION: basic [A-Za-z0-9+/]+={0,2}$/, /^https:\/\/github\.com\/$/),
  // the file it includes is judged by these rules too; no other condition than the git folder's
  rule('includeif\\.path', /^(\/|~\/)\P{Cc}+$/u, /^gitdir:\P{Cc}+$/u),
  rule('merge\\.conflictstyle', oneOf('merge', 'diff3', 'zdiff3')),
  rule('rerere\\.enabled', BOOL),
  rule('init\\.defaultbranch', REF),
  rule('maintenance\\.strategy', oneOf('none', 'incremental', 'gc', 'geometric')),
  rule('maintenance\\.auto', BOOL),
  rule('gc\\.auto', /^\d+$/),
  // overridden on the command scope (QUIET), so what the checkout says of them does nothing; judged all the same
  rule('core\\.(hookspath|fsmonitor)', LINE),
  rule('fetch\\.recursesubmodules', BOOL_OR('on-demand')),
  rule('submodule\\.recurse|fetch\\.all', BOOL),
  rule('push\\.recursesubmodules', BOOL_OR('check', 'on-demand', 'only')),
]

/** A listed key as its `<section>.<variable>` and the subsection between them, when it has one. */
function parts(key: string) {
  const first = key.indexOf('.')
  const last = key.lastIndexOf('.')
  return { plain: `${key.slice(0, first)}.${key.slice(last + 1)}`, name: first < last ? key.slice(first + 1, last) : undefined }
}

const harmless = (key: string, value: string) => {
  const { plain, name } = parts(key)
  return RULES.some(rule => rule.key.test(plain) && (rule.name ? name !== undefined && rule.name.test(name) : name === undefined) && rule.value.test(value))
}

/** Where git itself keeps the git folder of a submodule: under its superproject's, or under a worktree of that one. */
const SUBMODULE_GIT_DIR = /[\\/]\.git[\\/](worktrees[\\/][^\\/]+[\\/])?modules[\\/]/

/** Whether `value`, as `core.worktree` of the git folder `gitDir`, is a submodule's own checkout: the folder whose `.git` file names `gitDir`. */
function submodulesOwn(value: string, gitDir: string) {
  if (!SUBMODULE_GIT_DIR.test(gitDir)) return false
  const tree = resolve(gitDir, value)
  try {
    const named = /^gitdir: (.+?)\r?\n?$/.exec(regularFile(join(tree, '.git')))?.[1]
    return !!named && realpathSync(resolve(tree, named)) === realpathSync(gitDir)
  } catch {
    // no such folder, or no .git file there
    return false
  }
}

/** A `.git` file holds one path. */
const GIT_FILE_LIMIT = 4096

/** The text of the regular file at `path`, which isn't followed where it is a link; anything else throws, without waiting on it. */
function regularFile(path: string) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(file)
    if (!stat.isFile() || stat.size > GIT_FILE_LIMIT) throw new Error(`${path} is no .git file`)
    return readFileSync(file, 'utf8')
  } finally {
    closeSync(file)
  }
}

export interface Where {
  cwd: string | undefined
  env: Record<string, string>
}

/** How long git has to answer a question about settings; a config that includes a pipe would keep it forever. */
const ASK_TIMEOUT_MS = 5_000

/** git's answer to `args`, given `input` where there is one; `encoding` reads what it printed. */
export async function ask(
  args: string[],
  { cwd, env }: Where,
  timeoutMs = ASK_TIMEOUT_MS,
  { input, encoding = 'utf8' }: { input?: string; encoding?: 'utf8' | 'latin1' } = {},
) {
  const limits = { timeout: timeoutMs, killSignal: 'SIGKILL' as const }
  const stdin = input === undefined ? undefined : new Blob([input])
  const proc = Bun.spawn(['git', ...args], { cwd, env: { ...env, LC_ALL: 'C' }, stdin, stdout: 'pipe', stderr: 'pipe', ...limits })
  const [printed, stderr, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).text(), proc.exited])
  const stdout = Buffer.from(printed).toString(encoding)
  const stopped = proc.signalCode === 'SIGKILL'
  return { code, stdout, stderr: stopped ? `git gave no answer in ${timeoutMs / 1000} s` : stderr.trim() }
}

/** The address git reaches for `remote` (a name or an address; without one, the current branch's), as the settings rewrite it. Contacts nothing. */
export async function addressOf(remote: string | undefined, where: Where, globals: string[] = []) {
  const told = await ask([...globals, 'ls-remote', '--get-url', ...(remote === undefined ? [] : ['--', remote])], where)
  return told.code === 0 ? told.stdout.trim() : ''
}

/** git's arguments as its options that say which checkout it works in, and its command with what follows it. */
export function commandOf(args: string[]) {
  const globals: string[] = []
  let i = 0
  for (; i < args.length && args[i]!.startsWith('-'); i++) {
    const option = args[i]!
    if (option === '-C' || option === '--git-dir' || option === '--work-tree') globals.push(option, args[++i] ?? '')
    else if (/^--(git-dir|work-tree)=/.test(option)) globals.push(option)
    else if (option === '-c') i++
  }
  return { globals, rest: args.slice(i) }
}

/** The folder git works in for `args` started in `cwd`: every `-C` among its options, one after another. */
export function folderOf(args: string[], cwd: string | undefined) {
  const { globals } = commandOf(args)
  return resolve(cwd ?? process.cwd(), ...globals.flatMap((option, i) => (option === '-C' ? [globals[i + 1]!] : [])))
}

interface Setting {
  scope: string
  /** As git prints it: `file:<path>`, or where else it has the setting from. */
  origin: string
  key: string
  value: string
}

/** The settings `git config --list` gives for `args`, each with its scope and file; a string says why git can't. */
async function settings(args: string[], where: Where, globals: string[]): Promise<Setting[] | string> {
  const listed = await ask([...globals, 'config', ...args, '--show-scope', '--show-origin', '--includes', '--list', '-z'], where)
  if (listed.code !== 0) return listed.stderr
  // -z: a scope, an origin, then the key and value on two lines; a key with no `=` has no second one
  const fields = listed.stdout.split('\0')
  const found: Setting[] = []
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const [key = '', ...value] = fields[i + 2]!.split('\n')
    found.push({ scope: fields[i]!, origin: fields[i + 1]!, key, value: value.join('\n') })
  }
  return found
}

/** A partial clone fetches what it left out from its promisor remote, during any command. */
export const promisorOf = ({ key, value }: Pick<Setting, 'key' | 'value'>) =>
  key === 'extensions.partialclone' ? value : /^remote\.(.+)\.(promisor|partialclonefilter)$/.exec(key)?.[1]

/**
 * Why no git may run for `args` (git's own, after `git`) in `cwd`: the checkout's own config (local, worktree, and every
 * file those include, also on a condition that doesn't hold now) has a key, subsection or value that no rule allows, or
 * git can't read it. The answer names the keys, their files and what to do, never a value. Undefined where git may run,
 * also outside any checkout. `env` is the command's own, whose tokens the questions don't get. Asked before every call:
 * the config may have changed since the last one.
 */
export async function refusal(args: string[], cwd: string | undefined, env: Record<string, string>): Promise<string | undefined> {
  const where = { cwd, env: quietGit(withoutTokens(env)) }
  const { globals } = commandOf(args)
  const at = folderOf(args, cwd)
  const unreadable = (why: string) => `no git runs in ${at}: its config can't be read: ${why}`
  let gitDir: Awaited<ReturnType<typeof ask>>
  try {
    gitDir = await ask([...globals, 'rev-parse', '--path-format=absolute', '--git-common-dir'], where)
  } catch {
    // no such folder or no git: the command itself can't start either, and says so
    return undefined
  }
  if (gitDir.code !== 0) return gitDir.stderr.includes('not a git repository') ? undefined : unreadable(gitDir.stderr)
  const commonDir = gitDir.stdout.trim()

  const own = await settings([], where, globals)
  if (typeof own === 'string') return unreadable(own)
  const judged = own.filter(setting => setting.scope === 'local' || setting.scope === 'worktree')
  const read = new Set<string>()
  const refused: Setting[] = []
  // grows while it is walked: what an included file holds is judged like the rest
  for (const setting of judged) {
    if (!(await allowed(setting))) {
      refused.push(setting)
      continue
    }
    if (!/^includeif\..+\.path$/.test(setting.key)) continue
    const file = setting.value.startsWith('~/') ? join(env.HOME ?? '', setting.value.slice(2)) : setting.value
    if (read.has(file)) continue
    read.add(file)
    let regular: boolean
    try {
      regular = statSync(file).isFile()
    } catch (error) {
      // nothing is included from a file that isn't there
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      return unreadable((error as Error).message)
    }
    if (!regular) return unreadable(`${file}, which it includes, is not a file`)
    const included = await settings(['--file', file], where, globals)
    if (typeof included === 'string') return unreadable(included)
    judged.push(...included.map(found => ({ ...found, scope: setting.scope })))
  }
  if (!refused.length) return undefined

  // a key's subsection may be an address with a sign-in
  const shown = (key: string) => key.replace(/\/\/[^/@]*@/g, '//')
  const keys = [...new Set(refused.map(({ key }) => shown(key)))]
  const advice = refused.map(setting => lfsInstalled(setting) ?? `${shown(setting.key)} ${remedy(setting)}`)
  return `no git runs in ${at}: its own config sets ${keys.join(', ')}. ${[...new Set(advice)].join('. ')}`

  async function allowed({ key, value }: Setting) {
    if (!harmless(key, value)) return false
    if (key === 'core.worktree') return submodulesOwn(value, commonDir)
    const promisor = promisorOf({ key, value })
    return promisor === undefined || onGithub(await addressOf(promisor, where, globals))
  }

  /** What to do about what `git lfs install --local` wrote, said once for all its keys. */
  function lfsInstalled({ key, scope, origin }: Setting) {
    if (!key.startsWith('filter.lfs.') || scope !== 'local' || !origin.endsWith('config')) return undefined
    return 'For the filter.lfs settings in .git/config: run `git lfs uninstall --local`, then `git lfs install` (that sets them in your own ~/.gitconfig)'
  }

  /** Where a refused setting is, and what to do there. */
  function remedy(setting: Setting) {
    const file = setting.origin.replace(/^file:/, '')
    const its = (name: string) => ['.git/' + name, name, join(commonDir, name)].includes(file) || (name === 'config.worktree' && basename(file) === name)
    const unset = (scope: string) => `git config ${scope} --unset-all <key>`
    const place = its('config')
      ? `is in its local config (${file}): remove it (${unset('--local')}), or move it to your own ~/.gitconfig`
      : its('config.worktree')
        ? `is in its worktree config (${file}): remove it (${unset('--worktree')}), or move it to your own ~/.gitconfig`
        : `is in ${file}, which its config includes: remove it there (${unset(`--file ${file}`)}), or remove the include`
    if (parts(setting.key).plain === 'http.extraheader') return `${place} (a CI checkout's saved credentials: use persist-credentials: false)`
    // well formed, so what stands against it is where the partial clone fetches from
    if (promisorOf(setting) !== undefined && harmless(setting.key, setting.value)) return `${place} (make a full clone)`
    return place
  }
}
