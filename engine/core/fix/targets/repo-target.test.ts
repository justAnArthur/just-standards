// What a fix run does with a repo's pull request where its preview says little: read against the loop from outside, so it
// holds wherever the code that delivers a pull request lives.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { chmodSync, existsSync, readFileSync, realpathSync } from 'node:fs'
import { chmod, link, mkdir, mkdtemp, readdir, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadWorkspace, type RunRecord } from '../../workspace/index.ts'
import { fix, reviewRun, type RunEvent } from '../fix.ts'
import { previewOf, readRecord, syncRuns, writeRecord } from '../runs.ts'

const PR = 'https://github.com/acme/widgets/pull/7'
const server = Bun.serve({ port: 0, fetch: () => new Response('<html lang="en"></html>') })
const before = { ...process.env }
let dir = ''
let checkout = ''
/** A held secret so long that every cut falls into it. */
const HELD = 'k3yW'.repeat(100)

// `pr view` answers with FAKE_GH_SHA for its first FAKE_GH_VIEWS calls (every one when unset), and fails after
const GH = (log: string) => `#!/bin/sh
echo "$*" >> "${log}"
case "$1 $2" in
  "pr list") [ -n "$FAKE_GH_NO_PR" ] && { echo '[]'; exit 0; }; echo '[{"url":"${PR}","number":7}]' ;;
  "pr view")
    [ -n "$FAKE_GH_STATE" ] && { echo "{\\"state\\":\\"$FAKE_GH_STATE\\"}"; exit 0; }
    [ "$(grep -c '^pr view' "${log}")" -gt "\${FAKE_GH_VIEWS:-99}" ] && exit 1
    echo "{\\"headRefOid\\":\\"$FAKE_GH_SHA\\"}" ;;
  "pr ready") sleep "\${FAKE_GH_SLOW:-0}" ;;
  "pr edit"|"label create") ;;
  "api repos/acme/app/deployments?per_page=30") echo '[{"environment":"Preview"}]' ;;
  "api repos/acme/app/deployments?sha="*)
    # the deployment is there from the FAKE_GH_DEPLOYED-th time it is asked for, never when unset
    if [ "$(grep -c 'deployments?sha=' "${log}")" -ge "\${FAKE_GH_DEPLOYED:-999999}" ]; then echo '[{"id":1}]'; else echo '[]'; fi ;;
  "api repos/acme/app/deployments/1/statuses") echo "[{\\"state\\":\\"success\\",\\"environment_url\\":\\"$FAKE_GH_URL\\"}]" ;;
  *) exit 1 ;;
esac
`

const item = (id: string, check: string, extra = '') =>
  `id: ${id}\nversion: 1\ntitle: The ${id}\nwhy: because\napplies_to: [website]\ncategory: seo\n${extra}check: ${check}\n`
const IGNORES = '{ kind: repo, expect: [{ file: .gitignore }] }'
const ANSWERS = '{ kind: http, requests: [{ path: /, expect: [{ status: 200 }] }] }'

