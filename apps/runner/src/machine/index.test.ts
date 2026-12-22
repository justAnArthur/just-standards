import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { makePipe, withoutWaiting } from '../testing/fixtures.ts'
import { checkouts, commonGitDir, githubRepo, profiles, remoteUrl } from './index.ts'

const homes: string[] = []
afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

/** A temp HOME with the given files (path → contents; a path ending in `/` is an empty folder). */
async function fixtureHome(files: Record<string, string>): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'runner-home-'))
  homes.push(home)
  for (const [path, contents] of Object.entries(files)) {
    const full = join(home, path)
    if (path.endsWith('/')) await mkdir(full, { recursive: true })
    else {
      await mkdir(dirname(full), { recursive: true })
      await writeFile(full, contents)
    }
  }
  return home
}

const gitConfig = (url: string) =>
  `[core]\n\tbare = false\n[remote "upstream"]\n\turl = git@github.com:other/fork.git\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`

test('a pipe where git’s own files are is not waited on: .git itself, its config, commondir', async () => {
  const home = await fixtureHome({ 'a/': '', 'b/.git/': '', 'c/.git': 'gitdir: ../c-git\n', 'c-git/': '' })
  const dotGit = makePipe(join(home, 'a/.git'))
  expect(await withoutWaiting(dotGit, checkouts([join(home, 'a')], home))).toEqual([])
  const config = makePipe(join(home, 'b/.git/config'))
  expect(await withoutWaiting(config, checkouts([join(home, 'b')], home))).toEqual([])
  const commondir = makePipe(join(home, 'c-git/commondir'))
  expect(await withoutWaiting(commondir, commonGitDir(join(home, 'c')))).toBe(join(home, 'c-git'))
})

describe('profiles', () => {
  test('~/.claude and ~/.claude-* dirs, signed in by credentials or an oauthAccount; no secrets reported', async () => {
    const home = await fixtureHome({
      '.claude/': '',
      '.claude.json': JSON.stringify({ oauthAccount: { emailAddress: 'me@example.com', accessToken: 'secret' } }),
      '.claude-work/.credentials.json': JSON.stringify({ claudeAiOauth: { accessToken: 'secret' } }),
      '.claude-jobs/.claude.json': JSON.stringify({ oauthAccount: { emailAddress: 'jobs@example.com' } }),
      '.claude-broken/.claude.json': '{not json',
      '.claude-empty/': '',
      '.claude.json.backup': '{}',
      '.claudette/': '',
      '.claude-file': 'not a dir',
    })
    const found = await profiles(home)
    expect(found).toEqual([
      { configDir: '~/.claude', label: 'default', signedIn: true, account: 'me@example.com' },
      { configDir: '~/.claude-broken', label: 'broken', signedIn: false },
      { configDir: '~/.claude-empty', label: 'empty', signedIn: false },
      { configDir: '~/.claude-jobs', label: 'jobs', signedIn: true, account: 'jobs@example.com' },
      { configDir: '~/.claude-work', label: 'work', signedIn: true },
    ])
    expect(JSON.stringify(found)).not.toContain('secret')
  })

  test('an oauthAccount without an email is signed in, without an account', async () => {
    const home = await fixtureHome({ '.claude-x/.claude.json': JSON.stringify({ oauthAccount: { accountUuid: 'u' } }) })
    expect(await profiles(home)).toEqual([{ configDir: '~/.claude-x', label: 'x', signedIn: true }])
  })

  test('no home, no profiles', async () => {
    expect(await profiles(join(tmpdir(), 'runner-no-such-home'))).toEqual([])
  })
})

