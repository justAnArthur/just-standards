import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { noRepoCode, refuseRepoCode } from './repo-code.ts'

let dir: string
let repo: string
const file = async (path: string) => {
  await Bun.write(join(dir, path), '#!/bin/sh\n')
  await chmod(join(dir, path), 0o755)
}
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-whose-'))
  repo = join(dir, 'repo')
  // Homebrew's own folder is a git checkout, and its programs are links into it
  for (const path of [
    'brew/.git/config',
    'brew/Cellar/gh/bin/gh',
    'brew/Cellar/gitleaks/bin/gitleaks',
    'repo/.git/config',
    'repo/tool',
    'repo/apps/web/x.js',
    'other/tool',
  ])
    await file(path)
  for (const name of ['gh', 'gitleaks']) {
    await mkdir(join(dir, 'brew/bin'), { recursive: true })
    await symlink(`../Cellar/${name}/bin/${name}`, join(dir, 'brew/bin', name))
  }
  await symlink(join(dir, 'other/tool'), join(repo, 'out'))
  await symlink(join(repo, 'tool'), join(dir, 'other/in'))
  // out of the repo, into it, and out again
  await symlink(join(repo, 'out'), join(dir, 'other/back'))
  await symlink(join(dir, 'repo/apps'), join(dir, 'other/apps'))
  await symlink('loop', join(dir, 'other/loop'))
  // a worktree of the repo elsewhere
  await Bun.write(join(dir, 'tree/.git'), `gitdir: ${repo}/.git/worktrees/tree\n`)
})
afterEach(() => refuseRepoCode([]))
afterAll(() => rm(dir, { recursive: true, force: true }))

const runs = (cmd: string[], cwd?: string) => {
  try {
    noRepoCode(cmd, cwd)
    return true
  } catch {
    return false
  }
}

describe('while a repo is checked beside a token', () => {
  test("a tool of the machine's own is no repo's program, though a git checkout holds it", () => {
    refuseRepoCode([join(repo, 'apps/web')])
    const gitleaks = join(dir, 'brew/bin/gitleaks')
    expect(runs([join(dir, 'brew/bin/gh'), 'api', 'x'], repo)).toBe(true)
    expect(runs([gitleaks, 'git', repo], dir)).toBe(true)
    expect(runs(['git', 'status'], repo)).toBe(true)
    expect(runs([process.execPath, join(dir, 'other/tool'), '--scan', repo], dir)).toBe(true)
    expect(runs([process.execPath, join(repo, 'bun.lockb')], dir)).toBe(true)
  })
  test("a program of the repo's is, by whatever way it is reached, from the checkout's root down", () => {
    refuseRepoCode([join(repo, 'apps/web')])
    const ways: [string[], string?][] = [
      [[join(repo, 'tool')]],
      [[join(repo, 'out')]],
      [[join(dir, 'other/in')]],
      [[join(dir, 'other/back')]],
      [[join(dir, 'other/../repo/tool')]],
      [['node', join(dir, 'other/apps/web/x.js')]],
      [['bun', '--preload', join(repo, 'tool'), join(dir, 'other/tool')]],
      [['sh', '-c', `cd / && ${repo}/tool`]],
      [['./tool'], repo],
      [['gitleaks', 'dir'], repo],
      [['eslint', '.'], join(dir, 'other/apps')],
    ]
    for (const [cmd, cwd] of ways) expect([cmd, runs(cmd, cwd)]).toEqual([cmd, false])
  })
  test('the checkout a worktree belongs to is the same repo; a loop of links is nobody', () => {
    refuseRepoCode([join(dir, 'tree')])
    expect(runs([join(repo, 'tool')])).toBe(false)
    expect(runs([join(dir, 'other/loop')])).toBe(true)
  })
})

test('without a checked repo anything may run', () => {
  expect(runs([join(repo, 'tool')], repo)).toBe(true)
})
