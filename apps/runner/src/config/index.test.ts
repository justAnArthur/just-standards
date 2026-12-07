import { afterEach, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clearConfig, configPath, readConfig, readState, writeConfig, writeState } from './index.ts'

const dirs: string[] = []
const tempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runner-config-'))
  dirs.push(dir)
  return join(dir, 'nested', 'config')
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const config = { url: 'https://just-standards.vercel.app', machineId: 'm-1', token: 'jsr_secret', owner: 'octo', name: 'laptop' }

describe('config', () => {
  test('a missing config reads as undefined', async () => {
    expect(await readConfig(await tempDir())).toBeUndefined()
  })

  test('written mode 600 in a folder mode 700, and read back', async () => {
    const dir = await tempDir()
    await writeConfig(dir, config)
    expect((await stat(configPath(dir))).mode & 0o777).toBe(0o600)
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    expect(await readConfig(dir)).toEqual(config)
  })

  test('rewriting an existing file makes it 600 again', async () => {
    const dir = await tempDir()
    await writeConfig(dir, config)
    await chmod(configPath(dir), 0o644)
    await writeConfig(dir, { ...config, name: 'desk' })
    expect((await stat(configPath(dir))).mode & 0o777).toBe(0o600)
    expect((await readConfig(dir))?.name).toBe('desk')
  })

  test('a damaged config is an error naming the file', async () => {
    const dir = await tempDir()
    await writeConfig(dir, config)
    await writeFile(configPath(dir), '{"url": 1')
    await expect(readConfig(dir)).rejects.toThrow(/config\.json is damaged/)
  })

  test('clear removes the config and the last heartbeat', async () => {
    const dir = await tempDir()
    await writeConfig(dir, config)
    await writeState(dir, { at: '2026-01-01T00:00:00.000Z', ok: true, message: 'online' })
    expect(await readState(dir)).toMatchObject({ ok: true })
    expect(await clearConfig(dir)).toBe(true)
    expect(await readConfig(dir)).toBeUndefined()
    expect(await readState(dir)).toBeUndefined()
    expect(await clearConfig(dir)).toBe(false)
  })
})