describe('checkouts', () => {
  test('repos up to three levels below a root, by their github origin; dot dirs and node_modules skipped', async () => {
    const home = await fixtureHome({
      'Projects/acme/site/.git/config': gitConfig('https://github.com/acme/site.git'),
      'Projects/acme/site/packages/inner/.git/config': gitConfig('https://github.com/acme/inner.git'),
      'Projects/solo/.git/config': gitConfig('git@github.com:me/solo.git'),
      'Projects/a/b/deep/.git/config': gitConfig('ssh://git@github.com/me/deep'),
      'Projects/a/b/c/too-deep/.git/config': gitConfig('https://github.com/me/too-deep'),
      'Projects/gitlab/.git/config': gitConfig('https://gitlab.com/me/gitlab.git'),
      'Projects/no-origin/.git/config': '[core]\n\tbare = false\n',
      'Projects/.hidden/x/.git/config': gitConfig('https://github.com/me/hidden'),
      'Projects/node_modules/pkg/.git/config': gitConfig('https://github.com/me/pkg'),
      'Projects/wt/.git': 'gitdir: ../acme/site/.git/worktrees/wt\n',
      'Projects/acme/site/.git/worktrees/wt/commondir': '../..\n',
      'code/tool/.git/config': gitConfig('https://github.com/me/tool'),
    })
    const found = await checkouts([join(home, 'Projects'), join(home, 'code'), join(home, 'missing')], home)
    expect(found).toEqual([
      { repo: 'me/tool', path: '~/code/tool' },
      { repo: 'me/deep', path: '~/Projects/a/b/deep' },
      { repo: 'acme/site', path: '~/Projects/acme/site' },
      { repo: 'me/solo', path: '~/Projects/solo' },
      { repo: 'acme/site', path: '~/Projects/wt' },
    ])
  })
})

describe('remotes', () => {
  test('the url of the named remote', () => {
    expect(remoteUrl(gitConfig('https://github.com/a/b'), 'origin')).toBe('https://github.com/a/b')
    expect(remoteUrl(gitConfig('https://github.com/a/b'), 'upstream')).toBe('git@github.com:other/fork.git')
    expect(remoteUrl('[core]\n', 'origin')).toBeUndefined()
  })

  test('github.com urls normalize to owner/name; others are skipped', () => {
    expect(githubRepo('https://github.com/acme/site.git')).toBe('acme/site')
    expect(githubRepo('https://github.com/acme/site')).toBe('acme/site')
    expect(githubRepo('git@github-work:acme/site.git')).toBe('acme/site')
    expect(githubRepo('https://token@github.com/acme/site.git')).toBe('acme/site')
    expect(githubRepo('git@github.com:acme/my.site.git')).toBe('acme/my.site')
    expect(githubRepo('ssh://git@github.com:22/acme/site.git')).toBe('acme/site')
    expect(githubRepo('https://gitlab.com/acme/site.git')).toBeUndefined()
    expect(githubRepo('https://github.com/acme')).toBeUndefined()
    expect(githubRepo(undefined)).toBeUndefined()
  })
})

test('a checkout whose .git/config or .git file is a link is left out, and which one and why is said', async () => {
  const home = await mkdtemp(join(tmpdir(), 'runner-linked-'))
  homes.push(home)
  const config = '[remote "origin"]\n\turl = https://github.com/acme/site.git\n'
  await mkdir(join(home, 'code/config/.git'), { recursive: true })
  await writeFile(join(home, 'elsewhere'), config)
  await symlink(join(home, 'elsewhere'), join(home, 'code/config/.git/config'))
  await mkdir(join(home, 'code/pointer'), { recursive: true })
  await writeFile(join(home, 'pointed'), 'gitdir: /nowhere\n')
  await symlink(join(home, 'pointed'), join(home, 'code/pointer/.git'))
  const said: string[] = []
  expect(await checkouts([join(home, 'code')], home, line => said.push(line))).toEqual([])
  expect(said.sort()).toEqual([
    `skipped the checkout ~/code/config: ${join(home, 'code/config/.git/config')} is a link, which isn’t followed`,
    `skipped the checkout ~/code/pointer: ${join(home, 'code/pointer/.git')} is a link, which isn’t followed`,
  ])
})
