import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '../context.ts'
import { github } from './github.ts'
import { repo } from './repo.ts'
import { checkout } from '../../../sdk/code/checkout.ts'
import { Check } from '../../workspace/index.ts'

// A fake `gh` (STANDARDS_GH_BIN): answers the repository query with a private or a public repo, by the repo's name.
// acme/open reads on GitHub (a README, no LICENSE); acme/locked is a private repo the token doesn't reach (404 for it
// and every file in it); acme/notoken is any repo where gh has no token at all.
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
  const check = (expect: unknown[]) => Check.parse({ kind: 'repo', expect }) as Extract<Check, { kind: 'repo' }>
  const readme = check([{ file: 'README.md' }])
  const banner = check([{ glob: '.github/banner.{svg,png}' }])

  test('a repo it can read: a file that is there passes, one that is not fails', async () => {
    expect(await repo(readme, ctx('acme/open'))).toMatchObject({ state: 'pass' })
    expect(await repo(check([{ file: 'LICENSE' }]), ctx('acme/open'))).toMatchObject({ state: 'fail' })
    expect(await repo(banner, ctx('acme/open'))).toEqual({ state: 'fail', evidence: 'no tracked file matches .github/banner.{svg,png}' })
  })

  test('junk: a private repo the token does not reach is an error, not a missing README or an empty tree', async () => {
    for (const c of [readme, banner, check([{ untracked: '.env' }])]) {
      const outcome = await repo(c, ctx('acme/locked'))
      expect(outcome.state).toBe('error')
      expect(outcome.evidence).toContain("couldn't read github.com/acme/locked on GitHub")
    }
  })

  test('junk: a run with no GitHub token is an error that says so, for every kind that reads the repo', async () => {
    for (const outcome of [await repo(readme, ctx('acme/notoken')), await repo(banner, ctx('acme/notoken'))]) {
      expect(outcome.state).toBe('error')
      expect(outcome.evidence).toContain('gh auth login')
    }
    const field = await github({ kind: 'github', public_only: false, expect: [{ field: 'readme' }] } as Extract<Check, { kind: 'github' }>, ctx('acme/notoken'))
    expect(field.state).toBe('error')
    expect(await checkout(ctx('acme/notoken'))).toMatchObject({ state: 'error' })
  })

  test('a grep is an error without a checkout: it could not run, the repo did not fail it', async () => {
    expect(await repo(check([{ grep: 'TODO' }]), ctx('acme/open'))).toMatchObject({ state: 'error' })
  })
})
