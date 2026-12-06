import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { exec } from './index.ts'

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
