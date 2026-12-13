import { expect, test } from 'bun:test'
import sample from 'just-standards/contract/sample-result.json' with { type: 'json' }
import { followScan, MAX_MISSES, POLL_MS, readFragment, type Status } from './follow.ts'

const TOKEN = 'R9Xw_vqSlCVxImtLwIYq5K-41upq9yVR'
const status = (state: string): Status => ({ state, url: 'https://example.com/', expires_at: '2027-01-12T00:00:00.000Z', landed: [] })
const json = (body: unknown, code = 200, headers: Record<string, string> = {}) => Response.json(body, { status: code, headers })

/** A fake API: each path answers from its own queue (the last answer repeats); every call and wait is recorded. */
function api(answers: Record<string, (() => Response)[]>) {
  const calls: { url: string; auth: string | null }[] = []
  const waits: number[] = []
  const deps = {
    fetch: async (url: string, init: RequestInit) => {
      calls.push({ url, auth: new Headers(init.headers).get('authorization') })
      const queue = answers[url]!
      const next = queue.length > 1 ? queue.shift()! : queue[0]!
      return next()
    },
    sleep: async (ms: number) => void waits.push(ms),
    alive: () => calls.length < 100,
    onStatus: () => {},
  }
  return { deps, calls, waits }
}

test('a fragment: empty, a section, a scan to start, a token, and nonsense', () => {
  expect(readFragment('')).toEqual({ kind: 'none' })
  expect(readFragment('#s-fix-first')).toEqual({ kind: 'section' })
  expect(readFragment(`#url=${encodeURIComponent('https://example.com/?a=1')}`)).toEqual({ kind: 'start', url: 'https://example.com/?a=1' })
  expect(readFragment(`#${TOKEN}`)).toEqual({ kind: 'follow', token: TOKEN })
  expect(readFragment('#short')).toEqual({ kind: 'invalid' })
})

test('a malformed escape in the fragment is an invalid link, not a thrown error', () => {
  expect(readFragment('#%E0')).toEqual({ kind: 'invalid' })
  expect(readFragment('#url=%E0%A4%A')).toEqual({ kind: 'invalid' })
})

test('a done scan returns its result, asked for with the token as a Bearer header only', async () => {
  const { deps, calls } = api({
    '/api/scans/status': [() => json(status('running')), () => json(status('done'))],
    '/api/scans/result': [() => json(sample)],
  })
  const outcome = await followScan(TOKEN, deps)
  expect(outcome.kind).toBe('done')
  expect(calls.map(c => c.url)).toEqual(['/api/scans/status', '/api/scans/status', '/api/scans/result'])
  expect(calls.every(c => c.auth === `Bearer ${TOKEN}` && !c.url.includes(TOKEN))).toBe(true)
})

test('a result that keeps failing with 5xx ends as lost after a bounded number of tries', async () => {
  const { deps, calls } = api({ '/api/scans/status': [() => json(status('done'))], '/api/scans/result': [() => json({ error: 'boom' }, 503)] })
  expect(await followScan(TOKEN, deps)).toEqual({ kind: 'lost', network: false, status: 503 })
  expect(calls.filter(c => c.url === '/api/scans/result')).toHaveLength(MAX_MISSES)
})

test('a result the network never delivers ends as lost after a bounded number of tries', async () => {
  const { deps, calls } = api({
    '/api/scans/status': [() => json(status('done'))],
    '/api/scans/result': [
      () => {
        throw new TypeError('network')
      },
    ],
  })
  expect(await followScan(TOKEN, deps)).toEqual({ kind: 'lost', network: true })
  expect(calls.filter(c => c.url === '/api/scans/result')).toHaveLength(MAX_MISSES)
})

test('202 and 429 wait as long as Retry-After says, and do not count as failures', async () => {
  const { deps, waits } = api({
    '/api/scans/status': [() => json({ error: 'slow down' }, 429, { 'retry-after': '7' }), () => json(status('done'))],
    '/api/scans/result': [
      () => json({ state: 'running' }, 202, { 'retry-after': '3' }),
      () => json({ error: 'slow down' }, 429, { 'retry-after': '11' }),
      () => json(sample),
    ],
  })
  expect((await followScan(TOKEN, deps)).kind).toBe('done')
  expect(waits).toEqual([7000, 3000, 11000])
})

test('a running scan polls every two seconds; an expired link and a failed scan end at once', async () => {
  const running = api({ '/api/scans/status': [() => json(status('running')), () => json(status('failed'))], '/api/scans/result': [] })
  expect((await followScan(TOKEN, running.deps)).kind).toBe('failed')
  expect(running.waits).toEqual([POLL_MS])
  const gone = api({ '/api/scans/status': [() => json({ error: 'no scan at this link' }, 404)], '/api/scans/result': [] })
  expect(await followScan(TOKEN, gone.deps)).toEqual({ kind: 'gone', error: 'no scan at this link' })
})
