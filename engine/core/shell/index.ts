import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { env, hostEnv, toolEnv, which, withoutTokens } from '../env/index.ts'
import { addressOf, ask, commandOf, folderOf, onGithub, quietGit, refusal } from './checkout.ts'
import { addedToWorktree, downloadsLfs, lfsGuard } from './lfs.ts'
import { noRepoCode } from './repo-code.ts'
import { type Deadline, deadlineOf, leftOf, type Ran, supervised } from './supervised.ts'

export { noRepoCode, refuseRepoCode } from './repo-code.ts'
export { withSettings } from './checkout.ts'
export { killGroups, type Ran, supervised } from './supervised.ts'

// Running programs: a command's output, the gh binary, and reading a process's output line by line.

/** The oldest git that has `config --show-scope` (2.26) and reads GIT_CONFIG_COUNT (2.31), which `quietGit` sets. */
const OLDEST_GIT = [2, 31] as const

/** Why `git --version`'s answer is not git 2.31 or newer, when it isn't. */
export function gitTooOld(printed: string) {
  const [, version, major, minor] = /^git version ((\d+)\.(\d+)\S*)/.exec(printed) ?? []
  const [oldestMajor, oldestMinor] = OLDEST_GIT
  const enough = Number(major) > oldestMajor || (Number(major) === oldestMajor && Number(minor) >= oldestMinor)
  return enough ? undefined : `git ${OLDEST_GIT.join('.')} or newer is needed, this is ${version ?? 'one that says no version'}`
}

let checkedGit: Promise<void> | undefined
/** Throws, once asked and from then on, where git is too old to do what it is told here. Without a git there is none to tell. */
const modernGit = () => (checkedGit ??= checkGit())

async function checkGit() {
  const environment = withoutTokens(hostEnv())
  if (!which('git')) return
  const asked = Bun.spawn(['git', '--version'], { env: environment, stdout: 'pipe', stderr: 'ignore' })
  const refused = gitTooOld(await new Response(asked.stdout).text())
  if (refused) throw new RunError(refused)
}

/** git's commands that reach a remote, where gh's credential helper may read GH_TOKEN. No code here pushes. */
const REMOTE = new Set(['clone', 'fetch', 'ls-remote', 'pull', 'remote'])

/** The options of those commands whose value is the next argument. */
const VALUED = new Set(
  '-b --branch -c --config -j --jobs -o --origin --server-option -s --strategy -X --strategy-option --bundle-uri --deepen --depth --filter --negotiation-tip --ref-format --reference --reference-if-able --refmap --revision --separate-git-dir --shallow-exclude --shallow-since --sort --template --upload-pack'.split(
    ' ',
  ),
)

/** A command's arguments that are no option and no option's value. */
function operands(args: string[]) {
  const given: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--' || arg === '--end-of-options') {
      given.push(...args.slice(i + 1))
      break
    }
    if (VALUED.has(arg) || (arg === '-u' && args[0] === 'clone')) i++
    else if (!arg.startsWith('-')) given.push(arg)
  }
  return given.slice(1)
}

/**
 * Whether every remote the git command `args` reaches is on GitHub: by the URL it is given, or by the address the
 * settings give the remote it names. A clone is judged by its URL alone: there is no checkout whose config would apply.
 */
async function reachesGithub(args: string[], cwd: string | undefined) {
  const { rest } = commandOf(args)
  // git's own options, so that the remote is read as this command reads it: in its -C folder, under its -c settings
  const options = args.slice(0, args.length - rest.length)
  const [command = ''] = rest
  const env = quietGit(withoutTokens(hostEnv()))
  // git-lfs downloads from where `lfsGuard` pins it: the origin's repository
  if (command === 'lfs') return rest[1] === 'fetch' && rest[2] === 'origin' && onGithub(await addressOf('origin', { cwd, env }, options))
  // submodules are further remotes, which nothing here reads
  if (!REMOTE.has(command) || rest.some(arg => /^--recurse-submodules(?!=no$)/.test(arg))) return false
  const given = operands(rest)
  if (command === 'clone') return given[0] !== undefined && onGithub(await addressOf(given[0], { cwd: '/', env }))
  const all = async () => (await ask([...options, 'remote'], { cwd, env })).stdout.split('\n').filter(Boolean)
  let remotes: (string | undefined)[]
  if (command === 'remote') {
    const [verb, ...names] = given
    if (verb === 'set-head') remotes = names.slice(0, 1)
    else if (verb === 'show' || verb === 'prune') remotes = names
    else if (verb === 'update') remotes = names.length ? names : await all()
    else return false
  } else if (command !== 'ls-remote' && rest.includes('--all')) remotes = await all()
  else remotes = command === 'fetch' && rest.includes('--multiple') ? given : [given[0]]
  const addresses = await Promise.all(remotes.map(remote => addressOf(remote, { cwd, env }, options)))
  return addresses.length > 0 && addresses.every(onGithub)
}

