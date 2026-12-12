// For this pack's tests: a fake `gh` (STANDARDS_GH_BIN) that answers the repository query from a fixture per repo, and
// `repos/<repo>/contents/<file>` from `files`, so the item's check runs through the engine against what the test writes.
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Item, runCheck } from 'just-standards/sdk'

export interface Meta {
  description?: string | null
  homepageUrl?: string | null
  licenseInfo?: { spdxId: string } | null
  isPrivate?: boolean
  isSecurityPolicyEnabled?: boolean
  defaultBranchRef?: { name: string } | null
}

let counter = 0

/**
 * Runs the item's check (read from `item.yml` in `dir`) against a repo with this metadata and these root files; a file
 * given as `{ error }` makes gh fail with that message.
 */
export async function githubOutcome(dir: string, meta: Meta, files: Record<string, string | { error: string }> = {}) {
  const { check } = Item.parse(Bun.YAML.parse(await Bun.file(join(dir, 'item.yml')).text()))
  const bin = await mkdtemp(join(tmpdir(), 'standards-gh-'))
  const repository = { description: null, homepageUrl: null, isArchived: false, isPrivate: false, licenseInfo: null, repositoryTopics: { nodes: [] }, ...meta }
  await Bun.write(join(bin, 'answer.json'), JSON.stringify({ data: { repository } }))
  const routes = Object.entries(files).map(([name, text], i) => {
    const file = join(bin, `file-${i}`)
    // `repos/<owner>/<repo>/contents/<path>` names another repo's file in full (an owner's default `.github` repo)
    const route = name.startsWith('repos/') ? `*${name}\\ *)` : `*/contents/${name}\\ *)`
    return typeof text === 'string' ? `  ${route} cat '${file}' ;;\n` : `  ${route} cat '${file}' >&2; exit 1 ;;\n`
  })
  await Promise.all(Object.values(files).map((text, i) => Bun.write(join(bin, `file-${i}`), typeof text === 'string' ? text : text.error)))
  await Bun.write(
    join(bin, 'gh'),
    `#!/bin/sh\ncase "$* " in\n${routes.join('')}  */contents/*) echo 'Not Found (HTTP 404)' >&2; exit 1 ;;\n  *) cat '${join(bin, 'answer.json')}' ;;\nesac\n`,
  )
  await chmod(join(bin, 'gh'), 0o755)
  const before = process.env.STANDARDS_GH_BIN
  process.env.STANDARDS_GH_BIN = join(bin, 'gh')
  try {
    // a new repo name each run: the engine caches metadata per repo
    const ctx = { business: { id: 'acme' }, asset: { id: 'code', kind: 'repo', repo: `acme/fixture-${++counter}-${Date.now()}` }, item: { check, dir } }
    return await runCheck(ctx as unknown as Parameters<typeof runCheck>[0])
  } finally {
    if (before === undefined) delete process.env.STANDARDS_GH_BIN
    else process.env.STANDARDS_GH_BIN = before
    await rm(bin, { recursive: true, force: true })
  }
}
