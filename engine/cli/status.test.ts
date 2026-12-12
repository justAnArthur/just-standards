// `standards status` output for a workspace without `manual` results, against a golden recorded before `manual`, X of
// Y and alias passes were added: the additions must leave it as it was (CLAUDE.md: status output stays identical).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CLI = join(import.meta.dir, 'standards.ts')
const GOLDEN = join(import.meta.dir, 'fixtures/status.golden.jsonl')

const item = (id: string, extra = '') => `id: ${id}
version: 2
title: Item ${id}
why: For the golden.
applies_to: [website]
tags: [seo]
${extra}check: { kind: http, requests: [{ path: /, expect: [{ status: 200 }] }] }
`

const ITEMS: Record<string, string> = {
  passes: '',
  fails: '',
  errs: '',
  absent: '',
  older: '',
  moved: 'aliases: [old/moved]\n',
  stale: '',
  blocked: 'requires: [golden/needed]\n',
  needed: '',
  unchecked: '',
  waived: '',
}

const result = (item: string, state: string, extra: object = {}) => ({
  business: 'acme',
  asset: 'site',
  item,
  item_version: 2,
  state,
  evidence: `${item} was ${state}`,
  checked_at: '2099-01-01T00:00:00.000Z',
  ms: 1,
  ...extra,
})

const RESULTS = Object.fromEntries(
  [
    result('golden/passes', 'pass'),
    result('golden/fails', 'fail'),
    result('golden/errs', 'error'),
    result('golden/absent', 'na'),
    result('golden/older', 'pass', { item_version: 1 }),
    // saved under its old key at an older version: still a pass of something else
    result('old/moved', 'pass', { item_version: 1 }),
    result('golden/stale', 'pass', { checked_at: '2000-01-01T00:00:00.000Z' }),
    result('golden/blocked', 'fail'),
    result('golden/needed', 'fail'),
    result('golden/waived', 'fail'),
  ].map(r => [`site:${r.item}`, r]),
)

let dir = ''

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-status-'))
  await Bun.write(
    join(dir, 'businesses/acme.yml'),
    `id: acme
name: Acme
assets:
  - { id: site, kind: website, url: "https://acme.example" }
packs: [golden]
waivers:
  - { item: golden/waived, reason: a reason }
`,
  )
  await Bun.write(join(dir, 'packs/golden/pack.yml'), `id: golden\nversion: 1\ntitle: Golden\nitems: [${Object.keys(ITEMS).join(', ')}]\n`)
  for (const [id, extra] of Object.entries(ITEMS)) await Bun.write(join(dir, `packs/golden/items/${id}/item.yml`), item(id, extra))
  await Bun.write(join(dir, '.state/results/acme.json'), JSON.stringify(RESULTS, null, 2))
})

afterAll(async () => {
  await rm(dir, { recursive: true })
})

test('standards status --json prints what it printed before manual and X of Y', async () => {
  const proc = Bun.spawn(['bun', CLI, 'status', '--json', '--workspace', dir], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  expect(stderr).toBe('')
  expect(code).toBe(0)
  const golden = Bun.file(GOLDEN)
  if (process.env.STANDARDS_WRITE_GOLDEN) await Bun.write(GOLDEN, stdout)
  expect(stdout).toBe(await golden.text())
})
