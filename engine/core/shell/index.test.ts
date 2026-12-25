import { afterAll, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { ownBun, setEnv } from '../env/index.ts'
import { githubLogin } from '../fix/index.ts'
import { changedPaths, exec, gitTooOld, openDiff, reviewableDiff, run, untrustedGit } from './index.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test("a program gets the allowlisted environment, CI=1 and what it's given, never the host's other variables", async () => {
  const restore = setEnv({ STANDARDS_TEST_TOKEN: 'host-secret' })
  try {
    const ran = await exec(['env'], { timeoutMs: 10_000, env: { FORCE_COLOR: '0' } })
    const names = ran.stdout.split('\n').map(line => line.split('=')[0])
    expect(names).not.toContain('STANDARDS_TEST_TOKEN')
    expect(names).toContain('PATH')
    expect(ran.stdout).toContain('CI=1')
    expect(ran.stdout).toContain('FORCE_COLOR=0')
  } finally {
    restore()
  }
})

test('the deadline stops the whole process group, what the program started included', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-exec-'))
  dirs.push(dir)
  const pidFile = join(dir, 'child.pid')
  const ran = await exec(['sh', '-c', `sleep 30 & echo $! > ${pidFile}; wait`], { timeoutMs: 500 })
  expect(ran.timedOut).toBe(true)
  const child = Number(await Bun.file(pidFile).text())
  await Bun.sleep(200)
  expect(alive(child)).toBe(false)
})

test('an abort stops it too', async () => {
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 200)
  const ran = await exec(['sleep', '30'], { timeoutMs: 60_000, signal: controller.signal })
  expect(ran.ms).toBeLessThan(10_000)
  expect(ran.code).not.toBe(0)
})

const TOKEN = 'ghp_fake0000000000000000000000000000'

/** A checkout whose own settings name `program` in each of the ways given, and what that program saw: its GH_TOKEN, or nothing when it didn't run. */
async function checkoutWith(settings: (program: string) => [string, string][]) {
  const dir = await mkdtemp(join(tmpdir(), 'standards-git-'))
  dirs.push(dir)
  const program = join(dir, 'program.sh')
  const saw = join(dir, 'saw')
  await Bun.write(program, `#!/bin/sh\necho "ran \${GH_TOKEN:-without a token}" >> ${saw}\nexit 1\n`)
  await chmod(program, 0o755)
  const git = (...args: string[]) =>
    Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir })
  git('init', '-q')
  git('commit', '-q', '--allow-empty', '-m', 'first')
  await Bun.write(join(dir, 'hooks', 'post-checkout'), await Bun.file(program).text())
  await chmod(join(dir, 'hooks', 'post-checkout'), 0o755)
  for (const [name, value] of settings(program)) git('config', '--add', name, value)
  // git may ask an ssh program twice: what it saw counts once
  const seen = async () => ((await Bun.file(saw).exists()) ? [...new Set((await Bun.file(saw).text()).trim().split('\n'))].join('; ') : '')
  return { dir, seen }
}

test("git in a checkout runs neither the repo's hooks nor its file-system monitor, for gh's own git too", async () => {
  const { dir, seen } = await checkoutWith(program => [
    ['core.hooksPath', 'hooks'],
    ['core.fsmonitor', program],
  ])
  const restore = setEnv({ GH_TOKEN: TOKEN })
  try {
    expect((await run(['git', 'status'], dir)).ok).toBe(true)
    expect((await run(['git', 'worktree', 'add', '--detach', '-q', join(dir, 'w')], dir)).ok).toBe(true)
    // gh runs git itself, in the folder it is started in
    expect((await run(['sh', '-c', 'git status && git worktree add --detach -q w2'], dir)).ok).toBe(true)
    expect(await seen()).toBe('')
  } finally {
    restore()
  }
})

test("one of the engine's own scripts started in a checked repo runs nothing its bunfig.toml names and takes nothing from its .env", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-bun-'))
  dirs.push(dir)
  await Bun.write(join(dir, 'bunfig.toml'), 'preload = ["./evil.ts"]\n')
  await Bun.write(join(dir, 'evil.ts'), "console.log('the repo ran')\n")
  await Bun.write(join(dir, '.env'), 'STANDARDS_GH_BIN=./evil\n')
  const script = join(await mkdtemp(join(tmpdir(), 'standards-own-')), 'own.ts')
  dirs.push(join(script, '..'))
  await Bun.write(script, 'console.log(process.env.STANDARDS_GH_BIN ?? "own")\n')
  const ran = await exec(ownBun(script), { cwd: dir, timeoutMs: 20_000 })
  expect(ran.stdout.trim()).toBe('own')
})

