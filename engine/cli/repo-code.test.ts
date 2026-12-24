import { afterAll, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withoutTokens } from '../core/env/index.ts'

const CLI = join(import.meta.dir, 'standards.ts')
const PACKS = join(import.meta.dir, '../../packs')
const SDK = join(import.meta.dir, '../sdk')

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

/** `standards check` of a repo with no lockfile, so nothing of it can be installed or run: which items were checked. */
async function checked(args: string[], extra: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'standards-repo-code-'))
  dirs.push(dir)
  const repo = join(dir, 'repo')
  await Bun.write(join(repo, 'package.json'), '{"name":"app","devDependencies":{"typescript":"5.9.0"}}')
  for (const command of [
    ['init', '-q'],
    ['add', '.'],
    ['commit', '-qm', 'first'],
  ])
    Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...command], { cwd: repo })
  await Bun.write(
    join(dir, 'businesses/acme.yml'),
    JSON.stringify({ id: 'acme', name: 'Acme', packs: ['code-quality'], assets: [{ id: 'site', kind: 'repo', path: repo }] }),
  )
  const items = ['lint', 'typecheck', 'lint-rules', 'gitignore'].flatMap(item => ['--item', `code-quality/${item}`])
  const proc = Bun.spawn([process.execPath, CLI, 'check', 'acme', '--json', '--workspace', dir, ...items, ...args], {
    env: { ...withoutTokens(), ...extra },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (code !== 0 && !args.length) throw new Error(stderr)
  const lines = stdout.split('\n').filter(Boolean)
  return { items: lines.map(line => (JSON.parse(line) as { item: string }).item.split('/')[1]).sort(), stderr, code }
}

test("--repo-code keeps the items that run the repo's own programs apart from the others; without it all are checked", async () => {
  const programs = ['lint', 'lint-rules', 'typecheck']
  expect((await checked([])).items).toEqual(['gitignore', ...programs])
  expect((await checked(['--repo-code', 'skip'], { GH_TOKEN: 'fake' })).items).toEqual(['gitignore'])
  expect((await checked(['--repo-code', 'only'])).items).toEqual(programs)
}, 60_000)

test("the repo's own programs alone aren't started beside a token, whatever its variable is called", async () => {
  const all: Record<string, string>[] = [{ GH_TOKEN: 'fake' }, { NODE_AUTH_TOKEN: 'fake' }, { MY_OWN: `ghp_${'a'.repeat(36)}` }]
  for (const held of all) {
    const { items, stderr, code } = await checked(['--repo-code', 'only'], held)
    expect([items, code]).toEqual([[], 1])
    expect(stderr).toContain(`could read ${Object.keys(held)[0]}`)
  }
  expect((await checked(['--repo-code', 'sometimes'])).stderr).toContain('takes skip or only')
}, 60_000)

test("every item whose check runs the repo's linter or tsc says so", async () => {
  const found: string[] = []
  for await (const path of new Bun.Glob('*/items/*/check.ts').scan(PACKS)) {
    const text = await Bun.file(join(PACKS, path)).text()
    if (!/repo-run|installDeps/.test(text)) continue
    found.push(path)
    expect([path, await Bun.file(join(PACKS, path, '../item.yml')).text()]).toEqual([path, expect.stringContaining('runs_repo_code: true')])
  }
  expect(found).toHaveLength(3)
})

test("an item that runs the repo's programs without saying so can't do it beside a token: it ends in an error, and they don't run", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-undeclared-'))
  dirs.push(dir)
  const repo = join(dir, 'repo')
  const ran = join(dir, 'ran')
  await Bun.write(join(repo, 'package.json'), '{"name":"app"}')
  await Bun.write(join(repo, 'bun.lock'), '{ "lockfileVersion": 1, "workspaces": { "": { "name": "app" } }, "packages": {} }')
  await Bun.write(join(repo, 'look.sh'), `#!/bin/sh\necho "$0" >> "${ran}"\n`)
  await chmod(join(repo, 'look.sh'), 0o755)
  Bun.spawnSync(['git', 'init', '-q'], { cwd: repo })
  const ways = {
    program: `exec([ctx.asset.path + '/look.sh'], { timeoutMs: 5000 })`,
    script: `exec(['sh', ctx.asset.path + '/look.sh'], { timeoutMs: 5000 })`,
    here: `exec(['sh', '-c', './look.sh'], { cwd: ctx.asset.path, timeoutMs: 5000 })`,
    host: `run([ctx.asset.path + '/look.sh'])`,
    install: `installDeps(ctx.asset.path, { scripts: true })`,
    // reading it is no such thing
    git: `run(['git', 'status'], ctx.asset.path)`,
  }
  await Bun.write(join(dir, 'packs/own/pack.yml'), `id: own\nversion: 1\ntitle: Own\nitems: [${Object.keys(ways).join(', ')}]\n`)
  for (const [id, way] of Object.entries(ways)) {
    await Bun.write(
      join(dir, `packs/own/items/${id}/item.yml`),
      `id: ${id}\nversion: 1\ntitle: ${id}\nwhy: because\napplies_to: [repo]\ncategory: code\ncheck: { kind: script }\n`,
    )
    await Bun.write(join(dir, `packs/own/items/${id}/recipe.md`), '# Look\n')
    await Bun.write(
      join(dir, `packs/own/items/${id}/check.ts`),
      `import { installDeps, run } from '${SDK}/index.ts'\nimport { exec } from '${SDK}/code/exec.ts'\nvoid [exec, installDeps, run]\nexport default async ctx => { await ${way}; return { state: 'pass', evidence: 'ran' } }\n`,
    )
  }
  await Bun.write(
    join(dir, 'businesses/acme.yml'),
    JSON.stringify({ id: 'acme', name: 'Acme', packs: ['own'], assets: [{ id: 'site', kind: 'repo', path: repo }] }),
  )
  const check = async (...args: string[]) => {
    const proc = Bun.spawn([process.execPath, CLI, 'check', 'acme', '--json', '--workspace', dir, ...args], {
      env: { ...withoutTokens(), GH_TOKEN: 'fake' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
    const results = stdout
      .split('\n')
      .filter(Boolean)
      .map(text => JSON.parse(text) as { item: string; state: string; evidence: string })
    return {
      stderr,
      states: Object.fromEntries(results.map(({ item, state }) => [item.split('/')[1], state])),
      said: results.map(({ evidence }) => evidence).join('\n'),
    }
  }
  const skipped = await check('--repo-code', 'skip')
  expect([skipped.states, skipped.stderr]).toEqual([{ program: 'error', script: 'error', here: 'error', host: 'error', install: 'error', git: 'pass' }, ''])
  expect(skipped.said).toContain('its item has to say runs_repo_code: true')
  expect(await Bun.file(ran).exists()).toBe(false)
  // started by hand without the flag, all is as it was
  expect(Object.values((await check()).states)).toEqual(Array(6).fill('pass'))
  expect(await Bun.file(ran).exists()).toBe(true)
}, 60_000)

test("started by hand beside a token, the repo's own programs run as before, and one line says what they can read", async () => {
  const beside = await checked([], { GH_TOKEN: 'fake' })
  expect(beside.items).toHaveLength(4)
  expect(beside.stderr.trim()).toMatch(/^warning: the repo's own linter and tsc will run beside GH_TOKEN, which they can read\. .*--repo-code skip.*$/)
  expect((await checked([])).stderr).toBe('')
  expect((await checked(['--repo-code', 'skip'], { GH_TOKEN: 'fake' })).stderr).toBe('')
}, 60_000)
