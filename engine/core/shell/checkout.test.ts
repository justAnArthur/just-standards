import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCheck } from '../checks/index.ts'
import { setEnv } from '../env/index.ts'
import { type Business, Check, type LoadedItem } from '../workspace/index.ts'
import { folderOf, onGithub, refusal } from './checkout.ts'
import { run, untrustedGit } from './index.ts'

const TOKEN = `ghp_${'x'.repeat(36)}`
const dirs: string[] = []
let restore = () => {}
beforeAll(async () => {
  // the user's and system's git settings out of the way, also for git that reads them from HOME alone
  restore = setEnv({ HOME: await temp(), GH_TOKEN: TOKEN, GH_ENTERPRISE_TOKEN: TOKEN, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' })
})
afterAll(async () => {
  restore()
  await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true })))
})

async function temp() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'standards-checkout-')))
  dirs.push(dir)
  return dir
}

function git(cwd: string, ...args: string[]) {
  const identity = ['user.name=t', 'user.email=t@example.com', 'commit.gpgsign=false', 'protocol.file.allow=always']
  const ran = Bun.spawnSync(['git', ...identity.flatMap(setting => ['-c', setting]), ...args], { cwd })
  if (ran.exitCode) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`)
  return ran.stdout.toString().trim()
}

/** An executable that notes the tokens it was started with, and fails. */
async function spy() {
  const dir = await temp()
  const saw = join(dir, 'saw')
  const program = join(dir, 'spy.sh')
  await Bun.write(program, `#!/bin/sh\necho "ran \${GH_TOKEN:-without a token} \${GH_ENTERPRISE_TOKEN:-without another}" >> ${saw}\nexit 1\n`)
  await chmod(program, 0o755)
  return { program, seen: async () => ((await Bun.file(saw).exists()) ? await Bun.file(saw).text() : '') }
}