beforeAll(async () => {
  dir = realpathSync(await mkdtemp(join(tmpdir(), 'standards-target-')))
  checkout = join(dir, 'widgets')
  const write = (path: string, text: string) => Bun.write(join(dir, 'ws', path), text)
  await Bun.write(join(dir, 'gh'), GH(join(dir, 'gh.log')))
  await chmod(join(dir, 'gh'), 0o755)
  await write(
    'packs/kit/pack.yml',
    'id: kit\nversion: 1\ntitle: Kit\nitems: [ignores, answers, live, judged, unsaid, second, sonnet, sonnet2, sonnet3, opus, later, over, must, framed]\n',
  )
  for (const [id, cost, model, extra] of [
    ['judged', '0.5', 'haiku', ''],
    ['unsaid', '-', 'haiku', ''],
    ['second', '0.01', 'haiku', ''],
    ['sonnet', '0.01', 'sonnet', ''],
    ['sonnet2', '0.01', 'sonnet', ''],
    ['sonnet3', '0.01', 'sonnet', ''],
    ['opus', '0.01', 'opus', ''],
    ['later', '0.01', 'opus', 'preview: false\n'],
    ['over', 'over', 'haiku', ''],
  ] as const) {
    const check = `{ kind: ai, model: ${model}, prompt: 'cost=${cost} log=${join(dir, 'judge.log')}', pages: [] }`
    await write(`packs/kit/items/${id}/item.yml`, item(id, check, `cost: model\nscope: repo\n${extra}`))
  }
  await write('packs/kit/items/ignores/item.yml', item('ignores', IGNORES))
  await write('packs/kit/items/must/item.yml', item('must', IGNORES, 'severity: must\n'))
  await write(
    'packs/kit/items/framed/item.yml',
    item('framed', '{ kind: repo, expect: [{ file: package.json }] }', 'applies_when: { dependency: dep }\nscope: repo\n'),
  )
  await write('packs/kit/items/answers/item.yml', item('answers', ANSWERS))
  await write('packs/kit/items/live/item.yml', item('live', ANSWERS, 'preview: false\n'))
  await write(
    'businesses/acme.yml',
    `id: acme\nname: Acme\nassets:\n  - { id: site, kind: website, url: "http://localhost:${server.port}", repo: acme/widgets, path: ${checkout} }\n  - { id: app, kind: website, url: "http://localhost:${server.port}", repo: acme/app, path: ${join(dir, 'app')} }\n${[
      'www apps/www',
      'api apps/api',
      'new apps/new',
      'file apps/file',
    ]
      .map(
        entry =>
          `  - { id: ${entry.split(' ')[0]}, kind: website, url: "http://localhost:${server.port}", repo: acme/mono, path: ${join(dir, 'mono', entry.split(' ')[1]!)} }\n`,
      )
      .join('')}  - { id: linked, kind: website, url: "http://localhost:${server.port}", repo: acme/mono, path: ${join(dir, 'link')} }\npacks: [kit]\n`,
  )
  await write(
    'workers.yml',
    '- { id: w, runtime: claude-code, model: haiku }\n- { id: careful, runtime: claude-code, model: haiku, review: { share: 0.7 } }\n- { id: thrifty, runtime: claude-code, model: haiku, max_cost_usd: 0.3 }\n- { id: capped, runtime: claude-code, model: haiku, max_cost_usd: 0.2 }\n' +
      [0.19, 0.39, 0.4, 0.99, 1, 1.99, 2]
        .map(usd => `- { id: at-${String(usd).replace('.', '-')}, runtime: claude-code, model: haiku, max_cost_usd: ${usd} }\n`)
        .join(''),
  )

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
  await Bun.write(join(app, 'package.json'), manifest(`echo ${HELD}; echo ${'.'.repeat(200)}; exit 1`))
  git(app, 'commit', '-q', '-a', '-m', 'noisy')
  await Bun.write(join(app, 'package.json'), manifest('touch started; sleep 15; touch installed'))
  git(app, 'commit', '-q', '-a', '-m', 'slow')

  // a monorepo: a lockfile and a .gitignore at its root, apps/www in its workspace, apps/api with a lockfile of its own
  git(dir, 'init', '-q', '-b', 'main', 'mono-origin')
  const mono = join(dir, 'mono-origin')
  const pkg = (path: string, more: object) =>
    Bun.write(join(mono, path, 'package.json'), JSON.stringify({ name: path.split('/').at(-1) || 'mono', version: '1.0.0', ...more }))
  const installs = { dependencies: { dep: 'file:./dep' }, scripts: { postinstall: 'touch installed-here' } }
  await Bun.write(join(mono, '.gitignore'), 'node_modules/\ninstalled-here\n')
  await pkg('', { ...installs, workspaces: ['apps/www'] })
  await pkg('dep', {})
  await pkg('apps/www', {})
  await pkg('apps/api', installs)
  await pkg('apps/api/dep', {})
  for (const at of [mono, join(mono, 'apps/api')]) {
    const locked = Bun.spawnSync(['bun', 'install', '--lockfile-only'], { cwd: at })
    if (!locked.success) throw new Error(locked.stderr.toString())
  }
  // apps/api is no member of the root's workspace: bun wrote its own lockfile
  if (!existsSync(join(mono, 'apps/api/bun.lock'))) throw new Error('no lockfile of its own in apps/api')
  await Bun.write(join(mono, 'apps/file'), 'a file where the checkout has a folder\n')
  git(mono, 'add', '-A')
  git(mono, 'commit', '-q', '-m', 'first')
  git(dir, 'clone', '-q', mono, join(dir, 'mono'))
  // only in this checkout, not where a run starts from
  await mkdir(join(dir, 'mono/apps/new'))
  await rm(join(dir, 'mono/apps/file'))
  await mkdir(join(dir, 'mono/apps/file'))
  await symlink(join(dir, 'mono/apps/www'), join(dir, 'link'))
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
  { asset = 'site', worker = 'w', base, beforeUsd }: { asset?: string; worker?: string; base?: string; beforeUsd?: number } = {},
) {
  await Bun.write(join(dir, 'gh.log'), '')
  await rm(join(dir, 'reviews'), { force: true })
  await rm(join(dir, 'judge.log'), { force: true })
  Object.assign(process.env, {
    STANDARDS_GH_BIN: join(dir, 'gh'),
    STANDARDS_CLAUDE_BIN: join(import.meta.dir, '../fixtures/fake-claude.ts'),
    FAKE_REVIEW_COUNT: join(dir, 'reviews'),
    FAKE_GH_SHA: 'abc1234',
    ...fake,
  })
  const ws = await loadWorkspace(join(dir, 'ws'))
  const stop = new AbortController()
  const heard: string[] = []
  let argv: string[] = []
  const reviewers: string[][] = []
  const events: { event: string; stage?: string; has_stage: boolean }[] = []
  const emit = (event: RunEvent) => {
    // the record is one object, changed as the run goes: kept as it was when told
    if (event.type === 'run') events.push({ event: event.event, stage: event.run.stage, has_stage: 'stage' in JSON.parse(JSON.stringify(event.run)) })
    if (event.type === 'reviewer') {
      const line = JSON.parse(event.line)
      if (line.argv) reviewers.push(line.argv)
    }
    if (event.type === 'claude') {
      const line = JSON.parse(event.line)
      if (line.heard) heard.push(line.heard)
      argv = line.argv ?? argv
    }
    onEvent(event, stop)
  }
  const run = await fix(ws, ws.businesses[0]!, asset, items, { worker, signal: stop.signal, base, beforeUsd, emit })
  return { run, heard, argv, reviewers, events, gh: (await Bun.file(join(dir, 'gh.log')).text()).trim().split('\n') }
}

/** How often a judge was asked in the last run. */
const judgeCalls = async () =>
  (
    await Bun.file(join(dir, 'judge.log'))
      .text()
      .catch(() => '')
  )
    .split('\n')
    .filter(Boolean).length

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

/** A run whose host fails once its worker is waiting: what the caller gets, the record, and whether the worker is gone. */
async function brokenOff(stopFirst: boolean) {
  let record: RunRecord | undefined
  let pid = 0
  const run = fixing(['kit/ignores'], { FAKE_CLAUDE: 'deaf' }, (event, stop) => {
    if (event.type === 'run') record = event.run
    if (event.type !== 'claude') return
    pid = JSON.parse(event.line).self ?? 0
    if (!pid) return
    if (stopFirst) stop.abort('SIGTERM')
    throw new Error('the host went away')
  })
  const thrown = await run.then(
    () => undefined,
    error => error as Error,
  )
  const alive = () => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  for (let i = 0; i < 100 && alive(); i++) await Bun.sleep(20)
  return { thrown, gone: !alive(), saved: await readRecord(await loadWorkspace(join(dir, 'ws')), record!.id) }
}

test('a run that breaks off ends as failed, with its worker killed and its worktree kept; the caller gets the error', async () => {
  const { thrown, gone, saved } = await brokenOff(false)
  expect(thrown?.message).toBe('the host went away')
  expect(saved).toMatchObject({ state: 'failed', error: 'the host went away' })
  expect(gone).toBe(true)
  expect(existsSync(saved.worktree)).toBe(true)
}, 20_000)

test('the reason a run broke off is in its record and its last event, without secrets', async () => {
  const finished: RunRecord[] = []
  const broken = (sha: string) =>
    fixing(['kit/ignores'], { FAKE_GH_SHA: sha, GH_TOKEN: 'plain-token-value' }, event => {
      if (event.type === 'run' && event.event === 'finished') finished.push(structuredClone(event.run))
    })
  // gh answers with something that isn't JSON
  await expect(broken('x"y')).rejects.toThrow('JSON')
  const ws = await loadWorkspace(join(dir, 'ws'))
  const { id, state, error } = finished[0]!
  expect([state, error]).toEqual(['failed', expect.stringContaining('JSON')])
  expect((await readRecord(ws, id)).error).toBe(error)

  const secret = `ghp_${'a1B2c3D4e5'.repeat(4)}`
  const leaking = fixing(['kit/ignores'], { GH_TOKEN: 'plain-token-value' }, event => {
    if (event.type === 'run' && event.event === 'finished') finished.push(structuredClone(event.run))
    if (event.type === 'claude') throw new Error(`refused plain-token-value\nauth ${secret}\nfor good`)
  })
  await expect(leaking).rejects.toThrow('refused')
  expect(finished[1]?.error).toBe('refused ***\n(a line with a secret was left out)\nfor good')
}, 20_000)

test('what is cut from a long text is cut after the secrets are out: no half of one is left', async () => {
  const held = { GH_TOKEN: HELD }
  const refused = await fixing(['kit/ignores'], { ...held, FAKE_CLAUDE: 'refused', FAKE_SAID: `${'.'.repeat(250)} ${HELD} and more` })
  expect(refused.run).toMatchObject({ state: 'failed', error: `${'.'.repeat(250)} *** and more` })
  const silent = await fixing(['kit/ignores'], { ...held, FAKE_CLAUDE: 'silent', FAKE_SAID: `it was ${HELD} ${'.'.repeat(250)}` })
  expect(silent.run).toMatchObject({ state: 'failed', error: `claude exited 1 without a result it was *** ${'.'.repeat(250)}` })
  const noisy = Bun.spawnSync(['git', 'rev-parse', 'HEAD~1'], { cwd: join(dir, 'app-origin') })
    .stdout.toString()
    .trim()
  const { run } = await fixing(['kit/live'], held, undefined, { asset: 'app', base: noisy })
  expect(run.setup?.ok).toBe(false)
  expect(run.setup?.error).toContain('....')
  expect(run.setup?.error).not.toContain('k3yW')
}, 30_000)

test('what git says to a review, and what stopped a preview, are without secrets too', async () => {
  const { run } = await fixing(['kit/live'], { GH_TOKEN: 'plain-token-value' })
  const ws = await loadWorkspace(join(dir, 'ws'))
  await writeRecord(ws, { ...run, base_sha: 'plain-token-value' })
  const { reviews } = await reviewRun(ws, run.id)
  expect(reviews?.at(-1)?.verdict).toBe('error')
  expect(reviews?.at(-1)?.error).toMatch(/^git diff: .*\*\*\*/)
  expect(reviews?.at(-1)?.error).not.toContain('plain-token')
  const aliases = new Map<string, string>()
  aliases.get = () => {
    throw new Error('refused plain-token-value')
  }
  expect((await previewOf({ ...ws, aliases }, run, 'abc1234')).note).toBe('refused ***')
}, 20_000)

test("a run's folder is its user's alone; the workspace's own folders stay as they were", async () => {
  await rm(join(dir, 'ws/.state'), { recursive: true, force: true })
  const { run } = await fixing(['kit/live'], {})
  const modeOf = async (path: string) => (await stat(join(dir, 'ws/.state', path))).mode & 0o777
  const usual = 0o777 & ~process.umask()
  expect([await modeOf(''), await modeOf('runs'), await modeOf(`runs/${run.id}`)]).toEqual([usual, usual, 0o700])
}, 20_000)

test('whatever is thrown, the run ends: the caller gets it, and the record its words', async () => {
  for (const [thrown, words] of [
    ['just a text', 'just a text'],
    [undefined, 'undefined'],
    [{ code: 7 }, '[object Object]'],
    [new TypeError(), 'TypeError'],
  ] as const) {
    let last: RunRecord | undefined
    const run = fixing(['kit/live'], {}, event => {
      if (event.type === 'run') last = event.run
      if (event.type === 'claude') throw thrown
    })
    const caught = await run.then(
      () => 'nothing',
      (error: unknown) => error,
    )
    expect(caught).toBe(thrown)
    expect(await readRecord(await loadWorkspace(join(dir, 'ws')), last!.id)).toMatchObject({ state: 'failed', error: words })
  }
}, 30_000)

test('without knowing the secrets to keep out, a run ends without its reason, not without an end', async () => {
  const file = join(dir, 'ws/secrets.yml')
  await Bun.write(file, 'a: [unclosed')
  try {
    let last: RunRecord | undefined
    const run = fixing(['kit/live'], {}, event => {
      if (event.type === 'run') last = event.run
      if (event.type === 'claude') throw new Error('something with a secret')
    })
    await expect(run).rejects.toThrow('something')
    expect(last).toMatchObject({ state: 'failed', error: expect.stringContaining("the reason isn't shown") })
    // the engine's own words hold none
    const stopped = await fixing(['kit/live'], {}, (_, stop) => stop.abort('SIGTERM'))
    expect(stopped.run).toMatchObject({ state: 'stopped', error: 'stopped by SIGTERM' })
  } finally {
    await rm(file)
  }
}, 20_000)

test('a run whose last write failed is written by the next try, not left running', async () => {
  let id = ''
  const run = fixing(['kit/ignores'], { FAKE_PROPOSE: '1' }, event => {
    if (event.type !== 'run' || event.event !== 'started') return
    id = event.run.id
    // the live record: writing it as done fails, once
    let failed = false
    Object.defineProperty(event.run, 'toJSON', {
      value(this: RunRecord) {
        if (this.state !== 'done' || failed) return { ...this }
        failed = true
        throw new Error('no space left')
      },
    })
  })
  await expect(run).rejects.toThrow('no space left')
  expect(await readRecord(await loadWorkspace(join(dir, 'ws')), id)).toMatchObject({ state: 'failed', error: 'no space left' })
}, 20_000)

test('a run a person stopped ends as stopped, even where it then breaks off', async () => {
  const { gone, saved } = await brokenOff(true)
  expect(saved).toMatchObject({ state: 'stopped', error: 'stopped by SIGTERM' })
  expect(gone).toBe(true)
}, 20_000)

test('a record takes the place of the one before whole: the old file is never written into', async () => {
  const ws = { ...(await loadWorkspace(join(dir, 'ws'))), dir: join(dir, 'records') }
  const record = { id: 'one', state: 'running' } as RunRecord
  const folder = join(ws.dir, '.state/runs/one')
  await Bun.write(join(folder, '.keep'), '')
  await writeRecord(ws, record)
  await link(join(folder, 'run.json'), join(folder, 'before.json'))
  await writeRecord(ws, { ...record, state: 'done' })
  expect((await readRecord(ws, 'one')).state).toBe('done')
  expect((await Bun.file(join(folder, 'before.json')).json()).state).toBe('running')
  expect((await readdir(folder)).sort()).toEqual(['.keep', 'before.json', 'run.json'])
  // two at once: neither takes the other's file
  await Promise.all(Array.from({ length: 20 }, () => writeRecord(ws, record)))
  expect((await readdir(folder)).sort()).toEqual(['.keep', 'before.json', 'run.json'])
})

const limitOf = (argv: string[]) => Number(argv[argv.indexOf('--max-budget-usd') + 1])
const totalOf = (run: RunRecord) => (run.cost_usd ?? 0) + (run.review_cost_usd ?? 0)
/** One round that passes its check at once, with a cap of 0.2. */
const PASSES = { ...FIXES, FAKE_FIX_FIRST: '1', FAKE_COSTS: '0.093', FAKE_REVIEW_COSTS: '0.062' }
const capped = (fake: Record<string, string>) => fixing(['kit/ignores'], fake, undefined, { worker: 'capped' })

test('the worker is given 60% of the cap, the reviews 40%, and spent has what each round cost', async () => {
  const { run, argv, reviewers, heard } = await fixing(['kit/ignores'], { ...FIXES, FAKE_COSTS: '1,3', FAKE_REVIEW_COSTS: '0.5' })
  expect(limitOf(argv)).toBe(6)
  expect(reviewers.map(limitOf)).toEqual([4])
  expect(heard).toHaveLength(1)
  expect(run).toMatchObject({ state: 'done', outcome: 'accepted', rounds: 1, cost_usd: 3, review_cost_usd: 0.5 })
  expect(run.spent).toEqual([{ worker_usd: 1 }, { worker_usd: 2, review_usd: 0.5 }])
  expect(run.max_cost_reached).toBeUndefined()
  expect('app_dir' in run).toBe(false)
}, 20_000)

test('no round follows a failing check when half of the first does not fit: the pull request is kept and the run fails', async () => {
  const { run, heard, reviewers, gh } = await capped({ FAKE_COSTS: '0.09' })
  expect(heard).toEqual([])
  expect(reviewers).toEqual([])
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true, pr: { url: PR, draft: true }, verified: false, unverified: ['kit/ignores'] })
  expect(run.error).toBe("another round doesn't fit in what is left of the run's cost cap of $0.2")
  expect(run.rounds).toBeUndefined()
  expect(gh).toContain(`pr ready ${PR} --undo`)
  expect(existsSync(run.worktree)).toBe(true)
}, 20_000)

