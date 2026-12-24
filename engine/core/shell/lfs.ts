import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { addressOf, ask, commandOf, folderOf, onGithub, promisorOf, type Where, withSettings } from './checkout.ts'
import { type Deadline, leftOf, supervised } from './supervised.ts'

// Git LFS downloads while a checkout writes files, from the address the checked-out tree's `.lfsconfig` names. Settings
// from git's config come before that file, so a checkout is told the address of its origin, and refused where the tree
// names one elsewhere. Without an origin on GitHub nothing is downloaded, so a tree with LFS files is refused too: its
// files would be pointers.

/** git's commands that write files through a checkout's filters. */
const CHECKS_OUT = new Set(
  'am apply archive checkout cherry-pick clone merge pull read-tree rebase reset restore revert sparse-checkout stash submodule switch'.split(' '),
)

/** The keys of `.lfsconfig` that say where git-lfs goes. */
const ADDRESS = /^(lfs\.(url|pushurl)|remote\..+\.lfs(url|pushurl))$/i

/** git's credential helper that answers with the command's own token, which it reads from the environment when asked. */
const TOKEN_HELPER = `!f() { test "$1" = get && printf 'username=x-access-token\\npassword=%s\\n' "\${GH_TOKEN:-$GITHUB_TOKEN}"; }; f`

/** A pointer file is smaller than this: Git LFS's specification. */
const POINTER_BYTES = 1024

