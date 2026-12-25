import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contextOf, withTools } from 'just-standards/sdk/testing/repo'
import secretsHistory, { describe as describeLeak, ignoredIn, isIgnored, scanArgs } from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

const git = (dir: string, ...args: string[]) =>
  Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir })
    .stdout.toString()
    .trim()

/** A repo whose history is these commits, each a set of files written (null removes one). */
async function repo(commits: Record<string, string | null>[]) {
  const dir = await mkdtemp(join(tmpdir(), 'standards-gitleaks-test-'))
  dirs.push(dir)
  git(dir, 'init', '-q')
  for (const [i, files] of commits.entries()) {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) await rm(join(dir, path))
      else await Bun.write(join(dir, path), text)
    }
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', `commit ${i}`)
  }
  return dir
}

// A token of GitHub's shape, made up at run time so no test file holds one.
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const token = () => `ghp_${Array.from(crypto.getRandomValues(new Uint8Array(36)), byte => ALNUM[byte % ALNUM.length]).join('')}`
const gitleaksTest = withTools('gitleaks')

test('the subcommand follows the installed version', () => {
  expect(scanArgs('8.30.1', '/r')).toEqual(['git', '/r', '--log-opts=--all'])
  expect(scanArgs('v8.18.4', '/r')).toEqual(['detect', '--source', '/r', '--log-opts=--all'])
  expect(describeLeak({ RuleID: 'github-pat', File: 'app/config.ts', StartLine: 3, Commit: '0123456789abcdef' }, 'app/')).toBe(
    'github-pat in config.ts:3 (commit 0123456)',
  )
})

test('junk: a gitleaks found only through a relative PATH entry is not run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-gitleaks-test-'))
  dirs.push(dir)
  await Bun.write(join(dir, 'bin/gitleaks'), '#!/bin/sh\n')
  await chmod(join(dir, 'bin/gitleaks'), 0o755)
  // a process of its own: PATH is relative from its start, as one with `./node_modules/.bin` on it is
  const code = `const { default: check } = await import(${JSON.stringify(join(import.meta.dir, 'check.ts'))})
console.log((await check({ asset: { id: 'repo', path: '.' } })).evidence)`
  const asked = Bun.spawnSync([process.execPath, '-e', code], { cwd: dir, env: { PATH: 'bin' } })
  expect(asked.stdout.toString()).toStartWith('gitleaks is not installed')
})

// Skipped, with bun's notice, where gitleaks isn't installed; failed there on CI.
describe('junk: the cheapest hacks fail', () => {
  gitleaksTest('a secret removed from the tree is still found in history, by rule, file, line and commit, never by value', async () => {
    const secret = token()
    const dir = await repo([{ 'README.md': '# app\n' }, { 'src/config.ts': `export const token = '${secret}'\n` }, { 'src/config.ts': null }])
    const leaked = git(dir, 'rev-list', '--all').split('\n')[1]!.slice(0, 7)
    const outcome = await secretsHistory(contextOf({ path: dir }))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain(
      `found 1 secrets in 3 commits of ${await Bun.$`git -C ${dir} rev-parse --show-toplevel`.text().then(t => t.trim())}: github-pat in src/config.ts:1 (commit ${leaked})`,
    )
    expect(outcome.evidence).not.toContain(secret)
    expect(outcome.evidence).not.toContain(secret.slice(4, 14))
  })

  gitleaksTest('a secret only on another branch is found: every ref is scanned, not only HEAD', async () => {
    const dir = await repo([{ 'README.md': '# app\n' }])
    git(dir, 'checkout', '-q', '-b', 'feature')
    await Bun.write(join(dir, 'src/key.ts'), `export const key = '${token()}'\n`)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'on a branch')
    git(dir, 'checkout', '-q', '-')
    const outcome = await secretsHistory(contextOf({ path: dir }))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('github-pat in src/key.ts:1')
  })
})

