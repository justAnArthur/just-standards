import { afterAll, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePipe, withoutWaiting } from '../testing/fixtures.ts'
import { forgetWorktrees } from './inFolder.ts'

const made: string[] = []
afterAll(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true })
})

test('a worktree entry whose gitdir is a pipe, or too large to be one, is left alone and not waited on', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runner-forget-'))
  made.push(dir)
  const checkout = join(dir, 'site')
  const root = join(dir, 'checks')
  const entry = (name: string) => join(checkout, '.git', 'worktrees', name)
  for (const name of ['pipe', 'large', 'gone']) await mkdir(entry(name), { recursive: true })
  const pipe = makePipe(join(entry('pipe'), 'gitdir'))
  await writeFile(join(entry('large'), 'gitdir'), `${root}/run/large/.git${'\n'.repeat(2 ** 20)}`)
  await writeFile(join(entry('gone'), 'gitdir'), `${root}/run/gone/.git\n`)
  expect(await withoutWaiting(pipe, forgetWorktrees(checkout, root))).toBe(true)
  const there = (name: string) =>
    stat(entry(name)).then(
      () => true,
      () => false,
    )
  expect([await there('pipe'), await there('large'), await there('gone')]).toEqual([true, true, false])
})