/** The LFS endpoint of the GitHub repository at `address`; undefined for an address anywhere else. */
export function lfsEndpoint(address: string) {
  const [, owner, name] = (onGithub(address) && /github\.com(?::\d+)?[/:]+([^/]+)\/([^/]+?)(?:\.git)?\/*$/i.exec(address)) || []
  return name ? `https://github.com/${owner}/${name}.git/info/lfs` : undefined
}

interface Guarded {
  /** git's arguments, after `git`; undefined for gh, which runs git itself. */
  args: string[] | undefined
  cwd: string | undefined
  /** The command's own environment. */
  env: Record<string, string>
  /** The address a clone is made from. */
  cloneOf?: string
  /** The command's environment with its sign-in, and its limits, for what a look into a partial clone fetches. */
  signIn?: Record<string, string>
  deadline?: Deadline
  signal?: AbortSignal
}

/** Where to look into a commit's files, and how what a partial clone left out is fetched. */
type Look = Where & Pick<Guarded, 'signIn' | 'deadline' | 'signal'>

/**
 * The environment for a command that may check files out or download their LFS files (`git lfs fetch`), so that git-lfs
 * goes to the origin's repository on GitHub and nowhere else; a fetch that was given a token signs in there with it.
 * With an origin elsewhere nothing is downloaded. `refused` instead, where a tree being checked out names an address
 * outside GitHub, or has LFS files that would be left as pointers. A command that does neither gets `env` as it is.
 */
export async function lfsGuard({ args, cwd, env, cloneOf, signIn, deadline, signal }: Guarded): Promise<{ env: Record<string, string> } | { refused: string }> {
  const { globals, rest } = commandOf(args ?? [])
  const [command = ''] = rest
  const fetches = command === 'lfs' && rest[1] === 'fetch'
  const writes = fetches || (command === 'worktree' ? rest[1] === 'add' : command === 'cat-file' ? rest.includes('--filters') : CHECKS_OUT.has(command))
  // gh may check out in the folder it is started in
  if (cloneOf === undefined && !(args ? writes : cwd !== undefined)) return { env }

  const where: Where = { cwd: cloneOf === undefined ? cwd : '/', env }
  const inside = cloneOf === undefined ? globals : []
  const address = await addressOf(cloneOf ?? 'origin', where, inside)
  const endpoint = lfsEndpoint(address)
  let pinned: Record<string, string> = { ...env, GIT_LFS_SKIP_SMUDGE: '1' }
  if (endpoint) {
    const remotes = cloneOf === undefined ? (await ask([...inside, 'remote'], where)).stdout.split('\n').filter(Boolean) : ['origin', 'upstream']
    const keys = ['lfs.url', 'lfs.pushurl', ...remotes.flatMap(remote => [`remote.${remote}.lfsurl`, `remote.${remote}.lfspushurl`])]
    const settings = keys.map((key): [string, string] => [key, endpoint])
    // LFS files are wanted from this origin: neither the environment nor a `--skip-smudge` install leaves pointers
    const { GIT_LFS_SKIP_SMUDGE: _, ...own } = env
    const filters = await ask([...inside, 'config', '-z', '--get-regexp', '^filter\\.lfs\\.(smudge|process)$'], where)
    // git takes a key's last value
    const set = new Map(
      filters.stdout
        .split('\0')
        .filter(Boolean)
        .map(setting => setting.split('\n') as [string, string]),
    )
    for (const [key, value] of set) if (/ --skip(?= |$)/.test(value)) settings.push([key, value.replace(/ --skip(?= |$)/, '')])
    // the fetch runs nothing of the repo's, so it alone signs in
    if (fetches && (env.GH_TOKEN || env.GITHUB_TOKEN))
      settings.push(['credential.https://github.com.helper', ''], ['credential.https://github.com.helper', TOKEN_HELPER])
    pinned = withSettings(own, settings)
  }

  // a clone's tree isn't here yet, and gh says nothing of what it checks out; --no-checkout writes no files
  if (cloneOf !== undefined || !args || rest.includes('--no-checkout')) return { env: pinned }
  // `lfs fetch <remote> <commit>` names its commits after the remote
  const look = { ...where, signIn, deadline, signal }
  const refused = await unfit(fetches ? rest.slice(2) : rest, look, globals, folderOf(args, cwd), endpoint ? undefined : nextStep(address))
  return refused ? { refused } : { env: pinned }
}

/** The commits `git worktree add` may check out, for `args` (git's own); none for any other command, or one that writes no files. */
export async function addedToWorktree(args: string[], where: Where) {
  const { globals, rest } = commandOf(args)
  if (rest[0] !== 'worktree' || rest[1] !== 'add' || rest.includes('--no-checkout')) return []
  return commits(rest, where, globals)
}

/**
 * Whether checking out `commit` downloads LFS files from GitHub: git-lfs is set up, origin is there and the tree has pointers.
 * A partial clone then gets every file it left out of the commit, in one fetch: git-lfs reads the size of each, also of
 * those a sparse checkout leaves out, and git would otherwise fetch them one by one. `failed` says why git couldn't look.
 */
export async function downloadsLfs(commit: string, where: Look) {
  if (!(await ask(['config', '--get-regexp', '^filter\\.lfs\\.(smudge|process)$'], where)).stdout.trim()) return false
  if (!lfsEndpoint(await addressOf('origin', where))) return false
  const found = await pointers(commit, where, [])
  if ('failed' in found) return found
  if (!found.files.length) return false
  return (await fetchLeftOut(commit, where, [])) ?? true
}

/** How long git has to read a whole tree, which a big one takes longer to answer than a question about settings. */
const READ_TIMEOUT_MS = 60_000

/** How long a partial clone's fetch has, for a command that says no limit. */
const FETCH_TIMEOUT_MS = 10 * 60_000

/**
 * Fetches, in one request to the promisor remote, what a partial clone left out of `commit`'s tree: all of it, or those of
 * the `wanted` objects. git would fetch each as it is read, a connection apiece. Says why where it can't.
 */
async function fetchLeftOut(commit: string, where: Look, globals: string[], wanted?: string[]): Promise<{ failed: string } | undefined> {
  const promisors = '^(extensions\\.partialclone|remote\\..*\\.(promisor|partialclonefilter))$'
  const listed = await ask([...globals, 'config', '-z', '--get-regexp', promisors], where)
  const remotes = new Set(
    listed.stdout.split('\0').flatMap(setting => {
      const [key = '', value = ''] = setting.split('\n')
      return promisorOf({ key, value }) ?? []
    }),
  )
  if (!remotes.size) return undefined
  // --missing=print fetches nothing
  const walked = await ask([...globals, 'rev-list', '--objects', '--no-walk', '--missing=print', '--end-of-options', commit], where, READ_TIMEOUT_MS)
  if (walked.code !== 0) return { failed: walked.stderr }
  const missing = new Set(walked.stdout.split('\n').flatMap(line => (line.startsWith('?') ? [line.slice(1)] : [])))
  const oids = wanted ? wanted.filter(oid => missing.has(oid)) : [...missing]
  if (!oids.length) return undefined

  const { cwd, signIn = where.env, deadline, signal } = where
  let failed = ''
  for (const remote of remotes) {
    // as git makes its own fetch of what is missing
    const fetch = ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--recurse-submodules=no', '--filter=blob:none', '--stdin']
    const cmd = ['git', ...globals, '-c', 'fetch.negotiationAlgorithm=noop', ...fetch, '--end-of-options', remote]
    const stdin = new Blob([`${oids.join('\n')}\n`])
    const timeoutMs = deadline ? leftOf(deadline) : FETCH_TIMEOUT_MS
    const ran = await supervised(Bun.spawn(cmd, { cwd, env: signIn, stdin, stdout: 'pipe', stderr: 'pipe', detached: true }), { timeoutMs, signal })
    if (ran.code === 0 && !ran.timedOut) return undefined
    failed = ran.timedOut ? `no answer in ${(deadline?.ms ?? FETCH_TIMEOUT_MS) / 1000} s` : signal?.aborted ? 'stopped' : ran.stderr.trim()
  }
  return { failed: `the files a partial clone left out couldn't be fetched: ${failed}` }
}

/**
 * The paths among `files` that a checkout of `commit` hands to the `lfs` filter, as git's attributes say: the tree's own
 * `.gitattributes` files, read from an index of the commit, and those outside it, which a checkout here applies too
 * (`$GIT_DIR/info/attributes`, `core.attributesFile`, the system's).
 */
async function filtered(commit: string, files: string[], where: Where, globals: string[]): Promise<Set<string> | { failed: string }> {
  // check-attr takes paths from the folder it is in
  const up = (await ask([...globals, 'rev-parse', '--show-cdup'], where)).stdout.trim()
  const at = up ? [...globals, '-C', up] : globals
  const dir = await mkdtemp(join(tmpdir(), 'standards-attributes-'))
  try {
    const own = { ...where, env: { ...where.env, GIT_INDEX_FILE: join(dir, 'index') } }
    const read = await ask([...at, 'read-tree', commit], own, READ_TIMEOUT_MS)
    if (read.code !== 0) return { failed: read.stderr }
    const paths = files.map(path => `${path}\0`).join('')
    const asked = await ask([...at, 'check-attr', '--cached', '-z', '--stdin', 'filter'], own, READ_TIMEOUT_MS, { input: paths })
    if (asked.code !== 0) return { failed: asked.stderr }
    // path, attribute and value, each ended by a NUL
    const fields = asked.stdout.split('\0')
    return new Set(fields.filter((_, i) => i % 3 === 0 && fields[i + 2] === 'lfs'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The text of each of the small blobs among `oids`, by object name. */
async function smallBlobs(oids: string[], where: Where, globals: string[]): Promise<Map<string, string> | { failed: string }> {
  // latin1, a character a byte: `--batch` gives each blob's size in bytes
  const fed = (args: string[], input: string[]) =>
    ask([...globals, 'cat-file', ...args], where, READ_TIMEOUT_MS, { input: input.join('\n'), encoding: 'latin1' })
  const sized = await fed(['--batch-check=%(objectname) %(objectsize)'], oids)
  if (sized.code !== 0) return { failed: sized.stderr }
  const small = sized.stdout.split('\n').flatMap(line => {
    const [oid, size] = line.split(' ')
    return oid && Number(size) < POINTER_BYTES ? [oid] : []
  })
  const read = await fed(['--batch'], small)
  if (read.code !== 0) return { failed: read.stderr }
  const found = new Map<string, string>()
  for (let at = 0; at < read.stdout.length;) {
    const end = read.stdout.indexOf('\n', at)
    const [oid = '', , size] = read.stdout.slice(at, end).split(' ')
    found.set(oid, read.stdout.slice(end + 1, end + 1 + Number(size)))
    at = end + 2 + Number(size)
  }
  return found
}

/**
 * The pointer files in the tree of `commit` that a checkout would have git-lfs replace, or why git couldn't look. No file is
 * read but the `.gitattributes` ones and those the `lfs` filter is for, and a partial clone fetches each kind at once.
 */
async function pointers(commit: string, where: Look, globals: string[]): Promise<{ files: string[] } | { failed: string }> {
  const tree = await ask([...globals, 'ls-tree', '-r', '-z', '--full-tree', commit], where, READ_TIMEOUT_MS)
  if (tree.code !== 0) return { failed: tree.stderr }
  const files = new Map(
    tree.stdout.split('\0').flatMap(entry => {
      const [, oid, path] = /^100\d+ blob (\w+)\t(.+)$/s.exec(entry) ?? []
      return oid && path ? [[path, oid] as const] : []
    }),
  )
  const attributes = [...files].flatMap(([path, oid]) => (basename(path) === '.gitattributes' ? [oid] : []))
  const unread = await fetchLeftOut(commit, where, globals, attributes)
  if (unread) return unread
  const lfs = await filtered(commit, [...files.keys()], where, globals)
  if ('failed' in lfs) return lfs
  if (!lfs.size) return { files: [] }
  const oids = [...lfs].map(path => files.get(path)!)
  const unfetched = await fetchLeftOut(commit, where, globals, oids)
  if (unfetched) return unfetched
  const blobs = await smallBlobs(oids, where, globals)
  if ('failed' in blobs) return blobs
  // a long file that only quotes a pointer isn't one
  const pointer = (text = '') => /^version https:\/\/git-lfs\.github\.com\/spec\/v1/m.test(text) && /^oid sha256:[0-9a-f]{64}/m.test(text)
  return { files: [...lfs].filter(path => pointer(blobs.get(files.get(path)!))) }
}

/** The commits a command names, as far as they can be told before it runs; HEAD where it names none. */
async function commits(rest: string[], where: Where, globals: string[]) {
  const end = rest.indexOf('--')
  const given = rest.slice(1, end < 0 ? undefined : end)
  let names = given.map(arg => (arg === '-' ? '@{-1}' : arg.replace(/^--source=/, ''))).filter(arg => !arg.startsWith('-'))
  // `worktree add <path>` checks out the branch of the path's name, when there is one
  if (rest[0] === 'worktree') names = [...names.slice(2), basename(names[1] ?? '')].filter(Boolean)
  const found = new Set<string>()
  for (const name of names) {
    let answer = await ask([...globals, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`], where)
    // a branch only a remote has is checked out by its name too
    if (answer.code !== 0) answer = await ask([...globals, 'for-each-ref', '--format=%(objectname)', `refs/remotes/*/${name}`], where)
    for (const sha of answer.stdout.split('\n')) if (sha.trim()) found.add(sha.trim())
  }
  return found.size ? [...found] : ['HEAD']
}

/** An ssh address whose host is an alias of the user's for github.com, as `git@github.com-work:owner/name`. */
const SSH_ALIAS = /^(?:ssh:\/\/(?:[^@/]+@)?|(?:[^@/:]+@)?)(github(?:\.com)?[-_][\w.-]+)[:/]/i

/** What to do where nothing is downloaded from the origin at `address`. */
function nextStep(address: string) {
  const [, alias] = SSH_ALIAS.exec(address) ?? []
  if (alias)
    return `origin's host ${alias} is an ssh alias: give origin the repository's https address on github.com, and sign in to the account the alias is for with gh (gh auth login)`
  return 'Point origin at the repository on github.com'
}

/**
 * Why a tree a command checks out may not be, read from git's objects: its `.lfsconfig` names an address outside GitHub,
 * or it has LFS files and nothing is downloaded from origin, where `elsewhere` says what to do about that.
 */
async function unfit(rest: string[], where: Look, globals: string[], at: string, elsewhere: string | undefined) {
  for (const commit of await commits(rest, where, globals)) {
    const tree = await ask([...globals, 'ls-tree', '-z', '--full-tree', commit], where)
    // no such commit: the command says so itself
    if (tree.code !== 0) continue
    if (elsewhere) {
      const found = await pointers(commit, where, globals)
      if ('failed' in found) return `no checkout of ${commit} in ${at}: git can't tell whether it has LFS files: ${found.failed}`
      const { files } = found
      if (files.length)
        return `no checkout of ${commit} in ${at}: it has LFS files (${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}), which are downloaded only from a repository on github.com, and origin isn't one: they would be left as pointers. ${elsewhere}`
    }
    // in any case of letters: on a disk that ignores it, git-lfs reads the file all the same
    const entry = tree.stdout.split('\0').find(line => line.split('\t')[1]?.toLowerCase() === '.lfsconfig')
    if (!entry) continue
    const [mode, , object = ''] = entry.split('\t')[0]!.split(' ')
    const no = `no checkout of ${commit} in ${at}: its .lfsconfig`
    const listed = mode === '120000' ? undefined : await ask([...globals, 'config', '--blob', object, '--list', '-z'], where)
    if (listed?.code !== 0) return `${no} is not a file git can read as settings. Make it a plain config file in the repository, or remove it`
    for (const setting of listed.stdout.split('\0').filter(Boolean)) {
      const [key = '', ...value] = setting.split('\n')
      const address = value.join('\n')
      if (ADDRESS.test(key) && !onGithub(address))
        return `${no} sets ${key} to ${address.replace(/\/\/[^/@]*@/, '//')}, which is not on github.com. Remove that setting from .lfsconfig in the repository, or point it at the repository on github.com`
    }
  }
  return undefined
}