gitleaksTest('a clean history passes; a finding listed in .gitleaksignore passes, named in the evidence as one to confirm rotated', async () => {
  expect((await secretsHistory(contextOf({ path: await repo([{ 'a.ts': 'export const a = 1\n' }]) }))).state).toBe('pass')
  const secret = token()
  const dir = await repo([{ 'k.ts': `const k = '${secret}'\n` }])
  const commit = git(dir, 'rev-parse', 'HEAD')
  await Bun.write(join(dir, '.gitleaksignore'), `# rotated on 2026-11-21\n${commit}:k.ts:github-pat:1\n`)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'ignore the rotated token')
  const outcome = await secretsHistory(contextOf({ path: dir }))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toEndWith(
    `should confirm rotated: 1 findings the repo's .gitleaksignore lists (github-pat in k.ts:1 (commit ${commit.slice(0, 7)}))`,
  )
})

describe("junk: the repo can't silence its own scan", () => {
  gitleaksTest("an allowlist in the repo's .gitleaks.toml is not applied: the token fails", async () => {
    const dir = await repo([{ 'k.ts': `const k = '${token()}'\n`, '.gitleaks.toml': '[allowlist]\npaths = [".*"]\n' }])
    const outcome = await secretsHistory(contextOf({ path: dir }))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('github-pat in k.ts:1')
  })

  gitleaksTest('a .gitleaksignore that lists another finding silences nothing else', async () => {
    const dir = await repo([{ 'k.ts': `const k = '${token()}'\n`, '.gitleaksignore': '0000000000000000000000000000000000000000:k.ts:github-pat:1\n' }])
    expect((await secretsHistory(contextOf({ path: dir }))).state).toBe('fail')
  })
})

test('the ignore file: fingerprints with or without their commit, comments left out', () => {
  const ignored = ignoredIn('# rotated\nabc:k.ts:github-pat:1\nsrc/a.ts:aws-access-token:3 # test key\n\n')
  expect([...ignored]).toEqual(['abc:k.ts:github-pat:1', 'src/a.ts:aws-access-token:3'])
  const leak = (Fingerprint: string) => ({ RuleID: 'r', File: 'f', StartLine: 1, Fingerprint })
  expect(isIgnored(leak('abc:k.ts:github-pat:1'), ignored)).toBe(true)
  expect(isIgnored(leak('def:src/a.ts:aws-access-token:3'), ignored)).toBe(true)
  expect(isIgnored(leak('def:k.ts:github-pat:1'), ignored)).toBe(false)
})

gitleaksTest('a commit hash that the sourcegraph rule matches is not counted as a secret', async () => {
  const sha = Array.from(crypto.getRandomValues(new Uint8Array(20)), byte => byte.toString(16).padStart(2, '0')).join('')
  const dir = await repo([{ 'src/a.ts': `// the filter follows sourcegraph's popover.tsx @ ${sha} (MIT)\nexport const a = 1\n` }])
  const outcome = await secretsHistory(contextOf({ path: dir }))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toEndWith('1 matches of sourcegraph-access-token on a bare 40-hex value (a commit hash, not a token) not counted')
})

test('no checkout is an error', async () => {
  expect((await secretsHistory(contextOf({}))).state).toBe('error')
  expect((await secretsHistory(contextOf({ path: tmpdir() }))).state).toBe('error')
})

// a fixed value (each hex digit three times): a random one spelled a word now and then that gitleaks takes for a placeholder's
const KEY = '71efaeb0f48ac8063cd85fd62131e7cab52d0b5762439994'

gitleaksTest("an empty setting whose match ran into the next line's name is not a secret", async () => {
  const dir = await repo([{ '.env.example': '# lead forms\nRECAPTCHA_SECRET_KEY=""\nBREVO_API_KEY=""\nSITE=sk\n' }])
  const outcome = await secretsHistory(contextOf({ path: dir }))
  expect(outcome.state).toBe('pass')
})

gitleaksTest('junk: a real generic key, or a value written on the line after its name, still fails', async () => {
  const dir = await repo([{ '.env.example': `RECAPTCHA_SECRET_KEY="${KEY}"\nBREVO_API_KEY=\n${KEY}\n` }])
  const outcome = await secretsHistory(contextOf({ path: dir }))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('generic-api-key in .env.example:1')
})
