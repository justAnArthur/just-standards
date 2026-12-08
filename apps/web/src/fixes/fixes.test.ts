import { beforeEach, expect, test } from 'bun:test'
import { type Db, memoryDb, schema } from '../db/index.ts'
import { decidePairing, heartbeat, machineByToken, pollPairing, startPairing } from '../machines/index.ts'
import { answerQuestion, CLAIM_MS, claimJob, fixRunsOf, fixRunView, fixTargets, foldLines, REPORT_MS, reportRun, startFix, stopFix } from './index.ts'

let db: Db
beforeEach(async () => {
  db = await memoryDb()
  for (const id of ['me', 'other']) await db.insert(schema.user).values({ id, name: id, email: `${id}@example.com` })
  await db.insert(schema.githubAccount).values({ id: 'acct', slug: 'acme', name: 'Acme' })
  await db.insert(schema.business).values({ id: 'b1', accountId: 'acct', slug: 'acme', name: 'Acme' })
  await db.insert(schema.asset).values([
    { id: 'a-site', businessId: 'b1', slug: 'site', kind: 'repo', name: 'acme/site', repo: 'acme/site' },
    { id: 'a-www', businessId: 'b1', slug: 'www', kind: 'website', name: 'acme.sk', url: 'https://acme.sk' },
  ])
})

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 7, 12, 0, seconds))

/** A machine of `me` with a checkout of acme/site, beating at `now`. */
async function machineOfMe(now = at(20), checkouts = [{ repo: 'Acme/Site', path: '~/Projects/acme/site' }]) {
  const started = await startPairing(db, { name: 'studio', platform: 'darwin' }, at(0))
  await decidePairing(db, 'me', started.userCode, true, at(1), started.userCode)
  const result = await pollPairing(db, started.deviceCode, at(10))
  if (result.status !== 'approved') throw new Error('not approved')
  const row = (await machineByToken(db, `Bearer ${result.token}`))!
  await heartbeat(db, row, { profiles: [{ configDir: '~/.claude', label: 'default', signedIn: true }], checkouts }, now)
  return (await machineByToken(db, `Bearer ${result.token}`))!
}

test('the presets a person can fix with, and why there are none', async () => {
  expect((await fixTargets(db, 'me', 'acme/site', at(30))).none).toMatch(/Connect a machine/)
  expect((await fixTargets(db, 'me', undefined, at(30))).none).toMatch(/no repo/)
  const row = await machineOfMe(at(20), [{ repo: 'acme/other', path: '~/x' }])
  expect((await fixTargets(db, 'me', 'acme/site', at(30))).none).toMatch(/checkout of acme\/site/)
  expect((await fixTargets(db, 'me', 'acme/other', new Date(at(20).getTime() + 3 * 60_000))).none).toMatch(/online/)
  const { targets } = await fixTargets(db, 'me', 'acme/other', at(30))
  expect(targets).toEqual([expect.objectContaining({ ref: `${row.id}:default`, name: 'default@studio', machine: 'studio' })])
  // Someone else's machines are never theirs to fix with.
  expect((await fixTargets(db, 'other', 'acme/other', at(30))).targets).toEqual([])
})