test('no round follows a reject when one like it does not fit: rejected, at its maximum, its pull request a draft', async () => {
  const { run, heard, argv, reviewers } = await capped({ ...PASSES, FAKE_REVIEWS: 'reject' })
  expect(limitOf(argv)).toBeCloseTo(0.12, 10)
  expect(reviewers.map(limitOf)).toEqual([expect.closeTo(0.08, 10)])
  expect(heard).toEqual([])
  expect(run).toMatchObject({ state: 'failed', outcome: 'rejected', max_cost_reached: true, pr: { url: PR, draft: true } })
  expect(run.error).toBe("another round doesn't fit in what is left of the run's cost cap of $0.2")
  expect(run.spent).toEqual([{ worker_usd: 0.093, review_usd: 0.062 }])
  expect(totalOf(run)).toBeLessThanOrEqual(0.2)
}, 20_000)

test('the worker ended by its own limit ends the run at its maximum, unreviewed by anyone', async () => {
  const { run, reviewers } = await capped({ ...PASSES, FAKE_COSTS: '0.12', FAKE_OVER_BUDGET: '1' })
  expect(reviewers).toEqual([])
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true, cost_usd: 0.12, error: "over the run's cost cap of $0.2" })
  expect(run.spent).toEqual([{ worker_usd: 0.12 }])
  expect(run.uncounted_usd).toBeUndefined()
}, 20_000)

