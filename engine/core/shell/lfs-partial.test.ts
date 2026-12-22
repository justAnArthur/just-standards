import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { exec } from './index.ts'

// What deciding whether a tree has LFS files costs a partial clone: each connection to the repository is a line of the log
// of the ssh that serves it from a folder. git-lfs is a stand-in that reads the size of every file, as git-lfs does.

const FILES = 2000
const pointer = (i: number) => `version https://git-lfs.github.com/spec/v1\noid sha256:${i.toString(16).padStart(64, '0')}\nsize 6\n`

let dir = ''
let log = ''
let restore = () => {}

async function script(name: string, body: string) {
  const path = join(dir, name)
  await mkdir(join(path, '..'), { recursive: true })
  await Bun.write(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
}

function git(cwd: string, args: string[], input?: string) {
  const settings = ['user.name=t', 'user.email=t@example.com', 'commit.gpgsign=false', 'filter.lfs.smudge=cat', 'filter.lfs.process=']
  const ran = Bun.spawnSync(['git', ...settings.flatMap(setting => ['-c', setting]), ...args], {
    cwd,
    env: { ...process.env },
    stdin: new Blob([input ?? '']),
  })
  if (ran.exitCode) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`)
  return ran.stdout.toString()
}

/** A repository the ssh stand-in serves as `acme/<name>`, with `files` in one commit. */
function serve(name: string, files: Record<string, string>) {
  const source = join(dir, name)
  git(dir, ['init', '-q', '-b', 'main', source])
  git(source, ['config', 'uploadpack.allowFilter', 'true'])
  git(source, ['config', 'uploadpack.allowAnySHA1InWant', 'true'])
  const stream = Object.entries(files).map(([path, text]) => `M 100644 inline ${path}\ndata ${Buffer.byteLength(text)}\n${text}\n`)
  git(source, ['fast-import', '--quiet'], `commit refs/heads/main\ncommitter t <t@example.com> 0 +0000\ndata 3\none\n${stream.join('')}\n`)
}

const many = (name: (i: number) => string, text: (i: number) => string, count = FILES) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [name(i), text(i)]))

const ATTRIBUTES = { '.gitattributes': '[attr]large filter=lfs -text\n', 'assets/.gitattributes': '*.bin large\n' }
const PLAIN = {
  ...many(
    i => `src/${i}.txt`,
    i => `file ${i}\n`,
  ),
  '.gitattributes': '*.txt text\n',
}
const LFS = {
  ...ATTRIBUTES,
  ...many(i => `assets/${i}.bin`, pointer, FILES / 2),
  ...many(
    i => `src/${i}.txt`,
    i => `file ${i}\n`,
    FILES / 2,
  ),
}

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'standards-lfs-partial-')))
  log = join(dir, 'log')
  // git first asks the program which ssh it is (-G), which connects nowhere
  await script(
    'ssh.sh',
    `for last; do :; done; case "$last" in git-upload-pack*) ;; *) exit 0 ;; esac
