import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '../context.ts'
import { github } from './github.ts'

// A fake `gh` (STANDARDS_GH_BIN): answers the repository query with a private or a public repo, by the repo's name.
let dir = ''
const bin = process.env.STANDARDS_GH_BIN
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-gh-'))
  const gh = join(dir, 'gh')
  await Bun.write(
    gh,
    `#!/bin/sh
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
