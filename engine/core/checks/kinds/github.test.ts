import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '../context.ts'
import { github } from './github.ts'
import { repo } from './repo.ts'
import { checkout } from '../../../sdk/code/checkout.ts'

// A fake `gh` (STANDARDS_GH_BIN): answers the repository query with a private or a public repo, by the repo's name.
// acme/open reads on GitHub (a README, no LICENSE); acme/locked is a private repo the token doesn't reach (404 for it
// and every file in it); acme/bare reads but has no README; acme/limited reads, then is rate limited or answers 502;
// acme/notoken is any repo where gh has no token at all.
let dir = ''
const bin = process.env.STANDARDS_GH_BIN
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-gh-'))
  const gh = join(dir, 'gh')
  await Bun.write(
    gh,
    `#!/bin/sh
case "$*" in
  *repos/acme/notoken*) echo 'To get started with GitHub CLI, please run:  gh auth login' >&2; exit 4 ;;
  *repos/acme/locked*) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
  *repos/acme/open/git/trees*) printf 'README.md\\nsrc/a.ts\\n'; exit 0 ;;
  *repos/acme/open/contents/README.md*) echo '# Open'; exit 0 ;;
  *repos/acme/open/*) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
  *repos/acme/open*) echo 'acme/open'; exit 0 ;;
  *repos/acme/bare/readme*) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
  *repos/acme/bare*) echo 'acme/bare'; exit 0 ;;
  *repos/acme/limited/git/trees*) echo 'gh: Bad Gateway (HTTP 502)' >&2; exit 1 ;;
  *repos/acme/limited/*) echo 'gh: API rate limit exceeded (HTTP 403)' >&2; exit 1 ;;
  *repos/acme/limited*) echo 'acme/limited'; exit 0 ;;
esac
case "$*" in
  *name=secret*) private=true ;;
  *) private=false ;;
esac
echo '{"data":{"repository":{"description":null,"homepageUrl":null,"isArchived":false,"isPrivate":'$private',"licenseInfo":null,"repositoryTopics":{"nodes":[]}}}}'
`,
  )
  await chmod(gh, 0o755)
  process.env.STANDARDS_GH_BIN = gh
})
afterAll(async () => {
  if (bin === undefined) delete process.env.STANDARDS_GH_BIN
  else process.env.STANDARDS_GH_BIN = bin
  await rm(dir, { recursive: true, force: true })
})

const ctx = (repo: string) => ({ asset: { id: 'code', kind: 'repo', repo } }) as unknown as Context
const homepage = (public_only: boolean) => ({ kind: 'github' as const, public_only, expect: [{ field: 'homepage' as const, absolute_url: true }] })

test('public_only passes a private repo and says why', async () => {
  expect(await github(homepage(true), ctx('acme/secret'))).toEqual({
    state: 'pass',
    evidence: 'github.com/acme/secret is private: this standard holds only public repos',
  })
})

test('public_only still holds a public repo to the standard', async () => {
  expect((await github(homepage(true), ctx('acme/open'))).state).toBe('fail')
})

test('without public_only a private repo is held to it too', async () => {
  expect((await github(homepage(false), ctx('acme/secret'))).state).toBe('fail')
})

describe('a repo read on GitHub, without a checkout', () => {
  const readme = { kind: 'repo' as const, expect: [{ file: 'README.md' }] }
  const license = { kind: 'repo' as const, expect: [{ file: 'LICENSE' }] }
  const banner = { kind: 'repo' as const, expect: [{ glob: '.github/banner.{svg,png}', min: 1, except: [] }] }
  const env = { kind: 'repo' as const, expect: [{ untracked: '.env' }] }
  const todo = { grep: 'TODO', in: '**/*', none: false }
  const readmeField = { kind: 'github' as const, public_only: false, expect: [{ field: 'readme' as const }] }

  test('a repo it can read: a file that is there passes, one that is not fails', async () => {
    expect(await repo(readme, ctx('acme/open'))).toMatchObject({ state: 'pass' })
    expect(await repo(license, ctx('acme/open'))).toMatchObject({ state: 'fail' })
    expect(await repo(banner, ctx('acme/open'))).toEqual({ state: 'fail', evidence: 'no tracked file matches .github/banner.{svg,png}' })
  })

  test('the readme field of a readable repo without a README fails', async () => {
    expect(await github(readmeField, ctx('acme/bare'))).toMatchObject({ state: 'fail' })
  })

  test('junk: a private repo the token does not reach is an error, not a missing README or an empty tree', async () => {
    for (const check of [readme, banner, env]) {
      const outcome = await repo(check, ctx('acme/locked'))
      expect(outcome.state).toBe('error')
      expect(outcome.evidence).toContain("couldn't read github.com/acme/locked on GitHub")
    }
  })

  test('junk: a rate limit or a server error on a readable repo is an error, not a missing file or an empty tree', async () => {
    for (const check of [readme, banner]) {
      const outcome = await repo(check, ctx('acme/limited'))
      expect(outcome.state).toBe('error')
      expect(outcome.evidence).toMatch(/rate limit exceeded \(HTTP 403\)|Bad Gateway \(HTTP 502\)/)
    }
    expect(await github(readmeField, ctx('acme/limited'))).toMatchObject({ state: 'error' })
  })

  test('junk: a run with no GitHub token is an error that says so, for every kind that reads the repo', async () => {
    for (const outcome of [await repo(readme, ctx('acme/notoken')), await repo(banner, ctx('acme/notoken'))]) {
      expect(outcome.state).toBe('error')
      expect(outcome.evidence).toContain('gh auth login')
    }
    expect(await github(readmeField, ctx('acme/notoken'))).toMatchObject({ state: 'error' })
    expect(await checkout(ctx('acme/notoken'))).toMatchObject({ state: 'error' })
  })

  test('a grep is an error without a checkout: it could not run, the repo did not fail it', async () => {
    expect(await repo({ kind: 'repo', expect: [todo] }, ctx('acme/open'))).toMatchObject({ state: 'error' })
  })

  test('a grep that could not run keeps a real failure beside it: a missing file still fails the check', async () => {
    const outcome = await repo({ kind: 'repo', expect: [todo, { file: 'LICENSE' }] }, ctx('acme/open'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('LICENSE')
    expect(outcome.evidence).toContain("couldn't check: grep needs a local checkout")
    // with nothing else wrong, the grep alone makes it an error
    expect(await repo({ kind: 'repo', expect: [todo, { file: 'README.md' }] }, ctx('acme/open'))).toMatchObject({ state: 'error' })
  })
})
