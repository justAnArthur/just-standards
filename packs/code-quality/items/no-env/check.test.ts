import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { type Business, Item, type LoadedItem, runCheck } from 'just-standards/sdk'
import { gitRepo } from 'just-standards/sdk/testing/repo'

// The item is a declarative `repo` check: its glob, run through the engine.
const item = Item.parse(Bun.YAML.parse(await Bun.file(join(import.meta.dir, 'item.yml')).text())) as LoadedItem
const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return runCheck({ business: { id: 'b' } as Business, asset: { id: 'repo', kind: 'repo', path: dir }, item })
}

test('junk: an env file under another name or in an app folder fails', async () => {
  for (const path of ['apps/web/.env.production', '.env_staging', 'packages/api/.env', '.env.local']) {
    expect([path, (await run({ 'README.md': '# x', [path]: 'KEY=1\n' })).state]).toEqual([path, 'fail'])
  }
})

test('example files pass', async () => {
  expect((await run({ '.env.example': 'KEY=\n', 'apps/web/.env.local.example': 'KEY=\n', '.env.sample': 'KEY=\n' })).state).toBe('pass')
})