/** Throws where a git command in `cwd`, or gh there, which runs git, would read settings no git runs with (`refusal`). */
async function refuseSettings(args: string[], cwd: string | undefined, env: Record<string, string>) {
  await modernGit()
  // a clone reads the config of no checkout it is started in; a folder it clones from runs git to serve it
  let [asked, at] = [args, cwd]
  const { rest } = commandOf(args)
  if (rest[0] === 'clone') {
    const source = resolve(folderOf(args, cwd), (operands(rest)[0] ?? '').replace(/^file:\/\//, ''))
    if (!existsSync(source)) return
    ;[asked, at] = [rest, source]
  }
  const why = await refusal(asked, at, env)
  if (why) throw new RunError(why)
}

/** How the command that brought `fetchLfs` here runs: its own environment, sign-in included, and its limits. */
interface Calling {
  env: Record<string, string>
  deadline?: Deadline
  signal?: AbortSignal
}

/**
 * The environment for a command that may check files out (`lfsGuard`); throws where a tree it would check out is refused.
 * Ahead of a `git worktree add` it fetches the LFS files (`fetchLfs`) as `calling` says: every worktree the engine or a
 * pack makes comes by here.
 */
async function guardLfs(guarded: Omit<Parameters<typeof lfsGuard>[0], 'signIn' | 'deadline' | 'signal'>, calling: Calling) {
  const answered = await lfsGuard({ ...guarded, signIn: calling.env, deadline: calling.deadline, signal: calling.signal })
  if ('refused' in answered) throw new RunError(answered.refused)
  const { args, cwd } = guarded
  if (args) {
    const at = folderOf(args, cwd)
    for (const commit of await addedToWorktree(args, { cwd, env: answered.env })) await fetchLfs(at, commit, calling)
  }
  return answered.env
}

/** The address a `git clone` or `gh repo clone` is made from. */
function cloneSource(program: string | undefined, args: string[]) {
  if (program === 'git') {
    const { rest } = commandOf(args)
    return rest[0] === 'clone' ? (operands(rest)[0] ?? '') : undefined
  }
  const [command, verb, repo = ''] = args
  if (command !== 'repo' || verb !== 'clone') return undefined
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}` : repo
}

/**
 * Runs a host tool the engine trusts (git, gh) and returns what it printed. gh gets `hostEnv()`, so GH_TOKEN but no registry
 * or API token and no site's bypass secret; git gets that only to reach GitHub; any other program gets no token. No git
 * runs, and no gh in a folder, where the checkout's own config has an entry the RULES in checkout.ts don't allow: that throws, as does a
 * checkout of a tree whose `.lfsconfig` names an address outside GitHub. `signal` stops it. A checked repo's own code goes through `exec`.
 */
export async function run(cmd: string[], cwd?: string, signal?: AbortSignal) {
  noRepoCode(cmd, cwd)
  const [program, ...args] = cmd
  const gh = program === ghBin()
  if (program === 'git') await refuseSettings(args, cwd, hostEnv())
  else if (gh) {
    await modernGit()
    if (cwd !== undefined) await refuseSettings([], cwd, hostEnv())
  }
  const tokens = gh || (program === 'git' && (await reachesGithub(args, cwd)))
  let environment = quietGit(tokens ? hostEnv() : withoutTokens(hostEnv()))
  if (program === 'git' || gh) {
    const guarded = { args: gh ? undefined : args, cwd, env: environment, cloneOf: cloneSource(program, args) }
    environment = await guardLfs(guarded, { env: quietGit(hostEnv()), signal })
  }
  const proc = Bun.spawn(cmd, { cwd, env: environment, signal, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { ok: code === 0, stdout, stderr: stderr.trim() }
}

export class RunError extends Error {}

/** Whether `env` signs in to GitHub itself: by a token, or by settings on git's command scope. */
const signsIn = (env: Record<string, string>) =>
  !!(env.GH_TOKEN || env.GITHUB_TOKEN) ||
  Object.entries(env).some(
    ([name, key]) => name.startsWith('GIT_CONFIG_KEY_') && /^(credential|http)\.https:\/\/github\.com\/?\.(helper|extraheader)$/i.test(key),
  )

/** `given` with the host's GitHub token, where it has no sign-in of its own. */
function withHostToken(given: Record<string, string>) {
  if (signsIn(given)) return given
  const { GH_TOKEN, GITHUB_TOKEN } = env()
  return { ...given, ...(GH_TOKEN ? { GH_TOKEN } : {}), ...(GITHUB_TOKEN ? { GITHUB_TOKEN } : {}) }
}

/**
 * Downloads the LFS files of `commit` from the origin's repository on GitHub, ahead of a checkout of it in `cwd`: the one
 * step that signs in, so the checkout, which runs the filters, gets no token. It runs as `calling` does, the command it is
 * for, and within its limits; the host's token is added where that command has no sign-in, for the pinned address alone
 * (`lfsGuard`). Does nothing where there is nothing to download; with an origin elsewhere the checkout itself refuses a
 * tree with LFS files.
 */
export async function fetchLfs(cwd: string, commit: string, { env: given, deadline, signal }: Calling = { env: quietGit(hostEnv()) }) {
  const signIn = withHostToken(given)
  const where = { cwd, env: withoutTokens(given), signIn, deadline, signal }
  const downloads = await downloadsLfs(commit, where)
  if (typeof downloads === 'object') {
    const any = await ask(['rev-list', '-n', '1', '--all'], where)
    if (any.code === 0 && !any.stdout.trim()) throw new RunError(`${cwd} has no commit yet, so there is nothing to check out`)
    throw new RunError(`can't tell whether ${commit} in ${cwd} has LFS files: ${downloads.failed}`)
  }
  if (!downloads) return
  const fetched = await guardedExec(['git', 'lfs', 'fetch', 'origin', commit], { cwd, env: signIn, timeoutMs: deadline && leftOf(deadline), signal })
  const stopped = fetched.timedOut ? `stopped after ${deadline!.ms / 1000} s` : signal?.aborted ? 'stopped' : undefined
  if (stopped || fetched.code !== 0) throw new RunError(`git lfs fetch in ${cwd}: ${stopped ?? fetched.stderr.trim()}`)
}

