import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CheckRequest } from './executor.ts'
import { secretVar } from 'just-standards/env'
import {
  CHECK_BYPASS_SECRET,
  CHECK_BYPASS_VAR,
  checkBypassOf,
  checkCommands,
  checkEnv,
  checkoutDir,
  checkoutPlan,
  cloneCommand,
  cloneNote,
  ENGINE_DIR,
  engineSyncScript,
  installEnv,
  installScript,
  lineSplitter,
  NPM_LATEST,
  npmLatestCommand,
  PREPARED_TTL_MS,
  packagesTokenOf,
  redact,
  sourceCommands,
  tokenNote,
  workspaceFiles,
} from './sandbox.ts'

const STANDARDS = Bun.resolveSync('just-standards/cli', import.meta.dir)

const request = (patch: Partial<CheckRequest> = {}): CheckRequest => ({
  runId: 'run-1',
  business: {
    id: 'acme',
    name: 'Acme, Inc.: "the" shop',
    packs: ['website', 'repo@1'],
    waivers: [{ item: 'website/icons', asset: 'site', reason: 'Switched off for this asset' }],
  },
  assets: [
    { id: 'site', kind: 'website', url: 'https://acme.example.com' },
    { id: 'code', kind: 'repo', repo: 'acme/www' },
  ],
  historyItems: [],
  ...patch,
})