test('a worker ended by its limit keeps the pull request it opened, a draft, though its result names none', async () => {
  const { run, gh } = await capped({ FAKE_COSTS: '0.12', FAKE_OVER_BUDGET: '1' })
  expect(gh.some(call => call.startsWith('pr list'))).toBe(true)
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true, pr: { url: PR, draft: true } })
  expect(gh).toContain(`pr ready ${PR} --undo`)
  expect(run.verified).toBeUndefined()
}, 20_000)

test('a worker ended by its limit in a second round leaves the run unverified', async () => {
  const { run } = await capped({ FAKE_COSTS: '0.01,0.12', FAKE_OVER_BUDGET: '2' })
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true, rounds: 1, verified: false, unverified: ['kit/ignores'] })
  expect(run.pr).toMatchObject({ url: PR, draft: true })
}, 20_000)

test('a worker that did not say its cost is not sent back: its own reason, and no maximum reached', async () => {
  const { run, heard } = await capped({ FAKE_COSTS: '-' })
  expect(heard).toEqual([])
  expect(run).toMatchObject({ state: 'failed', error: "the worker didn't say what it cost, so it wasn't sent back" })
  expect(run.max_cost_reached).toBeUndefined()
  expect(run.uncounted_usd).toBeCloseTo(0.12, 10)
}, 20_000)

test('a review that never said its cost counts with its limit: no second round, and the total stays within the cap', async () => {
  const { run, heard, reviewers } = await capped({ ...PASSES, FAKE_REVIEW_COSTS: '-', FAKE_REVIEWS: 'reject' })
  expect(reviewers).toHaveLength(1)
  expect(heard).toEqual([])
  expect(run).toMatchObject({ state: 'failed', outcome: 'rejected', max_cost_reached: true })
  expect(run.reviews?.[0]!.cost_usd).toBeUndefined()
  expect(run.reviews?.[0]!.uncounted_usd).toBe(limitOf(reviewers[0]!))
  expect(run.uncounted_usd).toBe(limitOf(reviewers[0]!))
  expect(totalOf(run) + run.uncounted_usd!).toBeLessThanOrEqual(0.2)
}, 20_000)

test('a review that died without a verdict counts with its limit too; one that never started counts nothing', async () => {
  const died = await capped({ ...PASSES, FAKE_REVIEW_DIES: '1' })
  expect(died.run.reviews?.[0]).toMatchObject({ verdict: 'error' })
  expect(died.run.uncounted_usd).toBe(limitOf(died.reviewers[0]!))
  expect(died.run.max_cost_reached).toBeUndefined()
  // the preview's head isn't the worktree's: nothing is pushed
  const unpushed = await capped({ ...PASSES, FAKE_GH_SHA: 'a'.repeat(40) })
  expect(unpushed.run.reviews?.[0]).toMatchObject({ verdict: 'error', error: expect.stringContaining('push first') })
  expect(unpushed.reviewers).toEqual([])
  expect(unpushed.run.uncounted_usd).toBeUndefined()
}, 40_000)

test('a worker that dies in a round may have used what was left of its limit', async () => {
  const { run } = await fixing(['kit/ignores'], { FAKE_COSTS: '1', FAKE_CRASH_TURN: '2' })
  expect(run).toMatchObject({ state: 'failed', cost_usd: 1, uncounted_usd: 5, error: expect.stringContaining('claude exited 1') })
}, 20_000)

test('a worker stopped in a round may have used what was left of its limit', async () => {
  const onHang = (event: RunEvent, stop: AbortController) => {
    if (event.type === 'claude' && JSON.parse(event.line).subtype === 'fake_hang') stop.abort('SIGTERM')
  }
  const second = await fixing(['kit/ignores'], { FAKE_COSTS: '1', FAKE_HANG_TURN: '2' }, onHang)
  expect(second.run).toMatchObject({ state: 'stopped', cost_usd: 1, uncounted_usd: 5 })
  const first = await fixing(['kit/ignores'], { FAKE_HANG_TURN: '1' }, onHang)
  expect(first.run).toMatchObject({ state: 'stopped', uncounted_usd: 6 })
}, 40_000)

