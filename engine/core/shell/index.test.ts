import { afterAll, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ownBun, setEnv } from '../env/index.ts'
import { exec, run } from './index.ts'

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

test("git holds GH_TOKEN only to reach a remote, and not where the checkout's own settings choose a program or a way there", async () => {
  const restore = setEnv({ GH_TOKEN: TOKEN })
  // a filter, a diff driver: what git runs for a local command
  const local = await checkoutWith(program => [['alias.look', `!${program}`]])
  const ssh = await checkoutWith(program => [
    ['core.sshCommand', program],
    ['remote.origin.url', 'ssh://nowhere.test/x'],
  ])
  const helper = await checkoutWith(program => [
    ['credential.helper', `!${program}`],
    ['remote.origin.url', 'ssh://nowhere.test/x'],
    ['core.sshCommand', program],
  ])
  try {
    await run(['git', 'look'], local.dir)
    await run(['git', 'fetch', 'origin'], ssh.dir)
    await run(['git', 'ls-remote', 'origin'], helper.dir)
    for (const { seen } of [local, ssh, helper]) expect(await seen()).toBe('ran without a token')
    // with none of those, git's own credential helper (gh's, in the user's settings) may read it
    const plain = await checkoutWith(() => [['remote.origin.url', 'ssh://nowhere.test/x']])
    const usual = setEnv({ GIT_SSH_COMMAND: join(plain.dir, 'program.sh') })
    await run(['git', 'fetch', 'origin'], plain.dir)
    usual()
    expect(await plain.seen()).toBe(`ran ${TOKEN}`)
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