describe('workspace files', () => {
  test('the business file loads with the engine, its packs and assets as asked', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'standards-ws-'))
    try {
      for (const file of workspaceFiles(request())) {
        await mkdir(join(dir, file.path, '..'), { recursive: true })
        await writeFile(join(dir, file.path), file.content)
      }
      // The engine's own CLI reads it: its schema, and that every pack exists.
      const cli = Bun.spawn(['bun', STANDARDS, 'workspace', '--workspace', dir, '--json'], { stdout: 'pipe', stderr: 'pipe' })
      const [out, err, code] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
      expect(err).toBe('')
      expect(code).toBe(0)
      const { businesses } = JSON.parse(out) as { businesses: { id: string; name: string; packs: string[]; assets: unknown[]; waivers: unknown[] }[] }
      expect(businesses).toHaveLength(1)
      const [business] = businesses
      expect(business?.id).toBe('acme')
      expect(business?.name).toBe('Acme, Inc.: "the" shop')
      expect(business?.packs).toEqual(['website', 'repo@1'])
      expect(business?.waivers).toEqual([{ item: 'website/icons', asset: 'site', reason: 'Switched off for this asset' }])
      expect(business?.assets).toEqual([
        { id: 'site', kind: 'website', url: 'https://acme.example.com' },
        { id: 'code', kind: 'repo', repo: 'acme/www' },
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('one file, under businesses/, named by the business', () => {
    expect(workspaceFiles(request()).map(file => file.path)).toEqual(['businesses/acme.yml'])
  })

  test('pack sources: packs.yml points at each clone, made at its commit before the checks', () => {
    const withSources = request({
      sources: [
        { id: 'acme-standards', repo: 'acme/standards', sha: 'abc123', token: 'ghs_secret' },
        { id: 'pub-packs', repo: 'pub/packs', sha: 'def456' },
      ],
    })
    const packsYml = workspaceFiles(withSources).find(file => file.path === 'packs.yml')
    expect(JSON.parse(packsYml!.content)).toEqual([
      { id: 'acme-standards', path: '.state/pack-sources/acme-standards' },
      { id: 'pub-packs', path: '.state/pack-sources/pub-packs' },
    ])
    const commands = sourceCommands(withSources, '/ws')
    expect(commands.map(command => command.args.filter(arg => !arg.startsWith('http.extraHeader')))).toEqual([
      ['-c', 'clone', '--quiet', '--no-checkout', 'https://github.com/acme/standards.git', '/ws/.state/pack-sources/acme-standards'],
      ['-C', '/ws/.state/pack-sources/acme-standards', 'checkout', '--quiet', '--detach', 'abc123'],
      ['clone', '--quiet', '--no-checkout', 'https://github.com/pub/packs.git', '/ws/.state/pack-sources/pub-packs'],
      ['-C', '/ws/.state/pack-sources/pub-packs', 'checkout', '--quiet', '--detach', 'def456'],
    ])
    // The token rides in a header of the clone alone: never in the URL, so never in the clone's config.
    expect(commands[0]!.args.some(arg => arg.includes(Buffer.from('x-access-token:ghs_secret').toString('base64')))).toBe(true)
    expect(commands.flatMap(command => command.args).some(arg => arg.includes('ghs_secret'))).toBe(false)
    expect(commands[0]!.secret).toBe('ghs_secret')
  })
})

describe('check commands', () => {
  test('every item in one run when none are named', () => {
    expect(checkCommands(request())).toEqual([[`${ENGINE_DIR}/engine/cli/standards.ts`, 'check', 'acme', '--json']])
  })

  test('one run per named item and asset: a re-check of one cell', () => {
    expect(checkCommands(request({ items: ['website/robots'], onlyAssets: ['site'] })).map(args => args.slice(-4))).toEqual([
      ['--item', 'website/robots', '--asset', 'site'],
    ])
  })

  test('every named item in one run, so items sharing work (the linter and tsc) share it', () => {
    const commands = checkCommands(request({ items: ['code-quality/lint', 'code-quality/typecheck'], onlyAssets: ['code'] }))
    expect(commands.map(args => args.slice(4))).toEqual([['--item', 'code-quality/lint', '--item', 'code-quality/typecheck', '--asset', 'code']])
  })
})

describe('line splitter', () => {
  test('lines across chunk boundaries come out whole and in order', () => {
    const lines = lineSplitter()
    expect(lines.push('{"a":')).toEqual([])
    expect(lines.push('1}\n{"b"')).toEqual(['{"a":1}'])
    expect(lines.push(':2}\n{"c":3}\n')).toEqual(['{"b":2}', '{"c":3}'])
    expect(lines.end()).toEqual([])
  })

  test('a last line without a newline comes out at the end; CRLF and blank lines are dropped', () => {
    const lines = lineSplitter()
    expect(lines.push('one\r\n\n')).toEqual(['one'])
    expect(lines.push('two')).toEqual([])
    expect(lines.end()).toEqual(['two'])
    expect(lines.end()).toEqual([])
  })
})

describe('engine sync', () => {
  const git = (cwd: string, ...args: string[]) => {
    const done = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
    if (done.exitCode !== 0) throw new Error(done.stderr.toString())
    return done.stdout.toString().trim()
  }
  const bash = (script: string) => Bun.spawnSync(['bash', '-euo', 'pipefail', '-c', script])

  test('moves a snapshot engine at an older commit to the deployment commit, and leaves a current one alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'engine-sync-'))
    try {
      const origin = join(root, 'origin')
      await mkdir(join(origin, 'apps'), { recursive: true })
      await writeFile(join(origin, 'package.json'), '{"name":"engine","private":true}\n')
      await writeFile(join(origin, 'apps', 'web.txt'), 'the web app\n')
      git(root, 'init', '-q', '-b', 'main', origin)
      git(origin, 'add', '.')
      git(origin, 'commit', '-qm', 'old')
      git(origin, 'config', 'uploadpack.allowReachableSHA1InWant', 'true')
      const engine = join(root, 'engine')
      git(root, 'clone', '-q', origin, engine)
      await rm(join(engine, 'apps'), { recursive: true })
      await writeFile(join(origin, 'pack.txt'), 'a new pack\n')
      git(origin, 'add', '.')
      git(origin, 'commit', '-qm', 'new')
      const head = git(origin, 'rev-parse', 'HEAD')

      const moved = bash(engineSyncScript(head, engine))
      expect(moved.stderr.toString()).not.toContain('error')
      expect(moved.exitCode).toBe(0)
      expect(git(engine, 'rev-parse', 'HEAD')).toBe(head)
      expect(await Bun.file(join(engine, 'pack.txt')).exists()).toBe(true)
      expect(await Bun.file(join(engine, 'apps', 'web.txt')).exists()).toBe(false)

      // Already there: nothing fetched, so an unreachable origin doesn't matter.
      git(engine, 'remote', 'set-url', 'origin', join(root, 'gone'))
      expect(bash(engineSyncScript(head, engine)).exitCode).toBe(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('refuses anything but a commit, so nothing else reaches the script', () => {
    expect(() => engineSyncScript('main; rm -rf /')).toThrow('not a commit')
  })
})

describe('repo checkouts', () => {
  const mono = (patch: Partial<CheckRequest> = {}) =>
    request({
      assets: [
        { id: 'site', kind: 'website', url: 'https://acme.example.com' },
        { id: 'camasys', kind: 'repo', repo: 'acme/camasys', appDir: 'frontend/apps/www' },
        { id: 'www', kind: 'repo', repo: 'acme/www' },
      ],
      expected: [
        { asset: 'site', item: 'seo/robots', version: 1 },
        { asset: 'camasys', item: 'code-quality/lint', version: 1 },
        { asset: 'camasys', item: 'security-source/secrets-history', version: 1 },
        { asset: 'www', item: 'repo/readme', version: 1 },
      ],
      historyItems: ['security-source/secrets-history'],
      ...patch,
    })

  test('a cloned repo’s path is its checkout, or the app folder in it; one not cloned keeps none, and the engine reads it', async () => {
    const files = workspaceFiles(mono(), ['camasys'])
    const { assets } = JSON.parse(files[0]!.content) as { assets: { id: string; path?: string }[] }
    expect(assets.map(asset => [asset.id, asset.path])).toEqual([
      ['site', undefined],
      ['camasys', '/vercel/sandbox/.worktrees/std-camasys/frontend/apps/www'],
      ['www', undefined],
    ])
    expect(JSON.parse(workspaceFiles(mono(), ['www'])[0]!.content).assets[2].path).toBe('/vercel/sandbox/.worktrees/std-www')
    const dir = await mkdtemp(join(tmpdir(), 'standards-ws-'))
    try {
      await mkdir(join(dir, 'businesses'), { recursive: true })
      await writeFile(join(dir, files[0]!.path), files[0]!.content)
      const cli = Bun.spawn(['bun', STANDARDS, 'workspace', '--workspace', dir, '--json'], { stdout: 'pipe', stderr: 'pipe' })
      const [out, code] = await Promise.all([new Response(cli.stdout).text(), cli.exited])
      expect(code).toBe(0)
      expect(JSON.parse(out).businesses[0].assets[1]).toMatchObject({ id: 'camasys', path: '/vercel/sandbox/.worktrees/std-camasys/frontend/apps/www' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('the checkout is under .worktrees/std-<asset>, the engine’s own: the linter and tsc run in it, on its install', () => {
    // packs/code-quality/repo-run.ts checks a folder in place when it matches this
    expect(checkoutDir('camasys')).toMatch(/\/\.worktrees\/std-[^/]+$/)
  })

  test('each repo asset is cloned: with its history only for an item that reads it, installed only for the linter and tsc', () => {
    expect(checkoutPlan(mono()).map(plan => [plan.asset.id, plan.history, plan.install])).toEqual([
      ['camasys', true, true],
      ['www', false, false],
    ])
    // a batch of camasys without gitleaks or tsc: a shallow clone, nothing installed
    expect(checkoutPlan(mono({ onlyAssets: ['camasys'], items: ['repo/readme'] })).map(plan => [plan.asset.id, plan.history, plan.install])).toEqual([
      ['camasys', false, false],
    ])
    expect(checkoutPlan(mono({ onlyAssets: ['site'] }))).toEqual([])
    // the request's historyItems decide, from the items' own item.yml: any pack's item, none by its key alone
    expect(checkoutPlan(mono({ historyItems: [] })).map(plan => plan.history)).toEqual([false, false])
    expect(checkoutPlan(mono({ historyItems: ['repo/readme'] })).map(plan => [plan.asset.id, plan.history])).toEqual([
      ['camasys', false],
      ['www', true],
    ])
  })

  test('the clone: shallow, or every branch with its history; the token in a header of that command alone', () => {
    const [camasys, www] = checkoutPlan(mono())
    const full = cloneCommand(camasys!, 'ghs_run')
    expect(full.args.slice(2)).toEqual([
      'clone',
      '--quiet',
      '--no-single-branch',
      'https://github.com/acme/camasys.git',
      '/vercel/sandbox/.worktrees/std-camasys',
    ])
    expect(full.args[1]).toBe(`http.extraHeader=AUTHORIZATION: basic ${Buffer.from('x-access-token:ghs_run').toString('base64')}`)
    expect(full.args.some(arg => arg.includes('ghs_run'))).toBe(false)
    expect(full.secret).toBe('ghs_run')
    // without a token (an untrusted pack source took it away): a public repo still clones
    expect(cloneCommand(www!, undefined).args).toEqual([
      'clone',
      '--quiet',
      '--depth',
      '1',
      '--no-tags',
      'https://github.com/acme/www.git',
      '/vercel/sandbox/.worktrees/std-www',
    ])
  })

  test('the setup log names the untrusted pack source that took the token away, and a failed clone says its checks cannot read it', () => {
    const untrusted = request({ untrustedSources: ['someone/packs'] })
    expect(tokenNote(untrusted)).toBe(
      'this run has no GitHub token: it includes the untrusted pack source someone/packs, so private repos are neither cloned nor read on GitHub. Mark it trusted to check them.',
    )
    expect(tokenNote(request({ untrustedSources: ['a/one', 'b/two'] }))).toContain('the untrusted pack sources a/one, b/two')
    // a trusted run, or one with a token, has nothing to explain
    expect(tokenNote(request())).toBeUndefined()
    expect(tokenNote(request({ untrustedSources: ['someone/packs'], githubToken: 'ghs_run' }))).toBeUndefined()

    const [camasys] = checkoutPlan(mono({ untrustedSources: ['someone/packs'] }))
    const said = "fatal: could not read Username for 'https://github.com': No such device or address"
    expect(cloneNote(camasys!, untrusted, said)).toBe(
      `couldn't clone acme/camasys, and the run has no GitHub token to read it there either, so its checks that read it say they couldn't check: ${said}`,
    )
    expect(cloneNote(camasys!, mono({ githubToken: 'ghs_run' }), 'fatal: x')).toBe("couldn't clone acme/camasys, so its checks read it on GitHub: fatal: x")
  })

  test('secrets are cut out of what the run keeps', () => {
    expect(redact('fatal: token fake-github-token refused; test-oauth-token-2 too', ['fake-github-token', 'test-oauth-token-2', undefined])).toBe(
      'fatal: token … refused; … too',
    )
  })
})

describe('install', () => {
  /** A monorepo whose lockfile is at frontend/, and a `pnpm` on PATH that says where and how it ran, and what ~/.npmrc held. */
  const setUpRepo = async (pnpm: string) => {
    const root = await mkdtemp(join(tmpdir(), 'install-'))
    const repo = join(root, 'repo')
    await mkdir(join(repo, 'frontend', 'apps', 'www'), { recursive: true })
    await writeFile(join(repo, 'frontend', 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n")
    await mkdir(join(root, 'bin'))
    await mkdir(join(root, 'home'))
    await writeFile(join(root, 'bin', 'pnpm'), pnpm)
    await Bun.$`chmod +x ${join(root, 'bin', 'pnpm')}`
    const install = (token?: string) =>
      Bun.spawnSync(['bash', '-uo', 'pipefail', '-c', installScript(repo, join(repo, 'frontend', 'apps', 'www'), 30)], {
        env: { PATH: `${join(root, 'bin')}:${process.env.PATH}`, HOME: join(root, 'home'), TMPDIR: root, ...(token ? { NODE_AUTH_TOKEN: token } : {}) },
      })
    return { root, repo, install }
  }

  test('at the nearest lockfile above the app folder, with its package manager, scripts off; GitHub Packages read through a user .npmrc naming the variable', async () => {
    const { root, repo, install } = await setUpRepo(`#!/bin/sh
echo "$PWD $*" > "$TMPDIR/ran"
cat "$HOME/.npmrc" > "$TMPDIR/npmrc"
mkdir -p node_modules
`)
    try {
      const done = install('ghs_secret_token')
      expect(done.exitCode).toBe(0)
      expect(done.stderr.toString()).toContain('installed with `pnpm install --frozen-lockfile --ignore-scripts` in /frontend')
      expect(await Bun.file(join(root, 'ran')).text()).toBe(`${join(repo, 'frontend')} install --frozen-lockfile --ignore-scripts\n`)
      // the variable's name, never the token; gone after the install
      expect(await Bun.file(join(root, 'npmrc')).text()).toBe('//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n')
      expect(await Bun.file(join(root, 'home', '.npmrc')).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a failed install says why and leaves no node_modules, so the check that needed it says so itself', async () => {
    const { root, repo, install } = await setUpRepo(`#!/bin/sh
mkdir -p node_modules/half
echo "ERR_PNPM_FETCH_401 GET https://npm.pkg.github.com/@acme%2Fui: Unauthorized - 401" >&2
exit 1
`)
    try {
      const done = install()
      expect(done.exitCode).toBe(1)
      expect(done.stderr.toString()).toContain('`pnpm install --frozen-lockfile --ignore-scripts` in /frontend failed or took over 30 s: ERR_PNPM_FETCH_401')
      expect(await Bun.file(join(repo, 'frontend', 'node_modules', 'half')).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('no lockfile up to the repo root: nothing installed, and no failure', async () => {
    const { root, repo, install } = await setUpRepo('#!/bin/sh\nexit 1\n')
    try {
      await rm(join(repo, 'frontend', 'pnpm-lock.yaml'))
      const done = install()
      expect(done.exitCode).toBe(0)
      expect(done.stderr.toString()).toContain('no lockfile')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

test('a prepared snapshot expires in a day: Vercel takes 0 (never) or at least a day, and the run releases it sooner', () => {
  expect(PREPARED_TTL_MS).toBe(86_400_000)
})

test('GitHub Packages is read with the deployment’s PAT before the App’s packages token, and with neither for an untrusted run', () => {
  const trusted = request({ githubToken: 'ghs_repo', packagesToken: 'ghs_packages' })
  expect(packagesTokenOf(trusted, 'ghp_pat')).toBe('ghp_pat')
  expect(packagesTokenOf(trusted, undefined)).toBe('ghs_packages')
  expect(packagesTokenOf(request(), 'ghp_pat')).toBeUndefined()
})

describe("the run's secrets, each only where it is needed", () => {
  // The engine's own exec and run, as a pack's check gets them (just-standards/sdk), resolved here: the harness runs elsewhere.
  const SDK = Bun.resolveSync('just-standards/sdk', import.meta.dir)
  const SDK_EXEC = Bun.resolveSync('just-standards/sdk/exec', import.meta.dir)
  const options = { claude: { CLAUDE_CODE_OAUTH_TOKEN: 'test-oauth-token' }, psiKey: 'test-psi-key', packagesToken: 'ghp_test_packages_pat' }
  const repoRun = request({
    onlyAssets: ['code'],
    items: ['code-quality/lint', 'code-quality/deps-current'],
    githubToken: 'ghs_test_repo',
    packagesToken: 'ghs_test_app_packages',
  })
  const site = (patch: Partial<CheckRequest> = {}) =>
    request({
      assets: [
        { id: 'site', kind: 'website', url: 'https://acme.example.com', checkBypass: 'acme-site-bypass-secret-0123' },
        { id: 'code', kind: 'repo', repo: 'acme/www' },
      ],
      onlyAssets: ['site'],
      ...patch,
    })

  /**
   * Runs, under `env` as the engine's process would have it, the engine's `exec` (how a check runs the repo's lint,
   * tsc or a script of its own) and `run` (git, gh) on a fake repo script that prints the environment it sees.
   */
  async function seenBy(env: Record<string, string>) {
    const dir = await mkdtemp(join(tmpdir(), 'repo-script-'))
    try {
      const script = join(dir, 'lint.sh')
      await writeFile(script, '#!/bin/sh\nenv\n')
      await writeFile(
        join(dir, 'harness.ts'),
        `import { run } from '${SDK}'
import { exec } from '${SDK_EXEC}'
const repo = await exec(['sh', '${script}'], { cwd: '${dir}', timeoutMs: 10_000 })
const host = await run(['sh', '${script}'], '${dir}')
console.log(JSON.stringify({ repo: repo.stdout, host: host.stdout }))`,
      )
      const child = Bun.spawn(['bun', join(dir, 'harness.ts')], { env: { PATH: process.env.PATH ?? '', HOME: dir, ...env }, stdout: 'pipe', stderr: 'pipe' })
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
      expect(err).toBe('')
      expect(code).toBe(0)
      return JSON.parse(out) as { repo: string; host: string }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  test("a repo's checks get the run's repo token for gh, but never the packages token nor a bypass secret", () => {
    const env = checkEnv(repoRun, options)
    expect(env.GH_TOKEN).toBe('ghs_test_repo')
    expect(env.STANDARDS_NPM_LATEST).toBe(NPM_LATEST)
    for (const value of ['ghp_test_packages_pat', 'ghs_test_app_packages']) expect(Object.values(env)).not.toContain(value)
    expect(Object.keys(env).filter(name => /NODE_AUTH_TOKEN|NPM_TOKEN|STANDARDS_SECRET_/.test(name))).toEqual([])
  })

  test("a repo script the checks run sees none of the run's tokens; git and gh see the repo token alone", async () => {
    const env = { ...checkEnv(repoRun, options), NODE_AUTH_TOKEN: 'ghp_leaked_packages', [CHECK_BYPASS_VAR]: 'leaked-bypass-secret' }
    const { repo, host } = await seenBy(env)
    for (const secret of ['ghs_test_repo', 'ghp_leaked_packages', 'leaked-bypass-secret', 'test-oauth-token', 'test-psi-key'])
      expect(repo).not.toContain(secret)
    expect(repo).toContain('CI=1')
    expect(host).toContain('GH_TOKEN=ghs_test_repo')
    for (const secret of ['ghp_leaked_packages', 'leaked-bypass-secret', 'test-oauth-token', 'test-psi-key']) expect(host).not.toContain(secret)
  })

  test("a website checked alone gets its own bypass secret, in the engine's environment, and the workspace only names it", async () => {
    const env = checkEnv(site(), options)
    expect(env[CHECK_BYPASS_VAR]).toBe('acme-site-bypass-secret-0123')
    expect(secretVar(CHECK_BYPASS_SECRET)).toBe(CHECK_BYPASS_VAR)
    const [file] = workspaceFiles(site())
    expect(file!.content).not.toContain('acme-site-bypass-secret')
    const { assets } = JSON.parse(file!.content) as { assets: { id: string; check_bypass?: string }[] }
    expect(assets.map(asset => [asset.id, asset.check_bypass])).toEqual([
      ['site', CHECK_BYPASS_SECRET],
      ['code', undefined],
    ])
    // and a script the engine ran (there is none on a website's run) still wouldn't see it
    expect((await seenBy(env)).repo).not.toContain('acme-site-bypass-secret')
  })

  test('no bypass secret where a repo is cloned, a snapshot is reused, or more than the website is checked', () => {
    expect(checkBypassOf(site())).toBe('acme-site-bypass-secret-0123')
    expect(checkBypassOf(site({ onlyAssets: undefined }))).toBeUndefined()
    expect(checkBypassOf(site({ onlyAssets: ['site', 'code'] }))).toBeUndefined()
    expect(checkBypassOf(site({ prepared: { base: 'snap_1', checkouts: [], notes: '' } }))).toBeUndefined()
    expect(checkBypassOf(site({ onlyAssets: ['code'] }))).toBeUndefined()
    expect(checkEnv(site({ onlyAssets: ['code'] }), options)[CHECK_BYPASS_VAR]).toBeUndefined()
    expect(workspaceFiles(site({ onlyAssets: ['code'] }))[0]!.content).not.toContain('check_bypass')
  })

  test('the packages token goes to the install and the step that reads the private packages, and nothing of the run besides', () => {
    expect(installEnv('ghp_test_packages_pat')).toEqual({
      NODE_AUTH_TOKEN: 'ghp_test_packages_pat',
      NPM_TOKEN: 'ghp_test_packages_pat',
      GITHUB_TOKEN: 'ghp_test_packages_pat',
    })
    expect(installEnv(undefined)).toEqual({})
    const [plan] = checkoutPlan(repoRun)
    expect(npmLatestCommand(plan!, 'ghp_test_packages_pat')).toEqual({
      cmd: 'bun',
      args: [`${ENGINE_DIR}/engine/cli/npm-latest.ts`, checkoutDir('code'), NPM_LATEST],
      cwd: ENGINE_DIR,
      env: { NODE_AUTH_TOKEN: 'ghp_test_packages_pat' },
    })
  })
})