/** Files left out of a diff a reviewer reads: long, generated, and saying little. */
export const LOCKFILES = ['bun.lock', 'bun.lockb', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.lock', 'poetry.lock', 'composer.lock']

const withoutLockfiles = ['.', ...LOCKFILES.map(file => `:(exclude,glob)**/${file}`)]

/**
 * git for commits nobody has vouched for, refused where `run` would refuse it: no hooks, no file-system monitor, no
 * background maintenance, no submodules, no password prompt, and the environment a checked repo's tools get (`toolEnv`),
 * never the host's tokens. `env` adds what one command needs. The objects are only ever read: a checkout would run the repo's filters (LFS, a smudge command).
 */
export async function untrustedGit(args: string[], { cwd, env, signal, timeoutMs = GIT_TIMEOUT_MS }: GitOptions) {
  // no hooks, file-system monitor or submodules: `exec` gives every git that (`quietGit`)
  const isolated = ['core.quotePath=false', 'gc.auto=0', 'maintenance.auto=false']
  const cmd = ['git', ...isolated.flatMap(setting => ['-c', setting]), ...args]
  const ran = await exec(cmd, { cwd, timeoutMs, signal, env: { GIT_TERMINAL_PROMPT: '0', ...env } })
  return { ok: ran.code === 0 && !ran.timedOut, stdout: ran.stdout, stderr: ran.timedOut ? `no answer in ${timeoutMs / 1000} s` : ran.stderr.trim() }
}
const GIT_TIMEOUT_MS = 10 * 60_000
interface GitOptions {
  cwd: string
  env?: Record<string, string>
  signal?: AbortSignal
  timeoutMs?: number
}

/** A diff as git defines it, whatever the user's config says: no external diff, text conversion, colour or other prefixes. */
const PLAIN_DIFF = [
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--submodule=short',
  '--ignore-submodules=none',
  '--no-relative',
]

/**
 * What a binary file is by its name when there is nothing in it to review: pictures, fonts, sound, film, documents and archives. One NUL
 * byte, or a line in a `.gitattributes`, makes git call any file binary.
 */
const INERT_NAMES =
  'png jpg jpeg gif webp avif heic ico icns bmp tif tiff psd woff woff2 ttf otf eot mp3 mp4 m4a m4v mov webm ogg ogv wav flac pdf doc docx xls xlsx ppt pptx zip gz tgz br 7z'.split(
    ' ',
  )
export const INERT = new RegExp(`\\.(${INERT_NAMES.join('|')})$`, 'i')

/**
 * `git diff <range>` of a folder without its lockfiles, so a size cut never hides the code behind them. What git calls binary is only named:
 * who reads this has to say what it left out.
 */
export const reviewableDiff = (range: string, cwd: string, signal?: AbortSignal) =>
  untrustedGit(['diff', ...PLAIN_DIFF, '--end-of-options', range, '--', ...withoutLockfiles], { cwd, signal })

/** How much of a file that holds a NUL byte is shown: compiled code would push everything else out of sight. */
const MAX_ODD = 20_000

/** A path in a line of ours: a name can hold a line end too. */
const nameOf = (path: string) =>
  /\p{C}|[\u2028\u2029]/u.test(path) ? JSON.stringify(path).replace(/[\u2028\u2029]/g, sign => `\\u${sign.charCodeAt(0).toString(16)}`) : path

/**
 * The same for a reviewer who sees nothing else: every file is shown, whatever the change's own `.gitattributes`, or a NUL byte in it, makes
 * git call it. Only one that is inert by its name, and holds bytes that no text has, is no more than named, in `unseen`. Any other that holds such bytes is in `odd`: it comes last, and is cut. Which file is which
 * is git's to say: in the text of a diff a file can pose as another.
 */
export async function openDiff(
  range: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; stdout: string; stderr: string; unseen: string[]; odd: string[] }> {
  const diff = (...args: string[]) => untrustedGit(['diff', ...PLAIN_DIFF, '--text', ...args], { cwd, signal })
  const inert = (magic: string) => INERT_NAMES.map(name => `:(${magic}icase,glob)**/*.${name}`)
  const others = [...withoutLockfiles, ...inert('exclude,')]
  const said = async (...args: string[]) => {
    const done = await diff(...args)
    if (!done.ok) throw new RunError(done.stderr)
    return done.stdout
  }
  /** Each file of `paths` by itself, and whether it holds a NUL byte. */
  const alone = async (paths: string[]) => {
    const names = (await said('--name-only', '--no-renames', '-z', '--end-of-options', range, '--', ...paths)).split('\0').filter(Boolean)
    const files: { path: string; text: string; odd: boolean }[] = []
    for (const path of names) {
      const text = await said('--no-renames', '--end-of-options', range, '--', `:(top,literal)${path}`)
      files.push({ path, text, odd: text.includes('\0') })
    }
    return files
  }
  try {
    let stdout = await said('--end-of-options', range, '--', ...others)
    const names: string[] = []
    if (stdout.includes('\0')) {
      const files = await alone(others)
      // last, and cut, so that what can be read comes first
      const odd = files
        .filter(file => file.odd)
        .map(({ path, text }) => {
          const shown = text.slice(0, MAX_ODD).replaceAll('\0', '\uFFFD')
          return text.length > MAX_ODD
            ? `${shown}\n… (${text.length - MAX_ODD} more characters of ${nameOf(path)}, which holds bytes that no text has: reject if this is source code, or if what you can't see could matter)\n`
            : shown
        })
      names.push(...files.filter(file => file.odd).map(file => nameOf(file.path)))
      stdout = [...files.filter(file => !file.odd).map(file => file.text), ...odd].join('')
    }
    const pictures = await alone(inert(''))
    const unseen = pictures.filter(file => file.odd).map(file => nameOf(file.path))
    return {
      ok: true,
      stderr: '',
      stdout: stdout + pictures.map(file => (file.odd ? `Binary file ${nameOf(file.path)} differs\n` : file.text)).join(''),
      unseen,
      odd: names,
    }
  } catch (error) {
    if (!(error instanceof RunError)) throw error
    return { ok: false, stdout: '', stderr: error.message, unseen: [], odd: [] }
  }
}

/** What `git diff <range>` changes, by path as git stores it: every file `reviewableDiff` covers, and the lockfiles it leaves out. */
export async function changedPaths(range: string, cwd: string, signal?: AbortSignal) {
  const names = async (...args: string[]) => {
    const listed = await untrustedGit(['diff', ...PLAIN_DIFF, '--name-only', '-z', ...args], { cwd, signal })
    if (!listed.ok) throw new RunError(`git diff --name-only: ${listed.stderr}`)
    return listed.stdout.split('\0').filter(Boolean)
  }
  return {
    covered: await names('--end-of-options', range, '--', ...withoutLockfiles),
    lockfiles: await names('--no-renames', '--end-of-options', range, '--', ...LOCKFILES.map(file => `:(glob)**/${file}`)),
  }
}

export const ghBin = () => env().STANDARDS_GH_BIN

/** A byte stream as its lines, without the newlines. */
export async function* lines(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true })
    const parts = buffer.split('\n')
    buffer = parts.pop()!
    yield* parts
  }
  if (buffer) yield buffer
}

