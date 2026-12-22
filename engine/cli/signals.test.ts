import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

// Stopping a command ends what it downloads for a checkout, which runs in a process group the signal doesn't reach. git-lfs
// and ssh are stand-ins that note their process and never answer; the signal goes to the command alone.

const CLI = join(import.meta.dir, 'standards.ts')
let dir = ''
let pids = ''

async function script(name: string, body: string) {
  const path = join(dir, name)
  await mkdir(join(path, '..'), { recursive: true })
  await Bun.write(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
  return path
}

function git(cwd: string, env: Record<string, string>, ...args: string[]) {
  const settings = ['user.name=t', 'user.email=t@example.com', 'commit.gpgsign=false']
  const ran = Bun.spawnSync(['git', ...settings.flatMap(setting => ['-c', setting]), ...args], { cwd, env: { ...process.env, ...env } })
  if (ran.exitCode) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`)
}

/** The environment of a command whose ssh serves the repository from a folder, once or each time. */
const given = (ssh: 'serves' | 'serves-once') => ({
  ...process.env,
  GIT_SSH_COMMAND: join(dir, `${ssh}.sh`),
  GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}`,
})

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'standards-signals-')))
  pids = join(dir, 'pids')
  const source = join(dir, 'source')
  await mkdir(source)
  git(source, {}, 'init', '-q', '-b', 'main')
  git(source, {}, 'config', 'uploadpack.allowFilter', 'true')
  git(source, {}, 'config', 'uploadpack.allowAnySHA1InWant', 'true')
  await Bun.write(join(source, '.gitattributes'), '*.bin filter=lfs -text\n')
  await Bun.write(join(source, 'a.bin'), `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 6\n`)
  git(source, {}, 'add', '.')
  git(source, {}, 'commit', '-qm', 'one')

  const hang = `echo $$ >> ${pids}; exec sleep 30`
  // git first asks the program which ssh it is (-G), which connects nowhere
  const upload = 'for last; do :; done; case "$last" in git-upload-pack*) ;; *) exit 0 ;; esac'
  await script('serves.sh', `${upload}\nexec git upload-pack ${source}`)
  const served = join(dir, 'served')
  await script('serves-once.sh', `${upload}\nif [ -e ${served} ]; then ${hang}; fi\ntouch ${served}; exec git upload-pack ${source}`)
  await script('bin/git-lfs', hang)
  await Bun.write(join(dir, 'gitconfig'), '[credential]\n\thelper =\n[filter "lfs"]\n\tsmudge = cat\n')

  const write = (path: string, text: string) => Bun.write(join(dir, 'ws', path), text)
  await write('packs/kit/pack.yml', 'id: kit\nversion: 1\ntitle: Kit\nitems: [logo]\n')
  await write(
    'packs/kit/items/logo/item.yml',
    'id: logo\nversion: 1\ntitle: Logo\nwhy: because\napplies_to: [repo]\ncategory: brand\nseverity: must\ncheck: { kind: repo, expect: [{ file: logo.svg }] }\n',
  )
  await write('workers.yml', '- { id: w, runtime: claude-code, model: haiku }\n')
})
afterAll(() => rm(dir, { recursive: true, force: true }))

/** A checkout at `path` of the source served as `acme/house`, with nothing checked out. */
const clone = (path: string, ...options: string[]) =>
  git(dir, given('serves'), 'clone', '-q', '--no-checkout', ...options, 'git@github.com:acme/house.git', path)

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Runs `standards <args>`, sends it SIGINT once a stand-in hangs, and expects it and the stand-in to be gone soon. */
async function interrupted(args: string[], ssh: 'serves' | 'serves-once') {
  await Bun.write(pids, '')
  const proc = Bun.spawn([process.execPath, CLI, ...args, '--workspace', join(dir, 'ws')], { env: given(ssh), stdout: 'ignore', stderr: 'ignore' })
  const noted = async () => (await Bun.file(pids).text()).trim().split('\n').filter(Boolean).map(Number)
  try {
    while (!(await noted()).length && proc.exitCode === null) await Bun.sleep(50)
    const [pid] = await noted()
    expect(pid).toBeDefined()
    proc.kill('SIGINT')
    expect(await Promise.race([proc.exited.then(() => 'ended'), Bun.sleep(5000).then(() => 'still running')])).toBe('ended')
    for (let tries = 0; alive(pid!) && tries < 40; tries++) await Bun.sleep(50)
    expect(alive(pid!)).toBe(false)
  } finally {
    proc.kill('SIGKILL')
    for (const pid of await noted()) if (alive(pid)) process.kill(pid, 'SIGKILL')
  }
}

test('stopping a fix ends the LFS download for its worktree', async () => {
  const path = join(dir, 'checkout')
  clone(path)
  await Bun.write(
    join(dir, 'ws/businesses/acme.yml'),
    `id: acme\nname: Acme\nassets:\n  - { id: code, kind: repo, repo: acme/house, path: ${path} }\npacks: [kit]\nworker: w\n`,
  )
  await interrupted(['fix', 'acme', 'code', 'kit/logo', '--worker', 'w'], 'serves')
}, 30_000)

/** Gives the workspace a git pack source, and says where `packs sync` keeps it, with nothing there yet. */
async function source() {
  await Bun.write(join(dir, 'ws/packs.yml'), '- { id: house, git: "git@github.com:acme/house.git" }\n')
  const path = join(dir, 'ws/.state/pack-sources/house')
  await rm(path, { recursive: true, force: true })
  return path
}

test('stopping a command ends its LFS download', async () => {
  await source()
  await interrupted(['packs', 'sync'], 'serves')
}, 30_000)

test('stopping a command ends the fetch of what a partial clone left out', async () => {
  clone(await source(), '--filter=blob:none')
  // the sync's own fetch is answered, the one for the missing files never
  await interrupted(['packs', 'sync'], 'serves-once')
}, 30_000)