test('a Claude Code that never begins a session has cost nothing', async () => {
  const { run } = await fixing(['kit/ignores'], { STANDARDS_CLAUDE_BIN: '/usr/bin/false' })
  expect(run).toMatchObject({ state: 'failed' })
  expect(run.uncounted_usd).toBeUndefined()
}, 20_000)

test('an AI-judged check’s cost is counted once, also when the same earlier preview comes back', async () => {
  // the head is read for the first round only: the second keeps that preview
  const { run, heard } = await fixing(['kit/judged'], { FAKE_GH_VIEWS: '1', FAKE_COSTS: '1,2,3' })
  expect(heard.length).toBeGreaterThan(0)
  expect(run.preview?.results).toMatchObject([{ item: 'kit/judged', state: 'fail', cost_usd: 0.02 }])
  // the judge stops at what its call holds
  expect(run.check_cost_usd).toBe(0.02)
}, 20_000)

test('every new look at the change adds what its judges cost, out of the reviews’ part', async () => {
  const { run } = await fixing(['kit/judged'], { FAKE_COSTS: '1,2,3' })
  expect(run.rounds).toBe(2)
  expect(run.check_cost_usd).toBeCloseTo(0.06, 10)
}, 20_000)

test('a judge that never said its cost counts with all it was given', async () => {
  const { run } = await fixing(['kit/unsaid'], { FAKE_COSTS: '1,2,3' })
  expect(run.preview?.results).toMatchObject([{ item: 'kit/unsaid', state: 'fail' }])
  expect(run.check_cost_usd).toBeGreaterThan(0)
}, 20_000)

test('a judge is held to what is left of the run’s cap', async () => {
  // a judge costs 0.5 and the cap is 0.2: what is counted may not pass it
  const { run } = await fixing(['kit/judged'], { FAKE_COSTS: '0.01' }, undefined, { worker: 'capped' })
  expect((run.cost_usd ?? 0) + (run.check_cost_usd ?? 0)).toBeLessThanOrEqual(0.2)
  // one that could not be asked is no fail of the worker's: nobody is sent back for it, and the run says why it ended
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true, pr: { draft: true } })
}, 20_000)

test('a review started by a person may cost the reviews’ part of the cap, and what it never says is added', async () => {
  const { run } = await fixing(['kit/ignores'], { ...FIXES, FAKE_FIX_FIRST: '1', FAKE_REVIEW_COSTS: '0.1' })
  Object.assign(process.env, { FAKE_REVIEW_COSTS: '-,-' })
  const reviewers: string[][] = []
  const again = await reviewRun(await loadWorkspace(join(dir, 'ws')), run.id, {
    emit: event => {
      if (event.type !== 'reviewer') return
      const line = JSON.parse(event.line)
      if (line.argv) reviewers.push(line.argv)
    },
  })
  expect(reviewers.map(limitOf)).toEqual([4])
  expect(again).toMatchObject({ review_cost_usd: 0.1, uncounted_usd: 4 })
}, 20_000)

test('a review ended by its limit leaves the change unreviewed, at its maximum', async () => {
  const { run, heard } = await capped({ ...PASSES, FAKE_REVIEW_OVER_BUDGET: '1' })
  expect(heard).toEqual([])
  expect(run).toMatchObject({ outcome: 'unreviewed', max_cost_reached: true, verified: true, pr: { url: PR } })
  expect(run.reviews?.map(review => review.verdict)).toEqual(['error'])
  expect(totalOf(run)).toBeLessThanOrEqual(0.2)
}, 20_000)

test('with nothing left for a review, none is started', async () => {
  const { run, reviewers } = await capped({ ...PASSES, FAKE_COSTS: '0.2' })
  expect(reviewers).toEqual([])
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true, pr: { url: PR } })
  expect(run.error).toBe("too little is left of the run's cost cap of $0.2 for its review")
  expect(run.reviews).toBeUndefined()
}, 20_000)

test('the total stays within the cap when a later round costs more than the one before, each process keeping to its limit', async () => {
  // round 1: worker 0.01, review 0.04 of the reviews' 0.08, rejected; one like it fits. Round 2 takes the worker to its own 0.12.
  const fake = { ...PASSES, FAKE_COSTS: '0.01,0.12', FAKE_REVIEW_COSTS: '0.04,0.04', FAKE_REVIEWS: 'reject,accept' }
  const { run, argv, reviewers } = await capped(fake)
  expect(limitOf(argv)).toBeCloseTo(0.12, 10)
  expect(reviewers.map(limitOf)).toEqual([expect.closeTo(0.08, 10), expect.closeTo(0.04, 10)])
  expect(run).toMatchObject({ state: 'done', outcome: 'accepted' })
  expect(totalOf(run)).toBeLessThanOrEqual(0.2 + 1e-9)
}, 20_000)

test('no second reviewer is started where the worker went over and nothing is left', async () => {
  const fake = { ...PASSES, FAKE_COSTS: '0.01,0.17', FAKE_REVIEW_COSTS: '0.04', FAKE_REVIEWS: 'reject' }
  const { run, reviewers } = await capped(fake)
  expect(reviewers).toHaveLength(1)
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true, error: "too little is left of the run's cost cap of $0.2 for its review" })
}, 20_000)

test('a run tells what it is doing as it changes, and finishes once, with no stage', async () => {
  const { events } = await fixing(['kit/ignores'], FIXES)
  expect(events.map(({ event, stage }) => [event, stage])).toEqual([
    ['started', 'working'],
    // installed
    ['changed', 'working'],
    ['changed', 'checking'],
    ['changed', 'checking'],
    // sent back
    ['changed', 'working'],
    ['changed', 'checking'],
    ['changed', 'checking'],
    ['changed', 'reviewing'],
    ['changed', 'reviewing'],
    ['finished', undefined],
  ])
  expect(events.at(-1)!.has_stage).toBe(false)
}, 20_000)

test('a run stopped while it checks finishes once, with no stage', async () => {
  const { run, events } = await fixing(['kit/ignores'], FIXES, (event, stop) => {
    if (event.type === 'run' && event.run.stage === 'checking') stop.abort('SIGTERM')
  })
  expect(run).toMatchObject({ state: 'stopped', error: 'stopped by SIGTERM' })
  expect(run.stage).toBeUndefined()
  expect(events.filter(event => event.event === 'finished')).toEqual([{ event: 'finished', stage: undefined, has_stage: false }])
  expect(events.at(-1)!.event).toBe('finished')
  expect(events.map(event => event.stage)).not.toContain('reviewing')
}, 20_000)

const branchesOf = (repo: string) => Bun.spawnSync(['git', 'branch', '--list', 'standards/*'], { cwd: join(dir, repo) }).stdout.toString()