test('a fix is queued, claimed by its machine as a job, reported line by line, and ends with its record', async () => {
  const row = await machineOfMe()
  const id = await startFix(db, 'me', { businessId: 'b1', assetId: 'a-www', items: ['seo/titles'], ref: `${row.id}:default` }, at(30))
  await expect(startFix(db, 'me', { businessId: 'b1', assetId: 'a-www', items: ['seo/titles'], ref: `${row.id}:default` }, at(31))).rejects.toThrow(
    /already under way/,
  )
  await expect(startFix(db, 'other', { businessId: 'b1', assetId: 'a-www', items: ['seo/descriptions'], ref: `${row.id}:default` }, at(31))).rejects.toThrow()

  const job = (await claimJob(db, row, at(32)))!
  // A website fixes in its project's repo.
  expect(job).toMatchObject({ id, asset: 'www', repo: 'acme/site', items: ['seo/titles'], sources: [] })
  expect(job.business).toMatchObject({ id: 'acme', name: 'Acme', assets: [{ id: 'www', kind: 'website', url: 'https://acme.sk', repo: 'acme/site' }] })
  expect(job.business.packs.length).toBeGreaterThan(0)
  expect(job.worker).toMatchObject({ id: 'default', permission_mode: 'acceptEdits', max_cost_usd: 10, profile: '~/.claude' })
  expect(await claimJob(db, row, at(33))).toBeUndefined()

  const ask = { type: 'control_request', request_id: 'req_1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf dist' } } }
  const first = await reportRun(
    db,
    row,
    id,
    {
      lines: [
        { kind: 'run', line: JSON.stringify({ type: 'run', event: 'started', run: { id: 'r1', state: 'running', branch: 'standards/www-title' } }) },
        { kind: 'claude', line: JSON.stringify(ask) },
      ],
      from: 0,
    },
    at(34),
  )
  expect(first).toEqual({ stop: false, answers: [] })
  let view = (await fixRunView(db, 'b1', id, -1, at(35)))!
  expect(view.lines.map(l => l.seq)).toEqual([0, 1])
  expect(view.questions).toEqual([expect.objectContaining({ requestId: 'req_1', tool: 'Bash', input: { command: 'rm -rf dist' } })])
  expect(view.record).toMatchObject({ branch: 'standards/www-title' })

  // Only who started it answers, once; the runner gets the answer once.
  await expect(answerQuestion(db, 'other', id, 'req_1', true, at(36))).rejects.toThrow(/started/)
  await answerQuestion(db, 'me', id, 'req_1', false, at(36))
  await expect(answerQuestion(db, 'me', id, 'req_1', true, at(37))).rejects.toThrow(/already/)
  // An answer comes again until the runner says it applied it (a lost response loses nothing).
  const denied = [{ requestId: 'req_1', behavior: 'deny' as const, message: expect.any(String) }]
  expect((await reportRun(db, row, id, { lines: [] }, at(38))).answers).toEqual(denied)
  expect((await reportRun(db, row, id, { lines: [] }, at(38))).answers).toEqual(denied)
  expect((await reportRun(db, row, id, { lines: [], acked: ['req_1'] }, at(39))).answers).toEqual([])
  // A resent batch: the lines the app has are dropped.
  await reportRun(
    db,
    row,
    id,
    {
      lines: [
        { kind: 'runner', line: 'again' },
        { kind: 'runner', line: 'new' },
      ],
      from: 1,
    },
    at(39),
  )
  expect((await fixRunView(db, 'b1', id, 1, at(39)))!.lines.map(l => l.line)).toEqual(['new'])

  const pr = { url: 'https://github.com/acme/site/pull/7', number: 7, state: 'open' }
  await reportRun(
    db,
    row,
    id,
    { lines: [{ kind: 'run', line: JSON.stringify({ type: 'run', event: 'finished', run: { id: 'r1', state: 'done', pr, cost_usd: 0.4 } }) }], from: 3 },
    at(40),
  )
  view = (await fixRunView(db, 'b1', id, 1, at(41)))!
  expect(view).toMatchObject({ state: 'done', lines: [expect.objectContaining({ seq: 2, line: 'new' }), expect.objectContaining({ seq: 3, kind: 'run' })] })
  await expect(reportRun(db, row, id, { lines: [] }, at(42))).rejects.toThrow(/done/)
  expect(await fixRunsOf(db, 'b1', { asset: 'www', item: 'seo/titles' })).toEqual([expect.objectContaining({ id, state: 'done', pr, costUsd: 0.4 })])
  expect(await fixRunsOf(db, 'b1', { asset: 'site', item: 'seo/titles' })).toEqual([])
})

test('stop: a queued run at once, a running one at its next report; runs nobody finishes expire', async () => {
  const row = await machineOfMe()
  const queued = await startFix(db, 'me', { businessId: 'b1', assetId: 'a-site', items: ['repo/readme'], ref: `${row.id}:default` }, at(30))
  await stopFix(db, 'me', queued, at(31))
  expect((await fixRunView(db, 'b1', queued, -1, at(32)))!.state).toBe('stopped')

  const running = await startFix(db, 'me', { businessId: 'b1', assetId: 'a-site', items: ['repo/readme'], ref: `${row.id}:default` }, at(33))
  await claimJob(db, row, at(34))
  await stopFix(db, 'me', running, at(35))
  expect((await reportRun(db, row, running, { lines: [] }, at(36))).stop).toBe(true)
  // A runner that goes quiet loses its run.
  expect((await fixRunView(db, 'b1', running, -1, new Date(at(36).getTime() + REPORT_MS + 1)))!).toMatchObject({
    state: 'failed',
    error: expect.stringMatching(/stopped reporting/),
  })

  const never = await startFix(db, 'me', { businessId: 'b1', assetId: 'a-www', items: ['seo/titles'], ref: `${row.id}:default` }, at(40))
  expect((await fixRunView(db, 'b1', never, -1, new Date(at(40).getTime() + CLAIM_MS + 1)))!).toMatchObject({
    state: 'failed',
    error: expect.stringMatching(/pick it up/),
  })
})

