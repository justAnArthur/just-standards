import { afterAll, expect, test } from 'bun:test'
import { githubOutcome } from '../../fixtures/gh.ts'

// the live site, on the IPv6 loopback: the check turns down localhost and 127.0.0.1 as placeholders, not a real host
const live = Bun.serve({ hostname: '::', port: 0, fetch: () => new Response('<html><title>Acme</title></html>', { headers: { 'content-type': 'text/html' } }) })
afterAll(() => live.stop(true))

const outcome = (homepageUrl: string | null, isPrivate = false) => githubOutcome(import.meta.dir, { homepageUrl, isPrivate })

test('a live homepage passes; a private repo is held to it only once public', async () => {
  expect(await outcome(`http://[::1]:${live.port}/`)).toMatchObject({ state: 'pass' })
  expect((await outcome(null, true)).state).toBe('pass')
})

test('no homepage fails', async () => {
  expect((await outcome(null)).state).toBe('fail')
})

test('junk: a placeholder domain, a local address or the repo itself fails', async () => {
  for (const url of ['https://example.com', 'http://localhost:3000', 'https://github.com/acme/widgets', 'https://www.example.org/docs'])
    expect([url, (await outcome(url)).evidence]).toEqual([url, expect.stringContaining('matches')])
})
