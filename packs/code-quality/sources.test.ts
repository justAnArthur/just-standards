import { expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test("a tool is the checkout's own from node_modules, else one of an absolute PATH entry, never of a relative one", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-binary-'))
  for (const name of ['bin/outside', 'node_modules/.bin/installed']) {
    await Bun.write(join(dir, name), '#!/bin/sh\n')
    await chmod(join(dir, name), 0o755)
  }
  const code = `const { binary } = await import(${JSON.stringify(join(import.meta.dir, 'sources.ts'))})
console.log([binary('installed', '.', '.'), binary('outside', '.', '.') ?? 'none'].join(' '))`
  const asked = Bun.spawnSync([process.execPath, '-e', code], { cwd: dir, env: { PATH: 'bin' } })
  await rm(dir, { recursive: true, force: true })
  expect(asked.stdout.toString()).toBe('node_modules/.bin/installed none\n')
})
