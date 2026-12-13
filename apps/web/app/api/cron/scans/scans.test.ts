// The anonymous scans' daily cleanup over HTTP: only with CRON_SECRET; it logs yesterday's counts before it deletes.
import { afterAll, expect, test } from 'bun:test'

process.env.DATABASE_URL = 'pglite://memory'
const { withEnv } = await import('../../../../src/env/index.ts')
const restore = withEnv({ CRON_SECRET: 'a-cron-secret-that-is-long-enough-1234' })
afterAll(() => restore())

const { GET } = await import('./route.ts')

const get = (authorization?: string) => new Request('https://app.test/api/cron/scans', { headers: authorization ? { authorization } : {} })

test('without the cron secret nothing runs', async () => {
  expect((await GET(get())).status).toBe(401)
  expect((await GET(get('Bearer wrong'))).status).toBe(401)
})

test("with it, the cleanup counts the days' scans and logs yesterday's in one line", async () => {
  const lines: string[] = []
  const { info } = console
  console.info = (...args: unknown[]) => void lines.push(args.map(String).join(' '))
  let response: Response
  try {
    response = await GET(get('Bearer a-cron-secret-that-is-long-enough-1234'))
  } finally {
    console.info = info
  }
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ deleted: 0, stopped: 0, settled: 0, summarized: 0 })
  const days = lines.filter(line => line.includes('"anonymous_scan.day"')).map(line => JSON.parse(line) as Record<string, unknown>)
  expect(days).toHaveLength(1)
  expect(days[0]).toMatchObject({ day: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), timed_out: 0 })
})