echo connected >> ${log}; name=\${last##*/}; exec git upload-pack ${dir}/\${name%.git\\'}`,
  )
  await script('bin/git-lfs', `echo "lfs $1" >> ${log}; git ls-tree -r -l --full-tree "$3" > /dev/null`)
  const config = join(dir, 'gitconfig')
  await Bun.write(config, '[credential]\n\thelper =\n[filter "lfs"]\n\tsmudge = cat\n')
  restore = setEnv({
    GIT_SSH_COMMAND: join(dir, 'ssh.sh'),
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: '1',
    PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}`,
  })
  serve('plain', PLAIN)
  serve('large', LFS)
})
afterAll(async () => {
  restore()
  await rm(dir, { recursive: true, force: true })
})

/** A partial clone of `acme/<name>` with nothing checked out, and the log emptied. */
async function partial(name: string) {
  const clone = await mkdtemp(join(dir, 'clone-'))
  git(dir, ['clone', '-q', '--no-checkout', '--filter=blob:none', `git@github.com:acme/${name}.git`, clone])
  expect(git(clone, ['rev-list', '--objects', '--missing=print', 'HEAD']).match(/^\?/gm)!.length).toBeGreaterThan(FILES / 2)
  await Bun.write(log, '')
  return clone
}

/** The origin moved off GitHub, what was left out still coming from there. */
function originElsewhere(clone: string) {
  git(clone, ['remote', 'rename', 'origin', 'upstream'])
  git(clone, ['remote', 'add', 'origin', 'https://git.example/acme/site.git'])
}

/** As `exec` passes a checked repo's tools no variable of git's, the stand-ins are named for the command. */
const given = (config = join(dir, 'gitconfig')) => ({ GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_SSH_COMMAND: join(dir, 'ssh.sh') })

const addWorktree = (clone: string, config?: string) =>
  exec(['git', 'worktree', 'add', '--detach', '--quiet', join(clone, 'wt'), 'HEAD'], { cwd: clone, timeoutMs: 60_000, env: given(config) })
const logged = async () => (await Bun.file(log).text()).trim().split('\n')
const connections = async () => (await logged()).filter(line => line === 'connected').length

describe('a partial clone', () => {
  test('without LFS files is checked out with no connection a file', async () => {
    const clone = await partial('plain')
    expect((await addWorktree(clone)).code).toBe(0)
    // the .gitattributes files, and the checkout's own fetch
    expect(await connections()).toBeLessThanOrEqual(3)
  }, 60_000)

  test('with LFS files fetches them with no connection a file', async () => {
    const clone = await partial('large')
    expect((await addWorktree(clone)).code).toBe(0)
    expect(await logged()).toContain('lfs fetch')
    expect(await connections()).toBeLessThanOrEqual(4)
  }, 60_000)

  test('with LFS files and an origin off GitHub is refused, with no connection a file', async () => {
    const clone = await partial('large')
    originElsewhere(clone)
    await expect(addWorktree(clone)).rejects.toThrow(/it has LFS files \(assets\/0\.bin.* and 997 more\)/)
    expect(await connections()).toBeLessThanOrEqual(3)
  }, 60_000)

  test('without LFS files and an origin off GitHub is checked out', async () => {
    const clone = await partial('plain')
    originElsewhere(clone)
    expect((await addWorktree(clone)).code).toBe(0)
    expect(await connections()).toBeLessThanOrEqual(3)
  }, 60_000)
})

describe('attributes outside the tree, with an origin off GitHub', () => {
  /** A full clone of a repository with a pointer file that no `.gitattributes` of its own hands to git-lfs. */
  async function bare() {
    const clone = await mkdtemp(join(dir, 'clone-'))
    await rm(join(dir, 'unmarked'), { recursive: true, force: true })
    serve('unmarked', { 'a.bin': pointer(1) })
    git(dir, ['clone', '-q', '--no-checkout', 'git@github.com:acme/unmarked.git', clone])
    git(clone, ['remote', 'set-url', 'origin', 'https://git.example/acme/site.git'])
    return clone
  }

  test('a pointer nothing hands to git-lfs is checked out as it is', async () => {
    expect((await addWorktree(await bare())).code).toBe(0)
  })

  test("the checkout's info/attributes turns LFS on, and it is refused", async () => {
    const clone = await bare()
    await Bun.write(join(clone, '.git/info/attributes'), '*.bin filter=lfs\n')
    await expect(addWorktree(clone)).rejects.toThrow(/it has LFS files \(a\.bin\)/)
  })

  test("so does the user's core.attributesFile", async () => {
    const clone = await bare()
    const attributes = join(dir, 'attributes')
    await Bun.write(attributes, '*.bin filter=lfs\n')
    const config = join(dir, 'gitconfig-attributes')
    await Bun.write(config, `${await Bun.file(join(dir, 'gitconfig')).text()}[core]\n\tattributesFile = ${attributes}\n`)
    await expect(addWorktree(clone, config)).rejects.toThrow(/it has LFS files \(a\.bin\)/)
  })
})

test('a repository with no commit is said to have none', async () => {
  const empty = await mkdtemp(join(dir, 'empty-'))
  git(empty, ['init', '-q', '-b', 'main'])
  git(empty, ['remote', 'add', 'origin', 'https://github.com/acme/site.git'])
  const added = exec(['git', 'worktree', 'add', join(empty, 'wt')], { cwd: empty, timeoutMs: 60_000, env: given() })
  await expect(added).rejects.toThrow(`${empty} has no commit yet, so there is nothing to check out`)
})
