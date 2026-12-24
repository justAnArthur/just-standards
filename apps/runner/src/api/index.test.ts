import { describe, expect, test } from 'bun:test'
import { api, ApiError, Disconnected, type Fetch, type Worker } from './index.ts'

interface Call {
  url: string
  init: RequestInit
}

/** A fetch answering from a list, recording each request. */
function fakeFetch(...responses: Array<[number, unknown]>): Fetch & { calls: Call[] } {
  const calls: Call[] = []
  const f = async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const next = responses.shift()
    if (!next) throw new Error('no more responses')
    return Response.json(next[1], { status: next[0] })
  }
  return Object.assign(f, { calls })
}

const started = {
  deviceCode: 'd'.repeat(43),
  userCode: 'ABCD-2345',
  verificationUri: 'https://app.test/machines/pair',
  verificationUriComplete: 'https://app.test/machines/pair?code=ABCD-2345',
  interval: 5,
  expiresIn: 600,
}

describe('api', () => {
  test('pairing: start, then pending, slow_down, approved', async () => {
    const f = fakeFetch(
      [200, started],
      [202, { status: 'pending' }],
      [429, { status: 'slow_down' }],
      [200, { status: 'approved', token: 'jsr_abc', machineId: 'm-1', owner: 'octo' }],
    )
    const client = api('https://app.test/', f)
    expect(await client.pairStart({ name: 'laptop', platform: 'darwin' })).toEqual(started)
    expect(f.calls[0]?.url).toBe('https://app.test/api/v1/pair/start')
    expect(JSON.parse(String(f.calls[0]?.init.body))).toEqual({ name: 'laptop', platform: 'darwin' })
    expect(await client.pairPoll(started.deviceCode)).toEqual({ status: 'pending' })
    expect(await client.pairPoll(started.deviceCode)).toEqual({ status: 'slow_down' })
    expect(await client.pairPoll(started.deviceCode)).toEqual({ status: 'approved', token: 'jsr_abc', machineId: 'm-1', owner: 'octo' })
    expect(f.calls[1]?.url).toBe('https://app.test/api/v1/pair/poll')
    expect(JSON.parse(String(f.calls[1]?.init.body))).toEqual({ deviceCode: started.deviceCode })
  })

  test('pairing: denied and expired are answers, not errors', async () => {
    const client = api('https://app.test', fakeFetch([403, { status: 'denied' }], [410, { status: 'expired' }]))
    expect(await client.pairPoll('x')).toEqual({ status: 'denied' })
    expect(await client.pairPoll('x')).toEqual({ status: 'expired' })
  })

  test("an error carries the server's sentence and status", async () => {
    const client = api('https://app.test', fakeFetch([400, { error: 'The name is too long.' }]))
    const error = await client.pairStart({ name: 'x', platform: 'linux' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ message: 'The name is too long.', status: 400 })
  })

  test('an unreachable server is status 0', async () => {
    const client = api('https://app.test', async () => {
      throw new TypeError('fetch failed')
    })
    await expect(client.pairStart({ name: 'x', platform: 'linux' })).rejects.toMatchObject({
      status: 0,
      message: 'could not reach https://app.test: fetch failed',
    })
  })

  test('heartbeat sends the bearer token and parses the presets', async () => {
    const workers: Worker[] = [
      { id: 'default', label: 'Default', profile: '~/.claude', model: 'sonnet', effort: 'medium', permissionMode: 'acceptEdits', allow: [] },
    ]
    const f = fakeFetch([200, { machineId: 'm-1', workers, pollAfter: 30 }])
    const beat = await api('https://app.test', f).heartbeat('jsr_abc', {
      version: '0.1.0',
      platform: 'linux',
      profiles: [],
      checkouts: [],
      capabilities: ['check'],
      trusted: { repos: [], packs: [] },
    })
    expect(beat).toEqual({ machineId: 'm-1', workers, pollAfter: 30 })
    expect(f.calls[0]?.url).toBe('https://app.test/api/v1/runner/heartbeat')
    expect((f.calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer jsr_abc')
  })

  test('a refusal goes to the run it is of; an app that has no such answer yet is no error', async () => {
    const refusal = { reason: 'untrusted' as const, repos: [{ kind: 'repo' as const, repo: 'acme/site', why: 'not-marked' as const }], message: 'not here' }
    const f = fakeFetch([200, { ok: true }], [200, { ok: true }], [404, { error: 'Not found' }], [500, { error: 'down' }])
    const client = api('https://app.test', f)
    expect(await client.refuse('jsr_abc', 'check', 'run-1', refusal)).toBe(true)
    expect(await client.refuse('jsr_abc', 'job', 'run-2', refusal)).toBe(true)
    expect(f.calls.map(call => call.url)).toEqual(['https://app.test/api/v1/runner/checks/run-1/refuse', 'https://app.test/api/v1/runner/jobs/run-2/refuse'])
    expect(JSON.parse(f.calls[0]!.init.body as string)).toEqual(refusal)
    expect(await client.refuse('jsr_abc', 'job', 'run-3', refusal)).toBe(false)
    await expect(client.refuse('jsr_abc', 'job', 'run-4', refusal)).rejects.toThrow('down')
  })

  test('heartbeat 401: disconnected, saying to connect again', async () => {
    const client = api('https://app.test', fakeFetch([401, { error: 'Unknown token.' }]))
    const error = await client
      .heartbeat('jsr_old', { version: '0.1.0', platform: 'linux', profiles: [], checkouts: [], capabilities: ['check'], trusted: { repos: [], packs: [] } })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Disconnected)
    expect((error as Error).message).toBe('this machine was disconnected; run `just-standards-runner connect` again')
  })

  test('a 401 that isn’t the app’s own (a proxy, deployment protection) is an error to back off from, not a disconnect', async () => {
    const f: Fetch = async () => new Response('<html>Authentication Required</html>', { status: 401 })
    const error = await api('https://app.test', f)
      .heartbeat('jsr_x', { version: '0.1.0', platform: 'linux', profiles: [], checkouts: [], capabilities: ['check'], trusted: { repos: [], packs: [] } })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).not.toBeInstanceOf(Disconnected)
  })

  test('an unexpected body is an error, not a crash', async () => {
    const client = api('https://app.test', fakeFetch([200, { hello: 'world' }]))
    await expect(client.pairStart({ name: 'x', platform: 'linux' })).rejects.toThrow(/unexpected body/)
  })

  test('a job with a run id or an asset that leads elsewhere is not taken', async () => {
    const job = {
      id: 'run-1',
      business: { id: 'acme', name: 'Acme', packs: ['seo'], assets: [{ id: 'www', kind: 'website', repo: 'acme/site', vercel_bypass: 'x', path: '/etc' }] },
      asset: 'www',
      repo: 'acme/site',
      items: ['seo/title'],
      worker: {},
      sources: [],
    }
    const taken = await api('https://app.test', fakeFetch([200, { job }])).claim('jsr_abc')
    // what this runner doesn't know of an asset goes no further
    expect(taken!.business.assets).toEqual([{ id: 'www', kind: 'website', repo: 'acme/site' }])
    const inFolder = { ...job, business: { ...job.business, assets: [{ id: 'www', kind: 'website', repo: 'acme/site', appDir: 'apps/www' }] } }
    const app = await api('https://app.test', fakeFetch([200, { job: inFolder }])).claim('jsr_abc')
    expect(app!.business.assets[0]!.appDir).toBe('apps/www')
    for (const over of [
      { id: '../../victim' },
      { id: '..' },
      { asset: '../x' },
      { items: ['--worker'] },
      { sources: [{ id: '../x', repo: 'a/b', sha: 'abc1234' }] },
      ...['../x', 'apps/../../x', '/etc', 'apps/', ''].map(appDir => ({
        business: { ...job.business, assets: [{ id: 'www', kind: 'website', repo: 'acme/site', appDir }] },
      })),
    ])
      await expect(api('https://app.test', fakeFetch([200, { job: { ...job, ...over } }])).claim('jsr_abc')).rejects.toThrow('unexpected body')
  })
})
