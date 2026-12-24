// What a fix run does with a repo's pull request where its preview says little: read against the loop from outside, so it
// holds wherever the code that delivers a pull request lives.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadWorkspace } from '../workspace/index.ts'
import { fix, type RunEvent } from './fix.ts'

const PR = 'https://github.com/acme/widgets/pull/7'
const server = Bun.serve({ port: 0, fetch: () => new Response('<html lang="en"></html>') })
const before = { ...process.env }
let dir = ''
let checkout = ''

// `pr view` answers with FAKE_GH_SHA for its first FAKE_GH_VIEWS calls (every one when unset), and fails after
const GH = (log: string) => `#!/bin/sh
echo "$*" >> "${log}"
case "$1 $2" in
  "pr list") echo '[{"url":"${PR}","number":7}]' ;;
  "pr view")
    [ "$(grep -c '^pr view' "${log}")" -gt "\${FAKE_GH_VIEWS:-99}" ] && exit 1
    echo "{\\"headRefOid\\":\\"$FAKE_GH_SHA\\"}" ;;
  "pr ready"|"pr edit"|"label create") ;;
  *) exit 1 ;;
esac
`

const item = (id: string, check: string, extra = '') =>
  `id: ${id}\nversion: 1\ntitle: The ${id}\nwhy: because\napplies_to: [website]\ncategory: seo\n${extra}check: ${check}\n`
const IGNORES = '{ kind: repo, expect: [{ file: .gitignore }] }'
const ANSWERS = '{ kind: http, requests: [{ path: /, expect: [{ status: 200 }] }] }'

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-target-'))
  checkout = join(dir, 'widgets')
  const write = (path: string, text: string) => Bun.write(join(dir, 'ws', path), text)
  await Bun.write(join(dir, 'gh'), GH(join(dir, 'gh.log')))
  await chmod(join(dir, 'gh'), 0o755)
  await write('packs/kit/pack.yml', 'id: kit\nversion: 1\ntitle: Kit\nitems: [ignores, answers, live]\n')
  await write('packs/kit/items/ignores/item.yml', item('ignores', IGNORES))
  await write('packs/kit/items/answers/item.yml', item('answers', ANSWERS))
  await write('packs/kit/items/live/item.yml', item('live', ANSWERS, 'preview: false\n'))
  await write(
    'businesses/acme.yml',
    `id: acme\nname: Acme\nassets:\n  - { id: site, kind: website, url: "http://localhost:${server.port}", repo: acme/widgets, path: ${checkout} }\npacks: [kit]\n`,
  )
  await write('workers.yml', '- { id: w, runtime: claude-code, model: haiku }\n')

  const git = (cwd: string, ...args: string[]) => {
    const done = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd })
    if (!done.success) throw new Error(`git ${args.join(' ')}: ${done.stderr.toString()}`)
  }
  git(dir, 'init', '-q', '-b', 'main', 'origin')
  git(join(dir, 'origin'), 'commit', '-q', '--allow-empty', '-m', 'first')
  git(dir, 'clone', '-q', join(dir, 'origin'), checkout)
})

afterEach(() => {
  for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name]
  Object.assign(process.env, before)
})

afterAll(async () => {
  server.stop(true)
  await rm(dir, { recursive: true, force: true })
})

/** A fix of `items`, with the stand-ins told `fake`: its record, what the worker was sent back with, and gh's calls. */
async function fixing(items: string[], fake: Record<string, string>, onEvent: (event: RunEvent, stop: AbortController) => void = () => {}) {
  await Bun.write(join(dir, 'gh.log'), '')
  await rm(join(dir, 'reviews'), { force: true })
  Object.assign(process.env, {
    STANDARDS_GH_BIN: join(dir, 'gh'),
    STANDARDS_CLAUDE_BIN: join(import.meta.dir, 'fixtures/fake-claude.ts'),
    FAKE_REVIEW_COUNT: join(dir, 'reviews'),
    FAKE_GH_SHA: 'abc1234',
    ...fake,
  })
  const ws = await loadWorkspace(join(dir, 'ws'))
  const stop = new AbortController()
  const heard: string[] = []
  const emit = (event: RunEvent) => {
    if (event.type === 'claude') heard.push(...[JSON.parse(event.line).heard].filter(Boolean))
    onEvent(event, stop)
  }
  const run = await fix(ws, ws.businesses[0]!, 'site', items, { worker: 'w', signal: stop.signal, emit })
  return { run, heard, gh: (await Bun.file(join(dir, 'gh.log')).text()).trim().split('\n') }
}