test('a run’s lines fold into the transcript, its verdicts and its cost', () => {
  const lines = [
    { seq: 0, kind: 'check' as const, line: 'seo/title on www: fail' },
    { seq: 1, kind: 'claude' as const, line: JSON.stringify({ type: 'user', message: { content: 'Fix seo/titles' } }) },
    {
      seq: 2,
      kind: 'claude' as const,
      line: JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'Reading the layout.' },
            { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'app/layout.tsx' } },
          ],
        },
      }),
    },
    {
      seq: 3,
      kind: 'claude' as const,
      line: JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'export default…' }] } }),
    },
    {
      seq: 4,
      kind: 'review' as const,
      line: JSON.stringify({ type: 'review', review: { attempt: 1, verdict: 'accept', reasons: [{ rule: 'titles', why: 'the title is set per page' }] } }),
    },
    { seq: 5, kind: 'claude' as const, line: JSON.stringify({ type: 'result', total_cost_usd: 0.42 }) },
    { seq: 6, kind: 'claude' as const, line: 'not json' },
    { seq: 7, kind: 'proposal' as const, line: '# Proposal\n\nPick a host.' },
  ]
  const half = foldLines(lines.slice(0, 3))
  const folded = foldLines(lines.slice(3), half)
  expect(folded.transcript).toEqual([
    { kind: 'user', id: '1', text: 'Fix seo/titles' },
    { kind: 'text', id: '2-0', text: 'Reading the layout.' },
    { kind: 'tool', id: 't1', name: 'Read', input: { file_path: 'app/layout.tsx' }, result: 'export default…', is_error: false },
  ])
  expect(folded.reviews).toEqual([{ attempt: 1, verdict: 'accept', reasons: [{ rule: 'titles', why: 'the title is set per page' }] }])
  expect(folded.notes).toEqual(['seo/title on www: fail'])
  expect(folded.costUsd).toBe(0.42)
  expect(folded.proposal).toBe('# Proposal\n\nPick a host.')
})

test('a fix takes standards of the asset, from built-in packs or a trusted source; an unanswered question is denied in time', async () => {
  const row = await machineOfMe()
  const ref = `${row.id}:default`
  await expect(startFix(db, 'me', { businessId: 'b1', assetId: 'a-www', items: ['repo/readme'], ref }, at(30))).rejects.toThrow(
    /isn’t a standard of this asset/,
  )
  await expect(startFix(db, 'me', { businessId: 'b1', assetId: 'a-www', items: ['--help'], ref }, at(30))).rejects.toThrow(/pack\/item/)
  await expect(startFix(db, 'me', { businessId: 'b1', assetId: 'a-www', items: [], ref }, at(30))).rejects.toThrow(/pack\/item/)

  // A source's pack: its checks would run on the member's machine, so only once an owner trusts the source.
  const item = {
    id: 'prices',
    pack: 'acme-rental',
    key: 'acme-rental/prices',
    version: 1,
    since: 1,
    title: 'Prices',
    why: 'w',
    applies_to: ['website'],
    category: 'legal',
    severity: 'must',
    check: { kind: 'http' },
  }
  await db.insert(schema.packSource).values({
    id: 's1',
    accountId: 'acct',
    repo: 'acme/standards',
    sha: 'abc1234',
    private: false,
    packs: [{ id: 'acme-rental', version: 1, title: 'Rental', changelog: [], items: [item] }],
    readAt: at(0),
  })
  await db.insert(schema.adoption).values([
    { accountId: 'acct', pack: 'seo' },
    { accountId: 'acct', pack: 'acme-rental' },
  ])
  await expect(startFix(db, 'me', { businessId: 'b1', assetId: 'a-www', items: ['acme-rental/prices'], ref }, at(30))).rejects.toThrow(/trusted/)
  // A fix of a built-in item leaves the untrusted source's pack out of the job.
  const builtin = await startFix(db, 'me', { businessId: 'b1', assetId: 'a-www', items: ['seo/titles'], ref }, at(30))
  const job = (await claimJob(db, row, at(31)))!
  expect(job.business.packs).toEqual(['seo'])
  expect(job.sources).toEqual([])
  await stopFix(db, 'me', builtin, at(31))
  await reportRun(db, row, builtin, { lines: [] }, at(31)).catch(() => {})

  await db.update(schema.packSource).set({ trusted: true })
  const trusted = await startFix(db, 'me', { businessId: 'b1', assetId: 'a-www', items: ['acme-rental/prices'], ref }, at(40))
  expect((await claimJob(db, row, at(41)))?.sources).toEqual([{ id: 's1', repo: 'acme/standards', sha: 'abc1234' }])

  // Nobody answers for 20 minutes: denied, and the run goes on.
  const ask = { type: 'control_request', request_id: 'q', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } }
  const later = (minutes: number) => new Date(at(42).getTime() + minutes * 60_000)
  await reportRun(db, row, trusted, { lines: [{ kind: 'claude', line: JSON.stringify(ask) }] }, at(42))
  expect((await reportRun(db, row, trusted, { lines: [] }, later(19))).answers).toEqual([])
  expect((await reportRun(db, row, trusted, { lines: [] }, later(21))).answers).toEqual([
    { requestId: 'q', behavior: 'deny', message: expect.stringMatching(/20 minutes/) },
  ])

  // An owner may stop someone else's run; a member may not.
  await db.insert(schema.membership).values({ accountId: 'acct', userId: 'other', role: 'member' })
  await expect(stopFix(db, 'other', trusted, later(22))).rejects.toThrow(/owner/)
  await db.update(schema.membership).set({ role: 'owner' })
  await stopFix(db, 'other', trusted, later(22))
  expect((await reportRun(db, row, trusted, { lines: [] }, later(22))).stop).toBe(true)
})