test('an app of a monorepo: the worktree is of the whole repo, installed at its root, and checked in the app’s folder', async () => {
  // the root has a .gitignore, the app none until the second round
  const fake = { ...FIXES, FAKE_FIX: 'apps/www/.gitignore', FAKE_REVIEWS: 'accept,accept' }
  const { run, heard, argv } = await fixing(['kit/ignores'], fake, undefined, { asset: 'www' })
  expect(run).toMatchObject({ state: 'done', outcome: 'accepted', verified: true, rounds: 1, app_dir: 'apps/www', setup: { ok: true } })
  expect(run.worktree).toBe(join(dir, 'mono/.worktrees/std-www-ignores'))
  expect(run.branch).toBe('standards/www-ignores')
  expect(branchesOf('mono')).toContain('standards/www-ignores')
  expect(heard).toHaveLength(1)
  expect(heard[0]).toContain('- `kit/ignores`')
  expect(existsSync(join(run.worktree, 'installed-here'))).toBe(true)
  expect(existsSync(join(run.worktree, 'apps/www/installed-here'))).toBe(false)
  expect(argv).toContain('Bash(bun *)')
  // installed at the root: no folder to name
  expect(run.setup?.dir).toBeUndefined()

  const ws = await loadWorkspace(join(dir, 'ws'))
  const again = await reviewRun(ws, run.id)
  expect(again.reviews?.map(review => review.verdict)).toEqual(['accept', 'accept'])
  expect(again.outcome).toBe('accepted')

  process.env.FAKE_GH_STATE = 'MERGED'
  const synced = await syncRuns(ws, [run.id])
  expect(synced.map(record => record.pr?.state)).toEqual(['merged'])
  expect(existsSync(run.worktree)).toBe(false)
  expect(branchesOf('mono')).not.toContain('standards/www-ignores')
}, 40_000)

test('a lockfile of the app’s own wins over the root’s', async () => {
  const { run } = await fixing(['kit/live'], {}, undefined, { asset: 'api' })
  expect(run).toMatchObject({ app_dir: 'apps/api', setup: { ok: true, dir: 'apps/api' } })
  expect(existsSync(join(run.worktree, 'apps/api/installed-here'))).toBe(true)
  expect(existsSync(join(run.worktree, 'installed-here'))).toBe(false)
}, 20_000)

test('an app folder the run does not start with fails the run with that reason', async () => {
  const before = branchesOf('mono')
  await expect(fixing(['kit/live'], {}, undefined, { asset: 'new' })).rejects.toThrow('acme/mono has no folder apps/new where the run starts from')
  // nothing of it stays
  expect(branchesOf('mono')).toBe(before)
  expect(existsSync(join(dir, 'mono/.worktrees/std-new-live'))).toBe(false)
}, 20_000)

test('a file named like the app’s folder is no folder', async () => {
  await expect(fixing(['kit/live'], {}, undefined, { asset: 'file' })).rejects.toThrow('acme/mono has no folder apps/file where the run starts from')
  expect(existsSync(join(dir, 'mono/.worktrees/std-file-live'))).toBe(false)
}, 20_000)

test('an asset’s path that is a link to an app’s folder gets its worktree in the repo the link leads into', async () => {
  const { run } = await fixing(['kit/live'], {}, undefined, { asset: 'linked' })
  expect(run).toMatchObject({ app_dir: 'apps/www', worktree: join(dir, 'mono/.worktrees/std-linked-live') })
}, 20_000)

test('after a reject from a review that never said its cost there is no second round, though the worker was cheap', async () => {
  const { run, heard, reviewers } = await fixing(['kit/ignores'], { ...PASSES, FAKE_COSTS: '1', FAKE_REVIEW_COSTS: '-', FAKE_REVIEWS: 'reject' })
  expect(reviewers.map(limitOf)).toEqual([4])
  expect(heard).toEqual([])
  expect(run).toMatchObject({ state: 'failed', outcome: 'rejected', max_cost_reached: true, cost_usd: 1, uncounted_usd: 4 })
  expect(totalOf(run) + run.uncounted_usd!).toBeLessThanOrEqual(10)
}, 20_000)

test('a review that is stopped counts with its limit and reaches no maximum', async () => {
  const onReview = (event: RunEvent, stop: AbortController) => {
    if (event.type === 'reviewer' && JSON.parse(event.line).subtype === 'init') stop.abort('SIGTERM')
  }
  const { run } = await fixing(['kit/ignores'], { ...PASSES, FAKE_REVIEW_HANGS: '1' }, onReview, { worker: 'capped' })
  expect(run).toMatchObject({ state: 'stopped', uncounted_usd: expect.closeTo(0.08, 10) })
  expect(run.max_cost_reached).toBeUndefined()
}, 20_000)

test('a judge that its own call’s limit ended ends the run with that reason, at no maximum', async () => {
  const { run, heard } = await fixing(['kit/over'], {})
  expect(heard).toEqual([])
  expect(run).toMatchObject({ state: 'failed', error: 'an AI-judged check needed more than one of its calls may cost (STANDARDS_AI_CALL_USD)' })
  expect(run.max_cost_reached).toBeUndefined()
  expect(run.preview?.results).toMatchObject([{ state: 'error', reason: 'budget' }])
  expect(await judgeCalls()).toBe(1)
}, 20_000)

test('a judge refused because the money is gone ends the run at its maximum', async () => {
  // the worker ends over its part, with less left than a call holds
  const { run, heard } = await fixing(['kit/judged'], { FAKE_COSTS: '0.19' }, undefined, { worker: 'capped' })
  expect(await judgeCalls()).toBe(0)
  expect(heard).toEqual([])
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true })
  expect(run.error).toBe("too little is left of the run's cost cap of $0.2 for its AI-judged checks")
  expect(run.check_cost_usd).toBeUndefined()
}, 20_000)

test('a cap too small to pay for one look at the AI-judged items is refused before a worktree is made', async () => {
  const branches = () => Bun.spawnSync(['git', 'branch', '--list', 'standards/*'], { cwd: checkout }).stdout.toString()
  const refused: [string[], string, string][] = [
    [['kit/judged'], 'at-0-19', '0.2'],
    [['kit/sonnet'], 'at-0-99', '1'],
    [['kit/opus'], 'at-1-99', '2'],
    // two items add up; one only production shows doesn't count
    [['kit/judged', 'kit/second'], 'at-0-39', '0.4'],
    [['kit/judged', 'kit/later'], 'at-0-19', '0.2'],
    // three times 0.1 is a hair over 0.3: no cent for that
    [['kit/sonnet', 'kit/sonnet2', 'kit/sonnet3'], 'at-1', '3'],
  ]
  const before = branches()
  for (const [items, worker, needed] of refused) await expect(fixing(items, {}, undefined, { worker })).rejects.toThrow(`at least $${needed}; ${worker}'s is $`)
  expect(branches()).toBe(before)
  expect(await judgeCalls()).toBe(0)
}, 30_000)