const FIXES = { FAKE_FIX: '.gitignore', FAKE_COMMIT: '1' }

test('a pull request whose head was never read ends unreviewed, not as no pull request', async () => {
  const { run } = await fixing(['kit/ignores'], { FAKE_GH_VIEWS: '0' })
  expect(run).toMatchObject({ state: 'done', outcome: 'unreviewed', pr: { url: PR } })
  expect(run.preview).toBeUndefined()
  expect(run.verified).toBeUndefined()
  expect(run.reviews).toBeUndefined()
}, 20_000)

test('a head that can no longer be read keeps the earlier preview: the fix after a reject is still reviewed', async () => {
  // the first view finds the item failing, the second passing; the one after the reject fails
  const { run, gh } = await fixing(['kit/ignores'], { ...FIXES, FAKE_GH_VIEWS: '2', FAKE_REVIEWS: 'reject,accept' })
  expect(gh.filter(call => call.startsWith('pr view'))).toHaveLength(3)
  expect(run).toMatchObject({ state: 'done', outcome: 'accepted', verified: true, rounds: 1 })
  expect(run.reviews?.map(review => review.verdict)).toEqual(['reject', 'accept'])
  // labelled once, before its first check
  expect(gh.filter(call => call.includes('--add-label std:kit/ignores'))).toHaveLength(1)
}, 20_000)

test('a preview that can show none of the items ends the run unreviewed', async () => {
  const { run, heard } = await fixing(['kit/live'], {})
  expect(run).toMatchObject({ state: 'done', outcome: 'unreviewed', preview: { results: [], skipped: ['kit/live'] } })
  expect(run.verified).toBeUndefined()
  expect(run.reviews).toBeUndefined()
  expect(heard).toEqual([])
}, 20_000)

test('an item that reads the code sends the worker back while the deployment is missing; once it passes, no review yet', async () => {
  const { run, heard } = await fixing(['kit/ignores', 'kit/answers'], FIXES)
  expect(heard).toHaveLength(1)
  expect(heard[0]).toContain('- `kit/ignores`')
  expect(run).toMatchObject({ state: 'done', outcome: 'unreviewed', verified: true, rounds: 1 })
  expect(run.preview?.note).toStartWith('no preview deployment')
  expect(run.preview?.results.map(result => [result.item, result.state])).toEqual([['kit/ignores', 'pass']])
  expect(run.reviews).toBeUndefined()
}, 20_000)

test('a rejected pull request is left a draft when the run is stopped', async () => {
  const { run, gh } = await fixing(['kit/ignores'], { ...FIXES, FAKE_REVIEWS: 'reject' }, (event, stop) => {
    if (event.type === 'review') stop.abort('SIGTERM')
  })
  expect(run).toMatchObject({ state: 'stopped', error: 'stopped by SIGTERM', outcome: 'rejected', pr: { url: PR, draft: true } })
  expect(gh).toContain(`pr ready ${PR} --undo`)
  expect(gh.join('\n')).not.toContain('std:proposal')
}, 20_000)

test('a proposal filed beside a pull request makes it a labelled draft, unchecked, and keeps its worktree', async () => {
  const { run, gh } = await fixing(['kit/ignores'], { FAKE_PROPOSE: '1' })
  expect(run).toMatchObject({ state: 'done', outcome: 'proposal', proposal: { reason: 'layer' }, pr: { url: PR, draft: true } })
  expect(run.preview).toBeUndefined()
  expect(gh).toContain(`pr edit ${PR} --add-label std:proposal`)
  expect(gh.join('\n')).not.toContain('std:kit/ignores')
  expect(existsSync(run.worktree)).toBe(true)
}, 20_000)