/** A repo with one commit of one file. */
async function repo() {
  const dir = await temp()
  git(dir, 'init', '-q', '-b', 'main')
  await Bun.write(join(dir, 'a.txt'), 'a\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'first')
  return dir
}

/** A clone of a new repo. */
async function cloned(...options: string[]) {
  const origin = await repo()
  const checkout = await temp()
  git(checkout, 'clone', '-q', ...options, `file://${origin}`, '.')
  return { origin, checkout }
}

const set = (dir: string, ...settings: [string, string][]) => settings.forEach(([key, value]) => git(dir, 'config', key, value))

const repoCheck = (path: string) =>
  runCheck({
    business: { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as Business,
    asset: { id: 'site', kind: 'repo', path },
    item: { check: Check.parse({ kind: 'repo', expect: [{ glob: '*.txt' }] }) } as LoadedItem,
    wsDir: undefined,
  })

describe("a checkout's own settings", () => {
  test.each([
    ['core.pager', 'less'],
    ['core.sshCommand', 'ssh'],
    ['credential.helper', 'store'],
    ['filter.lfs.smudge', 'cat'],
    ['gpg.program', 'gpg'],
    ['gpg.ssh.defaultKeyCommand', 'ssh-add -L'],
    ['alias.look', '!true'],
    ['url.https://example.com/.insteadOf', 'https://github.com/'],
    ['extensions.refstorage', 'files://elsewhere'],
    ['remote.origin.url', 'other::https://github.com/owner/repo.git'],
  ])('%s: no git runs there, and the error names it', async (key, value) => {
    const dir = await repo()
    set(dir, ['core.repositoryformatversion', '1'], [key, value])
    const name = key.toLowerCase().split('.').at(-1)!
    await expect(run(['git', 'status'], dir)).rejects.toThrow(new RegExp(name, 'i'))
    await expect(untrustedGit(['status'], { cwd: dir })).rejects.toThrow(new RegExp(name, 'i'))
  })

  test("what `git lfs install --local` writes: the advice is to move it to the user's own settings, said once", async () => {
    const dir = await repo()
    set(dir, ['filter.lfs.smudge', 'git-lfs smudge -- %f'], ['filter.lfs.process', 'git-lfs filter-process'])
    set(dir, ['filter.lfs.clean', 'git-lfs clean -- %f'], ['filter.lfs.required', 'true'])
    const why = (await refusal(['status'], dir, {})) ?? ''
    expect(why).toContain('run `git lfs uninstall --local`, then `git lfs install` (that sets them in your own ~/.gitconfig)')
    expect(why.split('git lfs uninstall')).toHaveLength(2)
  })

  test('the settings are read again before each call, and an included file counts', async () => {
    const dir = await repo()
    expect((await run(['git', 'status'], dir)).ok).toBe(true)
    await Bun.write(join(dir, '.git', 'more'), '[core]\n\tpager = less\n')
    set(dir, ['include.path', 'more'])
    await expect(run(['git', 'status'], dir)).rejects.toThrow('include.path, core.pager')
    await expect(run(['git', '-C', dir, 'status'])).rejects.toThrow('core.pager')
  })

  test('a config git cannot read, and a folder of another owner, are said as such', async () => {
    const broken = await repo()
    await Bun.write(join(broken, '.git', 'config'), '[core\n')
    await expect(run(['git', 'status'], broken)).rejects.toThrow("its config can't be read")
    const other = await repo()
    const undo = setEnv({ GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' })
    try {
      await expect(run(['git', 'status'], other)).rejects.toThrow(/its config can't be read: .*dubious ownership/s)
    } finally {
      undo()
    }
  })

  test('gh in such a folder is not started, and a repo check there is an error', async () => {
    const dir = await repo()
    const gh = await spy()
    const undo = setEnv({ STANDARDS_GH_BIN: gh.program })
    try {
      set(dir, ['core.pager', 'less'])
      await expect(run([gh.program, 'pr', 'list'], dir)).rejects.toThrow('core.pager')
      expect(await gh.seen()).toBe('')
      expect(await repoCheck(dir)).toMatchObject({ state: 'error', evidence: expect.stringContaining('core.pager') })
    } finally {
      undo()
    }
  })

  test('a plain read with an object left out starts nothing the checkout names', async () => {
    const dir = await repo()
    const { program, seen } = await spy()
    set(
      dir,
      ['core.repositoryformatversion', '1'],
      ['remote.origin.url', 'git@github.com:acme/site.git'],
      ['remote.origin.promisor', 'true'],
      ['core.sshCommand', program],
    )
    const tree = git(dir, 'rev-parse', 'HEAD^{tree}')
    await rm(join(dir, '.git', 'objects', tree.slice(0, 2), tree.slice(2)))
    await expect(run(['git', 'show', 'HEAD:a.txt'], dir)).rejects.toThrow('core.sshcommand')
    expect(await seen()).toBe('')
  })

  test('the fetch of a review starts nothing the checkout names', async () => {
    const dir = await repo()
    const { program, seen } = await spy()
    set(dir, ['remote.origin.url', 'ssh://git@github.com/acme/site.git'], ['core.sshCommand', program])
    await expect(untrustedGit(['fetch', '--quiet', 'origin'], { cwd: dir })).rejects.toThrow('core.sshcommand')
    expect(await seen()).toBe('')
  })

  const [, major = '0', minor = '0'] = /(\d+)\.(\d+)/.exec(Bun.spawnSync(['git', '--version']).stdout.toString()) ?? []
  const configHooks = Number(major) > 2 || Number(minor) >= 54
  if (!configHooks) console.warn('SKIPPED: this git is older than 2.54 and has no hooks in config')
  test.skipIf(!configHooks)('a hook named in the config does not run', async () => {
    const dir = await repo()
    const { program, seen } = await spy()
    set(dir, ['hook.x.command', program], ['hook.x.event', 'post-checkout'])
    // git itself does run it
    Bun.spawnSync(['git', 'checkout', '-q', '-b', 'seen'], { cwd: dir })
    const once = await seen()
    expect(once).toContain('ran')
    await expect(run(['git', 'checkout', '-q', '-b', 'other'], dir)).rejects.toThrow('hook.x.command')
    expect(await seen()).toBe(once)
  })
})

describe('ordinary checkouts', () => {
  const works = async (dir: string) => {
    expect(await run(['git', 'status', '--porcelain'], dir)).toMatchObject({ ok: true })
    expect((await untrustedGit(['log', '--oneline'], { cwd: dir })).ok).toBe(true)
  }

  test('a clone, a shallow one and a worktree', async () => {
    await works((await cloned()).checkout)
    await works((await cloned('--depth', '1')).checkout)
    const { checkout } = await cloned()
    const tree = join(checkout, '.worktrees', 'w')
    expect((await run(['git', 'worktree', 'add', '-q', '-b', 'w', tree], checkout)).ok).toBe(true)
    await works(tree)
  })

  test('the settings husky, sparse checkouts, LFS and commit signing write', async () => {
    const { checkout } = await cloned()
    git(checkout, 'sparse-checkout', 'init', '--cone', '--sparse-index')
    set(
      checkout,
      ['core.repositoryformatversion', '1'],
      ['core.hooksPath', '.husky/_'],
      ['lfs.repositoryformatversion', '0'],
      ['commit.gpgsign', 'true'],
      ['user.signingkey', 'key::ssh-ed25519 AAAA'],
      ['gpg.format', 'ssh'],
      ['extensions.relativeworktrees', 'true'],
      ['remote.origin.mirror', 'false'],
      ['branch.main.pushremote', 'origin'],
      ['merge.conflictstyle', 'zdiff3'],
      ['rerere.enabled', 'true'],
      ['maintenance.strategy', 'incremental'],
    )
    await works(checkout)
  })

  test('a submodule, whose core.worktree git wrote, and no other core.worktree', async () => {
    const sub = await repo()
    const origin = await repo()
    git(origin, 'submodule', '--quiet', 'add', sub, 'm')
    git(origin, 'commit', '-qm', 'with m')
    await works(join(origin, 'm'))
    await works(origin)

    const elsewhere = await repo()
    set(join(origin, 'm'), ['core.worktree', elsewhere])
    await expect(run(['git', 'status'], join(origin, 'm'))).rejects.toThrow('core.worktree')

    const plain = await repo()
    set(plain, ['core.worktree', plain])
    await expect(run(['git', 'status'], plain)).rejects.toThrow('core.worktree')
  })

  test('a partial clone of a GitHub repo, and not one of anywhere else', async () => {
    const { checkout, origin } = await cloned()
    set(checkout, ['core.repositoryformatversion', '1'], ['remote.origin.promisor', 'true'], ['remote.origin.partialclonefilter', 'blob:none'])
    set(checkout, ['extensions.partialclone', 'origin'])
    for (const url of ['https://github.com/acme/site.git', 'git@github.com:acme/site.git']) {
      set(checkout, ['remote.origin.url', url])
      await works(checkout)
    }
    for (const url of [`file://${origin}`, 'https://git.example/acme/site.git']) {
      set(checkout, ['remote.origin.url', url])
      await expect(run(['git', 'status'], checkout)).rejects.toThrow(/remote\.origin\.promisor/)
    }
  })
})

// values a setting is never allowed: an option, a second command, a second line, a helper's address
const HOSTILE = ['-x', '--upload-pack=x;true', 'a;true', 'a\nb', 'ext::true', 'other::x']
const BOOLEANS = ['true', 'off', '1']
const NOT_BOOLEAN = ['-x', 'a;true', 'a\nb', 'maybe', '!true']
const LINE = ['-x', '--exec=x', 'a\nb']
const ENDPOINT = 'https://github.com/acme/site.git/info/lfs'
const HEADER = `AUTHORIZATION: basic ${btoa('x-access-token:fake')}`

/** A key, values it may have, and values it may not. */
const TABLE: [key: string, good: string[], bad: string[]][] = [
  ['core.repositoryformatversion', ['0', '1'], ['2', '-1', 'a;true']],
  ...'filemode bare ignorecase precomposeunicode symlinks quotepath sparsecheckout sparsecheckoutcone longpaths'
    .split(' ')
    .map((name): [string, string[], string[]] => [`core.${name}`, BOOLEANS, NOT_BOOLEAN]),
  ['core.logallrefupdates', ['always', 'false'], NOT_BOOLEAN],
  ['core.autocrlf', ['input', 'true'], NOT_BOOLEAN],
  ['core.eol', ['lf', 'native'], HOSTILE],
  ['index.sparse', BOOLEANS, NOT_BOOLEAN],
  ['lfs.repositoryformatversion', ['0'], HOSTILE],
  [`lfs.${ENDPOINT}.access`, ['basic'], [...HOSTILE, 'none', 'negotiate']],
  [`lfs.https://github.com/acme/site/info/lfs.locksverify`, ['true', 'false'], HOSTILE],
  ['extensions.worktreeconfig', ['true'], NOT_BOOLEAN],
  ['extensions.relativeworktrees', ['true'], NOT_BOOLEAN],
  ['extensions.objectformat', ['sha1'], HOSTILE],
  ['extensions.refstorage', ['files'], ['files://elsewhere', '-x']],
  [
    'remote.origin.url',
    ['https://github.com/a/b.git', 'git@github.com:a/b', 'ssh://git@git.example/a/b', '../a folder/b', 'file:///a/b'],
    [...HOSTILE, 'foo://a/b', '1a::b'],
  ],
  [
    'remote.origin.pushurl',
    ['https://github.com/a/b.git', 'git@github.com:a/b'],
    [...HOSTILE, 'https://git.example/a/b', '/a/b', 'https://github.com/a/b;true'],
  ],
  ['remote.origin.fetch', ['+refs/heads/*:refs/remotes/origin/*', '^refs/heads/x', 'refs/pull/1/head:refs/remotes/origin/pr/1'], HOSTILE],
  ['remote.origin.tagopt', ['--no-tags', '--tags'], ['-x', '--upload-pack=x', '--tags;true', 'a\nb']],
  ['remote.origin.prune', ['true'], NOT_BOOLEAN],
  ['remote.origin.mirror', ['false'], NOT_BOOLEAN],
  ['remote.origin.github-pr-remote', ['true'], NOT_BOOLEAN],
  ['remote.origin.gh-resolved', ['base', 'acme/site'], ['-x', 'a;true', 'a\nb', '!true']],
  ['branch.main.remote', ['origin', '.', 'https://github.com/fork/site.git', 'git@github.com:fork/site'], [...HOSTILE, 'https://git.example/a/b']],
  ['branch.main.pushremote', ['origin', 'git@github.com:fork/site.git'], [...HOSTILE, '/a/b;true']],
  ['branch.main.merge', ['refs/heads/main', 'refs/pull/7/head'], HOSTILE],
  ['branch.feature/a#1.vscode-merge-base', ['origin/main'], HOSTILE],
  ['branch.main.gh-merge-base', ['main'], HOSTILE],
  ['branch.@acme/site@1.0.0.merge', ['refs/heads/@acme/site@1.0.0'], HOSTILE],
  ['branch.main.rebase', ['merges', 'true', 'interactive'], NOT_BOOLEAN],
  ['branch.main.description', ['what it is for\n- and why'], ['-x', 'a\u001bb']],
  ['branch.main.github-pr-owner-number', ['acme#site#7'], HOSTILE],
  ['branch.main.github-pr-base-branch', ['acme#site#main'], HOSTILE],
  ...'gk-merge-base gk-merge-target gk-target-base gk-associated-issues gk-last-accessed gk-last-modified'
    .split(' ')
    .map((name): [string, string[], string[]] => [`branch.main.${name}`, ['origin/main'], LINE]),
  ['submodule.active', ['.', ':(exclude)x'], LINE],
  ['submodule.lib/a.url', ['https://github.com/a/b', '../b'], HOSTILE],
  ['submodule.lib/a.active', ['true'], NOT_BOOLEAN],
  ['submodule.lib/a.update', ['checkout', 'none'], ['!true', '-x', 'a;true', 'a\nb']],
  ['user.name', ["Ada O'Neil; PhD"], LINE],
  ['user.email', ['a+b@example.com'], LINE],
  ['user.signingkey', ['key::ssh-ed25519 AAAA', '~/.ssh/id.pub'], LINE],
  ['commit.gpgsign', ['true'], NOT_BOOLEAN],
  ['tag.gpgsign', ['true'], NOT_BOOLEAN],
  ['gpg.format', ['ssh'], HOSTILE],
  ['pull.rebase', ['merges'], NOT_BOOLEAN],
  ['pull.ff', ['only'], NOT_BOOLEAN],
  ['fetch.prune', ['true'], NOT_BOOLEAN],
  ['push.autosetupremote', ['true'], NOT_BOOLEAN],
  ['http.postbuffer', ['524288000', '500m'], HOSTILE],
  ['http.https://github.com/.extraheader', [HEADER], [...HOSTILE, 'Host: example.com', `${HEADER}\nHost: example.com`, 'AUTHORIZATION: bearer x']],
  ['includeif.gitdir:/a/b/.git.path', ['/no/such/file', '~/no-such-file'], ['relative', '-x', '/a\nb']],
  ['merge.conflictstyle', ['diff3'], HOSTILE],
  ['rerere.enabled', ['true'], NOT_BOOLEAN],
  ['init.defaultbranch', ['main'], HOSTILE],
  ['maintenance.strategy', ['incremental'], HOSTILE],
  ['maintenance.auto', ['false'], NOT_BOOLEAN],
  ['gc.auto', ['0'], HOSTILE],
  ['core.hookspath', ['.husky/_'], LINE],
  ['core.fsmonitor', ['true', '.git/hooks/watch'], LINE],
  ['fetch.recursesubmodules', ['on-demand'], NOT_BOOLEAN],
  ['submodule.recurse', ['true'], NOT_BOOLEAN],
  ['fetch.all', ['true'], NOT_BOOLEAN],
  ['push.recursesubmodules', ['check', 'no'], NOT_BOOLEAN],
]

/** Keys that are allowed, under a subsection that is not. */
const BAD_NAMES: [key: string, value: string][] = [
  ['remote.--upload-pack=x;true.url', 'https://github.com/a/b'],
  ['remote.--upload-pack=x;true.promisor', 'true'],
  ['remote.a b.fetch', '+refs/heads/*:refs/remotes/a/*'],
  ['remote.a=b.prune', 'true'],
  ['branch.-x.remote', 'origin'],
  ['branch.a;true.merge', 'refs/heads/main'],
  ['submodule.-x.url', 'https://github.com/a/b'],
  [`lfs.https://git.example/a/b.git/info/lfs.access`, 'basic'],
  ['lfs.https://github.com/a/b.git/info/lfs/more.locksverify', 'true'],
  ['http.https://example.com/.extraheader', HEADER],
  ['http.extraheader', HEADER],
  ['includeif.onbranch:main.path', '/no/such/file'],
  ['includeif.hasconfig:remote.*.url:https://github.com/**.path', '/no/such/file'],
  ['includeif.gitdir/i:/a/.git.path', '/no/such/file'],
  ['core.x.bare', 'true'],
]

describe('each key, its subsection and its value', () => {
  let dir = ''
  let plain = ''
  beforeAll(async () => {
    dir = await repo()
    // git reads the newer `extensions` keys in this format only
    git(dir, 'config', 'core.repositoryformatversion', '1')
    plain = await Bun.file(join(dir, '.git', 'config')).text()
  })
  /** What is said of a checkout whose config has this one setting more. */
  async function said(key: string, value: string) {
    await Bun.write(join(dir, '.git', 'config'), plain)
    git(dir, 'config', key, value)
    return refusal(['status'], dir, { HOME: dir, PATH: process.env.PATH ?? '' })
  }

  test.each(TABLE)('%s', async (key, good, bad) => {
    for (const value of good) expect([value, await said(key, value)]).toEqual([value, undefined])
    for (const value of bad) expect([value, await said(key, value)]).toEqual([value, expect.stringContaining('no git runs')])
  })

  test.each(BAD_NAMES)('%s is not allowed', async (key, value) => {
    expect(await said(key, value)).toContain('no git runs')
  })

  test('a setting with no value is a boolean that is true', async () => {
    await Bun.write(join(dir, '.git', 'config'), `${plain}[fetch]\n\tprune\n`)
    expect(await refusal(['status'], dir, {})).toBeUndefined()
    await Bun.write(join(dir, '.git', 'config'), `${plain}[core]\n\teol\n`)
    expect(await refusal(['status'], dir, {})).toContain('core.eol')
  })

  test('partial clone keys are judged by name before the remote is asked for', async () => {
    await Bun.write(join(dir, '.git', 'config'), plain)
    git(dir, 'config', 'core.repositoryformatversion', '1')
    git(dir, 'config', 'remote.--upload-pack=x;true.url', 'https://github.com/a/b')
    git(dir, 'config', 'extensions.partialclone', '--upload-pack=x;true')
    expect(await refusal(['status'], dir, {})).toContain('extensions.partialclone')
  })
})

describe('included files and what the answer says', () => {
  const header = `AUTHORIZATION: basic ${btoa('x-access-token:fake')}`

  /** A checkout that includes a file holding `text` when its git folder is at `condition`. */
  async function including(text: string, condition?: string) {
    const dir = await repo()
    const file = join(await temp(), 'credentials.config')
    await Bun.write(file, text)
    set(dir, [`includeIf.gitdir:${condition ?? join(dir, '.git')}.path`, file])
    return { dir, file }
  }

  test('what actions/checkout saves of its token, in the config or an included file, lets git run', async () => {
    const dir = await repo()
    set(dir, ['http.https://github.com/.extraheader', header])
    expect((await run(['git', 'status'], dir)).ok).toBe(true)
    for (const condition of [undefined, '/github/workspace/.git']) {
      const { dir } = await including(`[http "https://github.com/"]\n\textraheader = ${header}\n`, condition)
      expect((await run(['git', 'status'], dir)).ok).toBe(true)
    }
  })

  test.each([
    ['holds now', undefined],
    ["doesn't hold now", '/elsewhere/.git/worktrees/*'],
  ])('a file included on a condition that %s is judged', async (_, condition) => {
    const { dir, file } = await including('[core]\n\tpager = less\n', condition)
    const why = await refusal(['status'], dir, {})
    expect(why).toContain(`core.pager is in ${file}, which its config includes: remove it there`)
  })

  test('a file an included file includes is judged, and a loop ends', async () => {
    const { dir, file } = await including('')
    const more = join(await temp(), 'more.config')
    await Bun.write(more, `[core]\n\tpager = less\n[includeIf "gitdir:/x/"]\n\tpath = ${file}\n`)
    await Bun.write(file, `[includeIf "gitdir:/y/"]\n\tpath = ${more}\n`)
    expect(await refusal(['status'], dir, {})).toContain(`core.pager is in ${more}`)
  })

  test('the answer says which file has the key, and what to do there', async () => {
    const local = await repo()
    set(local, ['core.pager', 'less'])
    expect(await refusal(['status'], local, {})).toContain('core.pager is in its local config (.git/config): remove it (git config --local')

    const worktree = await repo()
    set(worktree, ['core.repositoryformatversion', '1'], ['extensions.worktreeconfig', 'true'])
    git(worktree, 'config', '--worktree', 'core.pager', 'less')
    expect(await refusal(['status'], worktree, {})).toMatch(/core\.pager is in its worktree config \(.*config\.worktree\): remove it \(git config --worktree/)

    const partial = await repo()
    set(partial, ['core.repositoryformatversion', '1'], ['remote.origin.url', 'https://git.example/a/b'], ['remote.origin.promisor', 'true'])
    expect(await refusal(['status'], partial, {})).toContain('(make a full clone)')
  })

  test("a saved header of another shape is named with the advice, and its value isn't", async () => {
    const secret = `ghs_${'y'.repeat(36)}`
    const dir = await repo()
    set(dir, ['http.https://github.com/.extraheader', `Authorization: token ${secret}`], [`url.https://x:${secret}@example.com/.insteadOf`, 'a:'])
    const why = await run(['git', 'status'], dir).then(
      () => '',
      (error: Error) => error.message,
    )
    expect(why).toContain("a CI checkout's saved credentials: use persist-credentials: false")
    expect(why).toContain('url.https://example.com/.insteadof')
    expect(why).not.toContain(secret)
  })

  const fifo = async () => {
    const path = join(await temp(), 'fifo')
    Bun.spawnSync(['mkfifo', path])
    return path
  }

  test('a pipe the config includes is a config that cannot be read, and nothing waits on it', async () => {
    const dir = await repo()
    set(dir, ['include.path', await fifo()])
    expect(await refusal(['status'], dir, {})).toContain("its config can't be read: git gave no answer in 5 s")
  }, 30_000)

  test('a pipe included on a condition that does not hold is not opened', async () => {
    const dir = await repo()
    set(dir, ['includeIf.gitdir:/elsewhere/.git.path', await fifo()])
    expect(await refusal(['status'], dir, {})).toContain('is not a file')
  })

  test("a pipe where a submodule's .git file would be is not read", async () => {
    const sub = await repo()
    const origin = await repo()
    git(origin, 'submodule', '--quiet', 'add', sub, 'm')
    const elsewhere = await temp()
    Bun.spawnSync(['mkfifo', join(elsewhere, '.git')])
    set(join(origin, 'm'), ['core.worktree', elsewhere])
    expect(await refusal(['status'], join(origin, 'm'), {})).toContain('core.worktree')
  })

  test('the folder git works in follows every -C', () => {
    expect(folderOf(['-c', 'a.b=c', '-C', '/a', '-C', 'b', 'status'], '/x')).toBe('/a/b')
    expect(folderOf(['status', '-C', '/a'], '/x')).toBe('/x')
  })
})

describe('tokens', () => {
  test('GitHub is github.com over https or ssh', () => {
    for (const url of ['https://github.com/a/b', 'https://u:p@github.com/a/b', 'git@github.com:a/b.git', 'ssh://git@github.com/a/b'])
      expect(onGithub(url)).toBe(true)
    for (const url of [
      'http://github.com/a/b',
      'https://github.com.example/a/b',
      'https://example.com?@github.com/a/b',
      'https://example.com/https://github.com/',
      'file:///github.com/a/b',
      '/a/b',
      'git@example.com:a/b',
      'ext::cmd',
    ])
      expect(onGithub(url)).toBe(false)
  })

  async function reached(url: string, args: string[] = ['ls-remote', 'origin']) {
    const dir = await repo()
    const { program, seen } = await spy()
    git(dir, 'remote', 'add', 'origin', url)
    const undo = setEnv({ GIT_SSH_COMMAND: program })
    try {
      await run(['git', ...args], dir)
    } finally {
      undo()
    }
    return seen()
  }

  test('a remote on GitHub gets them, one at another host neither of them', async () => {
    expect(await reached('git@github.com:acme/site.git')).toContain(`ran ${TOKEN} ${TOKEN}`)
    expect(await reached('git@github.com:acme/site.git', ['fetch', '--depth', '1', 'origin'])).toContain(TOKEN)
    const other = await reached('ssh://git@git.example/acme/site.git')
    expect(other).toContain('ran without a token without another')
    expect(other).not.toContain(TOKEN)
    expect(await reached('git@github.com:acme/site.git', ['fetch', 'git@git.example:acme/site.git'])).not.toContain(TOKEN)
  })

  test('a remote that is a folder gets none', async () => {
    const { origin, checkout } = await cloned()
    for (const remote of ['origin', origin]) {
      const { program, seen } = await spy()
      await run(['git', 'fetch', `--upload-pack=${program}`, remote], checkout)
      expect(await seen()).toContain('ran without a token without another')
      expect(await seen()).not.toContain(TOKEN)
    }
  })

  test('a program other than git and gh gets none', async () => {
    const { program, seen } = await spy()
    await run([program])
    expect(await seen()).toContain('ran without a token without another')
  })
})