/**
 * Runs `cmd` in `cwd` until it exits, `timeoutMs` passes or `signal` aborts. It runs in its own process group, so a
 * deadline also stops what it started (a package manager's eslint, tsc), not only the command itself. It gets
 * `toolEnv(env)`: the checked repo's code runs here, so the host's tokens are never passed. A `git` is refused where `run`
 * would refuse it.
 */
export async function exec(
  cmd: string[],
  options: { cwd?: string; timeoutMs: number; env?: Record<string, string>; signal?: AbortSignal; graceMs?: number },
): Promise<Ran> {
  return guardedExec(cmd, options)
}

/** `exec`, also without a deadline: for the LFS fetch of a command that has none. */
async function guardedExec(
  cmd: string[],
  { cwd, timeoutMs, env, signal, graceMs }: { cwd?: string; timeoutMs?: number; env?: Record<string, string>; signal?: AbortSignal; graceMs?: number },
): Promise<Ran> {
  noRepoCode(cmd, cwd)
  if (cmd[0] !== 'git') return spawned(cmd, { cwd, env: toolEnv(env), timeoutMs, signal, graceMs })
  const args = cmd.slice(1)
  await refuseSettings(args, cwd, toolEnv(env))
  // a token the caller gave goes only where `run` would send one
  const given = toolEnv(env)
  const quiet = quietGit((await reachesGithub(args, cwd)) ? given : withoutTokens(given))
  // the deadline is the whole command's, what is downloaded for it included
  const deadline = deadlineOf(timeoutMs)
  const environment = await guardLfs({ args, cwd, env: quiet, cloneOf: cloneSource('git', args) }, { env: quietGit(given), deadline, signal })
  return spawned(cmd, { cwd, env: environment, timeoutMs: deadline && leftOf(deadline), signal, graceMs })
}

async function spawned(
  cmd: string[],
  { cwd, env, ...limits }: { cwd?: string; env: Record<string, string>; timeoutMs?: number; signal?: AbortSignal; graceMs?: number },
): Promise<Ran> {
  let proc: Bun.Subprocess<'ignore', 'pipe', 'pipe'>
  try {
    proc = Bun.spawn(cmd, { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', detached: true })
  } catch (error) {
    return { code: 127, stdout: '', stderr: (error as Error).message, timedOut: false, ms: 0 }
  }
  return supervised(proc, limits)
}

/** `exec` for a caller that made the whole environment itself: the program gets `env` and nothing of this process's. */
export const execOnly = (argv: string[], { cwd, env, timeoutMs }: { cwd: string; env: Record<string, string>; timeoutMs: number }) =>
  spawned(argv, { cwd, env, timeoutMs })