for (const [items, worker] of [
  [['kit/judged'], 'capped'],
  [['kit/sonnet'], 'at-1'],
  [['kit/opus'], 'at-2'],
  [['kit/judged', 'kit/second'], 'at-0-4'],
  [['kit/judged', 'kit/later'], 'capped'],
] as const)
  test(`at the border it runs: ${items.join(' and ')} with the cap of ${worker}, every judge asked`, async () => {
    await fixing([...items], { FAKE_COSTS: '0.01' }, undefined, { worker })
    expect(await judgeCalls()).toBeGreaterThanOrEqual(items.filter(key => key !== 'kit/later').length)
  }, 30_000)

test('no round is started whose look the judges’ tenth of the cap can no longer pay for', async () => {
  // a cap of $1: one Sonnet call holds all of the tenth. The first look costs 0.01 of it and fails
  const { run, heard } = await fixing(['kit/sonnet'], { FAKE_COSTS: '0.01' }, undefined, { worker: 'at-1' })
  expect({ sentBack: heard.length, last: run.preview?.results[0]?.reason }).not.toMatchObject({ sentBack: 1, last: 'budget' })
}, 30_000)

test('a worker that its limit ended after it proposed has its proposal: done, and the pull request marked', async () => {
  const { run, gh } = await capped({ FAKE_PROPOSE: '1', FAKE_OVER_BUDGET: '1' })
  expect(run).toMatchObject({ state: 'done', outcome: 'proposal', proposal: { reason: 'layer' }, pr: { url: PR, draft: true } })
  expect(run.max_cost_reached).toBeUndefined()
  expect(run.error).toBeUndefined()
  expect(gh).toContain(`pr edit ${PR} --add-label std:proposal`)
  const without = await capped({ FAKE_PROPOSE: '1', FAKE_OVER_BUDGET: '1', FAKE_GH_NO_PR: '1' })
  expect(without.run).toMatchObject({ state: 'done', outcome: 'proposal' })
  expect(without.run.pr).toBeUndefined()
}, 40_000)

test('a worker that its limit ended has its pull request labelled with its standards, and nothing checked', async () => {
  const { run, gh } = await fixing(['kit/judged'], { FAKE_OVER_BUDGET: '1' }, undefined, { worker: 'capped' })
  expect(gh).toContain(`pr edit ${PR} --add-label std:kit/judged`)
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true, pr: { url: PR, draft: true } })
  expect(run.preview).toBeUndefined()
  expect(await judgeCalls()).toBe(0)
}, 20_000)

test('the code is checked once, when the awaited preview deployment is there', async () => {
  const fake = { STANDARDS_PREVIEW_POLL_MS: '50', FAKE_GH_DEPLOYED: '4', FAKE_GH_URL: server.url.origin, FAKE_COSTS: '0.09' }
  // one look: a second round doesn't fit
  const { run, gh } = await fixing(['kit/answers', 'kit/judged'], fake, undefined, { asset: 'app', worker: 'capped', base: firstCommit() })
  expect(gh.filter(call => call.includes('deployments?sha=')).length).toBeGreaterThanOrEqual(4)
  expect(run.preview?.note).toBeUndefined()
  expect(run.preview?.results.map(result => result.item).sort()).toEqual(['kit/answers', 'kit/judged'])
  expect(await judgeCalls()).toBe(1)
}, 30_000)

test('a run of code items only waits for no deployment', async () => {
  const { run, gh } = await fixing(['kit/judged'], { FAKE_COSTS: '0.09' }, undefined, { asset: 'app', worker: 'capped', base: firstCommit() })
  expect(gh.filter(call => call.includes('deployments'))).toEqual([])
  expect(run.preview?.results).toHaveLength(1)
  expect(await judgeCalls()).toBe(1)
}, 30_000)

test('a worker’s turn of its own counts and is no answer: before it takes up the send-back, and once the run listens no more', async () => {
  const { run, heard } = await fixing(['kit/ignores'], { ...FIXES, FAKE_COSTS: '1,2.5', FAKE_LATE_COST: '1.5', FAKE_LAST_COST: '4', FAKE_REVIEW_COSTS: '0.5' })
  expect(heard).toHaveLength(1)
  // taken as the answer, the late result would have found the item failing still
  expect(run).toMatchObject({ state: 'done', outcome: 'accepted', rounds: 1, cost_usd: 4, review_cost_usd: 0.5 })
  expect(run.spent).toEqual([{ worker_usd: 1.5 }, { worker_usd: 2.5, review_usd: 0.5 }])
}, 20_000)

test('a worker that its limit ended after it had finished has its change checked and reviewed', async () => {
  const done = { FAKE_FINISH: JSON.stringify({ pr_url: PR, summary: 'Done.' }), FAKE_COSTS: '0.12', FAKE_OVER_BUDGET: '1' }
  const { run, reviewers } = await capped({ ...PASSES, ...done })
  expect(reviewers).toHaveLength(1)
  expect(run).toMatchObject({ state: 'done', outcome: 'accepted', verified: true, cost_usd: 0.12 })
  expect(run.max_cost_reached).toBeUndefined()
  // and one whose change doesn't pass is not sent back: its session is over
  const failing = await capped({ ...done, FAKE_FIX: '', FAKE_FIX_FIRST: '' })
  expect(failing.heard).toEqual([])
  expect(failing.run).toMatchObject({ state: 'failed', max_cost_reached: true, error: "over the run's cost cap of $0.2", verified: false })
}, 40_000)

test('a judge that its call’s limit ended doesn’t end the run while another item can be mended, and stays unverified', async () => {
  const { run, heard } = await fixing(['kit/ignores', 'kit/over'], FIXES)
  expect(heard).toHaveLength(1)
  expect(heard[0]).toContain('- `kit/ignores`')
  expect(heard[0]).not.toContain('- `kit/over`')
  expect(run).toMatchObject({ state: 'failed', rounds: 1, verified: false, unverified: ['kit/over'] })
  expect(run.error).toBe('an AI-judged check needed more than one of its calls may cost (STANDARDS_AI_CALL_USD)')
}, 20_000)

test('no review starts on less than one can give a verdict with', async () => {
  // 0.04 is left of the cap, and Sonnet reviews
  const { run, reviewers } = await capped({ ...PASSES, FAKE_COSTS: '0.16' })
  expect(reviewers).toEqual([])
  expect(run).toMatchObject({ state: 'failed', max_cost_reached: true, verified: true, pr: { url: PR } })
  expect(run.review_cost_usd).toBeUndefined()
}, 20_000)

test('a run that breaks off while its worker is at work counts what that may have used', async () => {
  const { saved } = await brokenOff(false)
  expect(saved.uncounted_usd).toBe(6)
}, 20_000)

