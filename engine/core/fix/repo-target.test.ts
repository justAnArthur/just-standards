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
  "pr ready") sleep "\${FAKE_GH_SLOW:-0}" ;;
  "pr edit"|"label create") ;;
  "api repos/acme/app/deployments?per_page=30") echo '[{"environment":"Preview"}]' ;;
  "api repos/acme/app/deployments?sha="*) echo '[]' ;;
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
    `id: acme\nname: Acme\nassets:\n  - { id: site, kind: website, url: "http://localhost:${server.port}", repo: acme/widgets, path: ${checkout} }\n  - { id: app, kind: website, url: "http://localhost:${server.port}", repo: acme/app, path: ${join(dir, 'app')} }\npacks: [kit]\n`,
  )
  await write('workers.yml', '- { id: w, runtime: claude-code, model: haiku }\n- { id: thrifty, runtime: claude-code, model: haiku, max_cost_usd: 0.3 }\n')

  const git = (cwd: string, ...args: string[]) => {
    const done = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd })
    if (!done.success) throw new Error(`git ${args.join(' ')}: ${done.stderr.toString()}`)
  }
  git(dir, 'init', '-q', '-b', 'main', 'origin')
  git(join(dir, 'origin'), 'commit', '-q', '--allow-empty', '-m', 'first')
  git(dir, 'clone', '-q', join(dir, 'origin'), checkout)
  // a repo with a package manager, whose newest commit takes long to install
  git(dir, 'init', '-q', '-b', 'main', 'app-origin')
  const app = join(dir, 'app-origin')
  const manifest = (postinstall: string) => JSON.stringify({ name: 'app', dependencies: { dep: 'file:./dep' }, scripts: { postinstall } })
  await Bun.write(join(app, 'dep/package.json'), '{"name":"dep","version":"1.0.0"}')
  await Bun.write(join(app, 'package.json'), manifest('true'))
  Bun.spawnSync(['bun', 'install', '--lockfile-only'], { cwd: app })
  git(app, 'add', '-A')
  git(app, 'commit', '-q', '-m', 'first')
  git(dir, 'clone', '-q', app, join(dir, 'app'))
  await Bun.write(join(app, 'package.json'), manifest('touch started; sleep 15; touch installed'))
  git(app, 'commit', '-q', '-a', '-m', 'slow')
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
async function fixing(
  items: string[],
  fake: Record<string, string>,
  onEvent: (event: RunEvent, stop: AbortController) => void = () => {},
  { asset = 'site', worker = 'w', base }: { asset?: string; worker?: string; base?: string } = {},
) {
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
  let argv: string[] = []
  const emit = (event: RunEvent) => {
    if (event.type === 'claude') {
      const line = JSON.parse(event.line)
      if (line.heard) heard.push(line.heard)
      argv = line.argv ?? argv
    }
    onEvent(event, stop)
  }
  const run = await fix(ws, ws.businesses[0]!, asset, items, { worker, signal: stop.signal, base, emit })
  return { run, heard, argv, gh: (await Bun.file(join(dir, 'gh.log')).text()).trim().split('\n') }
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

/** Stops the run as soon as gh was asked `call`: while that call still runs, with FAKE_GH_SLOW. */
function stopDuring(call: string) {
  let watching = false
  return (_: RunEvent, stop: AbortController) => {
    if (watching) return
    watching = true
    void (async () => {
      while (!(await Bun.file(join(dir, 'gh.log')).text()).includes(call)) await Bun.sleep(20)
      stop.abort('SIGTERM')
    })()
  }
}

test('a stop while the closing gh calls run comes too late: the run keeps the result it had', async () => {
  const failing = await fixing(['kit/ignores'], { FAKE_GH_SLOW: '1' }, stopDuring('pr ready'))
  expect(failing.run).toMatchObject({ state: 'done', verified: false, unverified: ['kit/ignores'], pr: { draft: true } })
  const twice = await fixing(['kit/ignores'], { ...FIXES, FAKE_GH_SLOW: '1', FAKE_REVIEWS: 'reject,reject' }, stopDuring('pr ready'))
  expect(twice.run).toMatchObject({ state: 'done', outcome: 'proposal', proposal: { reason: 'rejected' } })
  expect(twice.gh).toContain(`pr edit ${PR} --add-label std:proposal`)
  const proposal = await Bun.file(join(dir, 'ws/.state/runs', twice.run.id, 'proposal.md')).text()
  expect(proposal).toContain(`rejected the change twice. The pull request ${PR} stays as a draft for reference.`)
}, 40_000)

test('a stop while a rejected change is made a draft still counts, and the draft is made once', async () => {
  const slow = { ...FIXES, FAKE_GH_SLOW: '1', FAKE_REVIEWS: 'reject' }
  const { run, gh } = await fixing(['kit/ignores'], slow, stopDuring('pr ready'), { worker: 'thrifty' })
  expect(run).toMatchObject({ state: 'stopped', outcome: 'rejected' })
  expect(gh.filter(call => call.startsWith('pr ready'))).toHaveLength(1)
}, 20_000)

/** The first commit of the app repo: origin has moved on since. */
const firstCommit = () =>
  Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: join(dir, 'app') })
    .stdout.toString()
    .trim()

test('a run starts from the commit it is given, and its worker may use the package manager of the repo', async () => {
  const { run, argv } = await fixing(['kit/live'], {}, undefined, { asset: 'app', base: firstCommit() })
  expect(run).toMatchObject({ state: 'done', base_sha: firstCommit(), setup: { ok: true } })
  expect(argv).toContain('Bash(bun *)')
}, 20_000)

test('a stop ends the install', async () => {
  const onStart = (_: RunEvent, stop: AbortController) => void setTimeout(() => stop.abort('SIGTERM'), 1500)
  const { run, argv } = await fixing(['kit/live'], {}, onStart, { asset: 'app' })
  expect(run).toMatchObject({ state: 'stopped', error: 'stopped by SIGTERM' })
  expect(existsSync(join(run.worktree, 'started'))).toBe(true)
  expect(existsSync(join(run.worktree, 'installed'))).toBe(false)
  // no worker was started
  expect(argv).toEqual([])
}, 12_000)

test('a stop ends the wait for a preview that never comes', async () => {
  const fake = { STANDARDS_PREVIEW_POLL_MS: '50' }
  const { run } = await fixing(['kit/answers'], fake, stopDuring('deployments?sha='), { asset: 'app', base: firstCommit() })
  expect(run).toMatchObject({ state: 'stopped', error: 'stopped by SIGTERM' })
}, 20_000)
