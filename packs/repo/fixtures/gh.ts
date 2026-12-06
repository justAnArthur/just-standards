// For this pack's tests: a fake `gh` (STANDARDS_GH_BIN) that answers the repository query from a fixture per repo, so
// the `github` checks run through the engine against metadata the test writes.
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Check, runCheck } from 'just-standards/sdk'

export interface Meta {
  description?: string | null
  homepageUrl?: string | null
  licenseInfo?: { spdxId: string } | null
  isPrivate?: boolean
}

let counter = 0

/** Runs the item's `github` check (read from `item.yml` in `dir`) against a repo with this metadata. */
export async function githubOutcome(dir: string, meta: Meta) {
  const { check } = Bun.YAML.parse(await Bun.file(join(dir, 'item.yml')).text()) as { check: Check }
  const bin = await mkdtemp(join(tmpdir(), 'standards-gh-'))
  const repository = { description: null, homepageUrl: null, isArchived: false, isPrivate: false, licenseInfo: null, repositoryTopics: { nodes: [] }, ...meta }
  await Bun.write(join(bin, 'answer.json'), JSON.stringify({ data: { repository } }))
  await Bun.write(join(bin, 'gh'), `#!/bin/sh\ncat '${join(bin, 'answer.json')}'\n`)
  await chmod(join(bin, 'gh'), 0o755)
  const before = process.env.STANDARDS_GH_BIN
  process.env.STANDARDS_GH_BIN = join(bin, 'gh')
  try {
    // a new repo name each run: the engine caches metadata per repo
    const ctx = { business: { id: 'acme' }, asset: { id: 'code', kind: 'repo', repo: `acme/fixture-${++counter}-${Date.now()}` }, item: { check } }
    return await runCheck(ctx as unknown as Parameters<typeof runCheck>[0])
  } finally {
    if (before === undefined) delete process.env.STANDARDS_GH_BIN
    else process.env.STANDARDS_GH_BIN = before
    await rm(bin, { recursive: true, force: true })
  }
}