test('the worker of an app in a monorepo is told its folder', async () => {
  let told = ''
  const onEvent = (event: RunEvent) => {
    if (event.type === 'claude') told ||= JSON.parse(event.line).prompt ?? ''
  }
  await fixing(['kit/live'], {}, onEvent, { asset: 'www' })
  expect(told).toContain('- Its folder: `apps/www`.')
}, 20_000)

/** What the record on disk says may still be spent, each time the run tells of a change: all that is left of one that is killed there. */
async function heldAt(items: string[], fake: Record<string, string>) {
  const held: [string | undefined, number | undefined, number | undefined][] = []
  await fixing(items, fake, event => {
    if (event.type !== 'run' || event.event !== 'changed') return
    const saved = JSON.parse(readFileSync(join(dir, 'ws/.state/runs', event.run.id, 'run.json'), 'utf8')) as RunRecord
    held.push([saved.stage, saved.cost_usd, saved.uncounted_usd])
  })
  return held
}

test('a run that is killed has told of what it may have spent: each part’s most is in its file before it starts', async () => {
  const held = await heldAt(['kit/ignores'], { ...FIXES, FAKE_COSTS: '1,2', FAKE_REVIEW_COSTS: '0.5' })
  expect(held).toContainEqual(['working', undefined, 6])
  // round 2, after one of $1
  expect(held).toContainEqual(['working', 1, 5])
  expect(held).toContainEqual(['reviewing', 2, 4])
  expect(held.at(-1)).toEqual(['reviewing', 2, undefined])
}, 20_000)

test('a turn the worker begins by itself and dies in counts with all it may have cost', async () => {
  const { run } = await fixing(['kit/ignores'], { ...FIXES, FAKE_FIX_FIRST: '1', FAKE_COSTS: '1', FAKE_REVIEW_COSTS: '0.5', FAKE_LAST_TURN_DIES: '1' })
  expect(run).toMatchObject({ outcome: 'accepted', cost_usd: 1, uncounted_usd: 5 })
}, 20_000)

test('a turn the worker begins by itself while its change is reviewed is told at once, and keeps nobody from sending it back', async () => {
  const own = { ...FIXES, FAKE_FIX_FIRST: '1', FAKE_COSTS: '1,2', FAKE_OWN_TURN: '1' }
  let killedAt: number | undefined
  await fixing(['kit/ignores'], { ...own, FAKE_REVIEW_HANGS: '1' }, (event, stop) => {
    if (event.type !== 'run' || event.run.stage !== 'reviewing' || killedAt === 9) return
    killedAt = (JSON.parse(readFileSync(join(dir, 'ws/.state/runs', event.run.id, 'run.json'), 'utf8')) as RunRecord).uncounted_usd
    if (killedAt === 9) stop.abort('test')
  })
  // the review's 4, and what is left of the worker's 6
  expect(killedAt).toBe(9)
  const { run } = await fixing(['kit/ignores'], { ...own, FAKE_REVIEW_HANGS: '', FAKE_REVIEWS: 'reject,accept', FAKE_REVIEW_COSTS: '0.5,0.5' })
  expect(run).toMatchObject({ outcome: 'accepted', cost_usd: 2 })
  expect(run.reviews).toHaveLength(2)
}, 40_000)

test('what a judge may cost is on disk, and told, before it is asked', async () => {
  const held = await heldAt(['kit/sonnet'], { ...FIXES, FAKE_COSTS: '1,2', FAKE_REVIEW_COSTS: '0.5' })
  expect(held).toContainEqual(['checking', expect.any(Number), 0.1])
}, 20_000)

test('a run whose record can’t be kept before a judge is asked ends, and says why', async () => {
  let runDir = ''
  const failing = fixing(['kit/sonnet'], {}, event => {
    if (event.type !== 'run' || event.run.stage !== 'checking' || runDir) return
    runDir = join(dir, 'ws/.state/runs', event.run.id)
    chmodSync(runDir, 0o500)
  })
  await expect(failing).rejects.toThrow(/EACCES|permission denied/i)
  expect(await judgeCalls()).toBe(0)
  chmodSync(runDir, 0o700)
}, 20_000)

test('a fix is refused where the look before it took most of its cap, and before anything is opened', async () => {
  await expect(fixing(['kit/ignores'], {}, undefined, { beforeUsd: 9 })).rejects.toThrow(
    "the check before the fix cost $9.00 of w's max_cost_usd of $10: too little is left for the fix",
  )
}, 20_000)

test('a change that hides what is checked has not mended it', async () => {
  // the worker writes over package.json: the framework is gone from it
  const { run } = await fixing(['kit/framed'], { FAKE_FIX: 'package.json', FAKE_COMMIT: '1', FAKE_FIX_FIRST: '1' }, undefined, {
    asset: 'app',
    base: firstCommit(),
  })
  expect(run).toMatchObject({ verified: false, unverified: ['kit/framed'] })
  expect(run.preview?.results).toMatchObject([{ item: 'kit/framed', state: 'error', evidence: expect.stringContaining('no longer show') }])
  expect(run.reviews).toBeUndefined()
}, 40_000)

test('a fix whose review the cap can’t pay for is refused before anything is opened', async () => {
  await expect(fixing(['kit/must'], {}, undefined, { worker: 'capped' })).rejects.toThrow(
    "where a cheaper reviewer takes less, which takes a max_cost_usd of at least $0.25; capped's is $0.2",
  )
  const { run } = await fixing(['kit/must'], { ...PASSES, FAKE_REVIEW_COSTS: '0.1' }, undefined, { worker: 'thrifty' })
  expect(run.reviews).toHaveLength(1)
}, 30_000)

test('a send-back that Claude Code never takes up ends the run, with its reason', async () => {
  const { run } = await fixing(['kit/ignores'], { FAKE_DEAF_TO: '1', FAKE_HANG_TURN: '2', STANDARDS_SENT_BACK_MS: '500' })
  expect(run).toMatchObject({ state: 'failed', error: 'Claude Code never took up the message that sent its worker back' })
  expect(run.uncounted_usd).toBeGreaterThan(5)
}, 20_000)

test('a review asked for again has the worker’s own part for reviews, and sees what the change’s attributes call binary', async () => {
  const lines: { argv?: string[]; prompt?: string }[] = []
  const { run } = await fixing(['kit/ignores'], { ...FIXES, FAKE_FIX_FIRST: '1', FAKE_ATTRIBUTES: '1' }, undefined, { worker: 'careful' })
  const again = await reviewRun(await loadWorkspace(join(dir, 'ws')), run.id, {
    emit: event => event.type === 'reviewer' && lines.push(JSON.parse(event.line)),
  })
  expect(again.outcome).toBe('accepted')
  expect(limitOf(lines[0]!.argv!)).toBe(7)
  expect(lines[0]!.prompt).toContain('+node_modules/')
}, 30_000)