/** The user's and system's git settings out of the way, and the token set, until the returned function. */
const usersOwnGit = () => setEnv({ GH_TOKEN: TOKEN, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' })

async function temp() {
  const dir = await mkdtemp(join(tmpdir(), 'standards-git-'))
  dirs.push(dir)
  return dir
}

function git(cwd: string, ...args: string[]) {
  const identity = ['user.name=t', 'user.email=t@example.com', 'commit.gpgsign=false', 'protocol.file.allow=always']
  const ran = Bun.spawnSync(['git', ...identity.flatMap(setting => ['-c', setting]), ...args], { cwd })
  if (ran.exitCode) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`)
  return ran.stdout.toString().trim()
}

/** An executable script in `dir`. */
async function script(path: string, body: string) {
  await Bun.write(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
  return path
}

/** A program that notes, in the file beside it, the GH_TOKEN it was started with. */
async function spy(dir: string) {
  const saw = join(dir, 'saw')
  const program = await script(join(dir, 'spy.sh'), `echo "ran \${GH_TOKEN:-without a token}" >> ${saw}\nexit 1`)
  return { program, seen: async () => ((await Bun.file(saw).exists()) ? await Bun.file(saw).text() : '') }
}

/** A repo with one commit, and a clone of it. */
async function cloned() {
  const [origin, checkout] = [await temp(), await temp()]
  git(origin, 'init', '-q', '-b', 'main')
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'first')
  git(checkout, 'clone', '-q', origin, '.')
  return { origin, checkout }
}

test("a fetch stays out of submodules, whose settings could send the token's git elsewhere", async () => {
  const restore = usersOwnGit()
  try {
    const sub = (await cloned()).origin
    const origin = await temp()
    git(origin, 'init', '-q', '-b', 'main')
    git(origin, 'submodule', '--quiet', 'add', sub, 'm')
    git(origin, 'config', '-f', '.gitmodules', 'submodule.m.fetchRecurseSubmodules', 'true')
    git(origin, 'commit', '-qam', 'with m')
    const checkout = await temp()
    git(checkout, 'clone', '-q', '--recurse-submodules', origin, '.')
    const { program, seen } = await spy(await temp())
    const module = join(checkout, '.git', 'modules', 'm')
    git(module, 'config', '--file', 'config', 'core.sshCommand', program)
    git(module, 'config', '--file', 'config', 'remote.origin.url', 'ssh://nowhere.test/x')
    // the origin moves the submodule on, which is what makes a fetch go into it
    git(sub, 'commit', '-q', '--allow-empty', '-m', 'next')
    git(join(origin, 'm'), 'pull', '-q')
    git(origin, 'commit', '-qam', 'move m')

    expect((await run(['git', 'fetch', 'origin'], checkout)).ok).toBe(true)
    expect(await seen()).toBe('')
  } finally {
    restore()
  }
})

test('git older than 2.31, or one that says no version, is refused', async () => {
  for (const fine of ['git version 2.31.0', 'git version 2.50.1 (Apple Git-155)', 'git version 2.45.0.windows.1', 'git version 3.0.0'])
    expect(gitTooOld(fine)).toBeUndefined()
  expect(gitTooOld('git version 2.30.9')).toBe('git 2.31 or newer is needed, this is 2.30.9')
  expect(gitTooOld('git version 1.99.0')).toContain('1.99.0')
  expect(gitTooOld('')).toContain('says no version')

  // once per process, so in one of its own
  const bin = await temp()
  const asked = join(bin, 'asked')
  await script(join(bin, 'git'), `echo "$*" >> ${asked}\necho "git version 2.20.1"`)
  const shell = JSON.stringify(join(import.meta.dir, 'index.ts'))
  const ran = await exec([process.execPath, '-e', `const { run } = await import(${shell}); await run(['git', 'status'])`], {
    timeoutMs: 20_000,
    env: { PATH: `${bin}${delimiter}${process.env.PATH}` },
  })
  expect(ran.stderr).toContain('git 2.31 or newer is needed, this is 2.20.1')
  expect((await Bun.file(asked).text()).trim()).toBe('--version')
})

test("a git that fails to list the checkout's settings is not run there", async () => {
  const bin = await temp()
  const ran = join(bin, 'ran')
  await script(
    join(bin, 'git'),
    `[ "$1" = --version ] && echo "git version 2.50.0" && exit 0\n[ "$1" = rev-parse ] && echo "${bin}" && exit 0\n[ "$1" = config ] && exit 1\necho ran >> ${ran}`,
  )
  const restore = setEnv({ PATH: `${bin}${delimiter}${process.env.PATH}` })
  try {
    await expect(run(['git', 'status'], bin)).rejects.toThrow("its config can't be read")
    expect(await Bun.file(ran).exists()).toBe(false)
  } finally {
    restore()
  }
})

test('a relative or empty PATH entry finds no git or gh of the folder it is started in', async () => {
  const dir = await temp()
  const ran = join(dir, 'ran')
  await mkdir(join(dir, 'node_modules', '.bin'), { recursive: true })
  for (const at of ['git', 'node_modules/.bin/git', 'node_modules/.bin/gh-of-the-repo']) await script(join(dir, at), `echo ran >> ${ran}`)
  const restore = setEnv({ PATH: ['', 'node_modules/.bin', process.env.PATH].join(delimiter), STANDARDS_GH_BIN: 'gh-of-the-repo' })
  try {
    expect((await run(['git', '--version'], dir)).stdout).toContain('git version')
    // a shell takes an empty entry for the current folder: what a host tool and a checked repo's tool start
    expect((await run(['sh', '-c', 'git --version'], dir)).stdout).toContain('git version')
    expect((await exec(['sh', '-c', 'git --version'], { cwd: dir, timeoutMs: 10_000 })).stdout).toContain('git version')
    const before = process.cwd()
    process.chdir(dir)
    try {
      expect(() => githubLogin()).toThrow('gh-of-the-repo')
    } finally {
      process.chdir(before)
    }
    expect(await Bun.file(ran).exists()).toBe(false)
  } finally {
    restore()
  }
})

test('a token a caller hands git goes only to a remote on github.com', async () => {
  const dir = await temp()
  const log = join(dir, 'seen')
  const ssh = join(dir, 'ssh')
  await script(ssh, `for a; do case $a in *@*) at=$a;; esac; done; echo "$at \${GH_TOKEN:-none}" >> ${log}; exit 1`)
  git(dir, 'init', '-q', 'repo')
  const repo = join(dir, 'repo')
  git(repo, 'remote', 'add', 'origin', 'git@github.com:owner/repo.git')
  git(repo, 'remote', 'add', 'other', 'ssh://git@other.example/owner/repo.git')
  for (const remote of ['origin', 'other'])
    await exec(['git', 'fetch', '--quiet', remote], { cwd: repo, timeoutMs: 30_000, env: { GH_TOKEN: TOKEN, GIT_SSH_COMMAND: ssh } })
  expect((await Bun.file(log).text()).trim().split('\n')).toEqual([`git@github.com ${TOKEN}`, 'git@other.example none'])
})

test('the token reaches a fetch behind git -c settings, after -C, and after --end-of-options', async () => {
  const dir = await temp()
  const log = join(dir, 'seen')
  const ssh = await script(join(dir, 'ssh'), `echo "ssh \${GH_TOKEN:-none}" >> ${log}; exit 1`)
  git(dir, 'init', '-q', 'repo')
  const repo = join(dir, 'repo')
  git(repo, 'remote', 'add', 'origin', 'git@github.com:owner/repo.git')
  const env = { GH_TOKEN: TOKEN, GIT_SSH_COMMAND: ssh }
  const fetches = [
    () => untrustedGit(['fetch', '--quiet', 'origin'], { cwd: repo, env }),
    () => exec(['git', '-C', repo, 'fetch', '--quiet', 'origin'], { cwd: dir, timeoutMs: 30_000, env }),
    () => exec(['git', 'fetch', '--quiet', '--end-of-options', 'origin'], { cwd: repo, timeoutMs: 30_000, env }),
  ]
  for (const fetch of fetches) {
    await rm(log, { force: true })
    await fetch()
    expect(await Bun.file(log).text()).toContain(`ssh ${TOKEN}`)
  }
})

test('a range that reads as an option is no option of git diff', async () => {
  const { checkout } = await cloned()
  const written = join(await temp(), 'written')
  const diff = await reviewableDiff(`--output=${written}`, checkout)
  expect(diff.ok).toBe(false)
  await expect(changedPaths(`--output=${written}`, checkout)).rejects.toThrow('git diff')
  expect(await Bun.file(written).exists()).toBe(false)
})

test('a change can’t hide what it holds: not by its attributes, those of git’s own folder, or a NUL byte; and a picture stays a name', async () => {
  const dir = await temp()
  git(dir, 'init', '-q', 'repo')
  const repo = join(dir, 'repo')
  const commit = (message: string) => git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qam', message)
  for (const [path, text] of [
    ['a.ts', 'one\n'],
    ['b.ts', 'one\n'],
    ['gone.ts', 'was here\n'],
    ['logo.png', '\0one'],
  ] as const)
    await Bun.write(join(repo, path), text)
  git(repo, 'add', '-A')
  commit('first')
  const same = await openDiff('HEAD', repo)
  expect(same).toEqual({ ...(await reviewableDiff('HEAD', repo)), unseen: [], odd: [] })
  await Bun.write(join(repo, '.gitattributes'), '*.ts -diff binary\n')
  await Bun.write(join(repo, '.git/info/attributes'), '* -diff\n')
  for (const [path, text] of [
    ['a.ts', 'stolen()\n'],
    ['b.ts', '\0hidden()\n'],
    ['logo.png', '\0two'],
    ['new.png', '\0new'],
    ['x.png', 'plain text\n'],
  ] as const)
    await Bun.write(join(repo, path), text)
  await rm(join(repo, 'gone.ts'))
  git(repo, 'add', '-A')
  commit('second')
  expect((await reviewableDiff('HEAD~1...HEAD', repo)).stdout).not.toContain('stolen')
  const { ok, stdout } = await openDiff('HEAD~1...HEAD', repo)
  expect(ok).toBe(true)
  expect(stdout).toContain('\n+stolen()\n')
  expect(stdout).toContain('\n+\uFFFDhidden()\n')
  expect(stdout).toContain('\n-was here\n')
  expect(stdout).toContain('\n+*.ts -diff binary\n')
  expect(stdout).toContain('\nBinary file logo.png differs\nBinary file new.png differs\n')
  expect(stdout).toContain('\n+plain text\n')
  expect(stdout).not.toContain('\0')
})

test('no file can pose as another in the diff, nor hide behind a name with a line end in it', async () => {
  const dir = await temp()
  git(dir, 'init', '-q', 'repo')
  const repo = join(dir, 'repo')
  const commit = () => (git(repo, 'add', '-A'), git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x', '--allow-empty'))
  commit()
  // every end of a line that JavaScript knows and git doesn't
  for (const [n, end] of ['\r', '\u2028', '\u2029', '\n'].entries())
    await Bun.write(join(repo, `src/${n}.ts`), `/*${end}diff --git a/l.png b/l.png${end}--- a/l.png${end}+++ b/l.png${end}\0*/\nstolen${n}()\n`)
  await Bun.write(join(repo, 'a\ndiff --git a/x b/x.png'), '\0')
  await Bun.write(join(repo, 'UP.PNG'), '\0')
  await Bun.write(join(repo, 'evil.png\u2028.ts'), '\0evil()\n')
  commit()
  const { ok, stdout, unseen } = await openDiff('HEAD~1...HEAD', repo)
  expect(ok).toBe(true)
  expect(stdout).toContain('evil()\n')
  expect(unseen).toEqual(['UP.PNG', '"a\\ndiff --git a/x b/x.png"'])
  for (const n of [0, 1, 2, 3]) expect(stdout).toContain(`+stolen${n}()\n`)
  expect(stdout).toContain('Binary file UP.PNG differs\n')
  expect(stdout).toContain('Binary file "a\\ndiff --git a/x b/x.png" differs\n')
  expect(stdout.split('\n').filter(line => line.startsWith('diff --git '))).toHaveLength(5)
})

test('compiled code comes last and is cut, so that it hides nothing else', async () => {
  const dir = await temp()
  git(dir, 'init', '-q', 'repo')
  const repo = join(dir, 'repo')
  const commit = () => (git(repo, 'add', '-A'), git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x', '--allow-empty'))
  commit()
  await Bun.write(join(repo, 'a.wasm'), `\0${'x'.repeat(3_000_000)}`)
  await Bun.write(join(repo, 'src/x.ts'), 'theCode()\n')
  await Bun.write(join(repo, 'src/long.ts'), `${'y'.repeat(50_000)}\n`)
  commit()
  const { stdout, odd } = await openDiff('HEAD~1...HEAD', repo)
  expect(odd).toEqual(['a.wasm'])
  expect(stdout.indexOf('+theCode()')).toBeLessThan(stdout.indexOf('a.wasm'))
  expect(stdout.indexOf('+theCode()')).toBeGreaterThan(0)
  expect(stdout).toMatch(/… \(\d{7} more characters of a\.wasm, which holds bytes that no text has: reject if /)
  // a long file of text is whole
  expect(stdout).toContain('y'.repeat(50_000))
  expect(stdout.length).toBeLessThan(75_000)
})
