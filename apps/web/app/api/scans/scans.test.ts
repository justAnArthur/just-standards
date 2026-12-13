// The scan endpoints over HTTP: a private URL refused with 400 before anything starts; a result served as exactly the
// v1 contract, privately, by its link's token alone, sent in a header so it is in no request path or log.
import { afterAll, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import sample from 'just-standards/contract/sample-result.json' with { type: 'json' }

process.env.DATABASE_URL = 'pglite://memory'
const { withEnv } = await import('../../../src/env/index.ts')
const restore = withEnv({ SCAN_LIMIT_SECRET: 'a-test-secret-that-is-long-enough-1234', STANDARDS_PRIVATE_HOSTS: undefined, NODE_ENV: 'test' })
afterAll(() => restore())

const { db, schema } = await import('../../../src/db/index.ts')
const { env } = await import('../../../src/env/index.ts')
const { FakeExecutor } = await import('../../../src/execution/index.ts')
const { runScan, startScan } = await import('../../../src/scans/index.ts')
const { POST } = await import('./route.ts')
const { GET: status } = await import('./status/route.ts')
const { GET: result } = await import('./result/route.ts')

const post = (body: unknown) =>
  new Request('https://app.test/api/scans', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.5' },
    body: JSON.stringify(body),
  })
/** A request for a scan's `path` with its link's token, as the result page sends it: in a header, never the path. */
const get = (path: string, token?: string) => new Request(`https://app.test${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })

test('a private, loopback or metadata URL is refused with 400, and nothing is started or counted', async () => {
  for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:8080/', 'http://localhost/', 'http://10.1.2.3/']) {
    const response = await POST(post({ url }))
    expect(response.status).toBe(400)
    expect(((await response.json()) as { error: string }).error).toContain("can't be scanned")
  }
  const database = await db()
  expect(await database.select().from(schema.scanLimit)).toEqual([])
  expect(await database.select().from(schema.anonymousScan)).toEqual([])
})

test('a body over 8 KB is refused while it is read, even sent in chunks without a content-length', async () => {
  const chunk = new TextEncoder().encode(`{"url":"https://93.184.215.14/","pad":"${'x'.repeat(4096)}`)
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < 5; i++) controller.enqueue(chunk)
      controller.enqueue(new TextEncoder().encode('"}'))
      controller.close()
    },
  })
  const request = new Request('https://app.test/api/scans', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.7' },
    body,
    duplex: 'half',
  } as RequestInit)
  expect(request.headers.get('content-length')).toBeNull()
  expect((await POST(request)).status).toBe(413)
})

test('no URL is a 400', async () => {
  expect((await POST(post({}))).status).toBe(400)
})

test('a done scan: its status, then exactly the v1 contract, never cached; another link is a 404', async () => {
  const database = await db()
  const { token, id } = await startScan(database, { url: 'https://93.184.215.14/', headers: new Headers({ 'x-real-ip': '203.0.113.6' }) }, env())

  const pending = await result(get('/api/scans/result', token))
  expect(pending.status).toBe(202)
  expect(await pending.json()).toEqual({ state: 'queued' })

  await runScan(database, id, new FakeExecutor(0))
  const running = await status(get('/api/scans/status', token))
  expect(running.status).toBe(200)
  expect(await running.json()).toMatchObject({ state: 'done', url: 'https://93.184.215.14/' })

  const done = await result(get('/api/scans/result', token))
  expect(done.status).toBe(200)
  expect(done.headers.get('cache-control')).toBe('no-store')
  expect(done.headers.get('x-robots-tag')).toContain('noindex')
  // byte for byte the sample's shape and order, with this scan's URL and moment
  const text = await done.text()
  const body = JSON.parse(text) as typeof sample
  expect(text).toBe(JSON.stringify({ ...sample, url: body.url, checked_at: body.checked_at, standard: body.standard }))
  expect(body.url).toBe('https://93.184.215.14/')

  // without a token, or with it anywhere but the header, nothing
  expect((await result(get('/api/scans/result'))).status).toBe(404)
  expect((await result(get(`/api/scans/result?id=${token}`))).status).toBe(404)
  for (const other of ['B'.repeat(32), id, 'nope']) {
    expect((await result(get('/api/scans/result', other))).status).toBe(404)
    expect((await status(get('/api/scans/status', other))).status).toBe(404)
  }
})

test('a scan whose workflow does not start is refused with 503, and recorded and logged as lost', async () => {
  const lines: string[] = []
  const { info, error } = console
  console.info = (...args: unknown[]) => void lines.push(args.map(String).join(' '))
  console.error = () => undefined
  let response: Response
  try {
    // this test's process has no Workflow runtime: `start` refuses the workflow
    response = await POST(
      new Request('https://app.test/api/scans', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.50' },
        body: JSON.stringify({ url: 'https://1.0.0.1/' }),
      }),
    )
  } finally {
    Object.assign(console, { info, error })
  }
  expect(response.status).toBe(503)
  const database = await db()
  const [row] = await database.select().from(schema.anonymousScan).where(eq(schema.anonymousScan.host, '1.0.0.1'))
  expect(row).toMatchObject({ state: 'failed', outcome: 'lost', error: "the scan couldn't start" })
  const finished = lines.filter(line => line.includes('"anonymous_scan.finished"'))
  expect(finished.map(line => JSON.parse(line) as unknown)).toEqual([
    { event: 'anonymous_scan.finished', scan: row!.id.slice(0, 12), outcome: 'lost', ms: null, exit: null },
  ])
  expect(finished.join(' ')).not.toContain('1.0.0.1')
})
