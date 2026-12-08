import { afterAll, expect, test } from 'bun:test'
import { checkedSite, get } from '../../core/checks/index.ts'
import { setEnv } from '../../core/env/index.ts'
import { loopback } from '../testing/loopback.ts'
import { challenged } from './firewall.ts'

const site = loopback({
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/limited') return new Response('slow down', { status: 429 })
    return new Response('challenge', { status: 403, headers: { 'x-vercel-mitigated': 'challenge' } })
  },
})
afterAll(() => site.stop(true))

test("a checked site's firewall that turns a second ask away too is reported as challenged after retry", async () => {
  const restore = setEnv({ STANDARDS_RETRY_MS: '10', STANDARDS_SITE_GAP_MS: '0' })
  checkedSite(`http://localhost:${site.port}/`)
  try {
    expect(challenged(await get(`http://localhost:${site.port}/`))).toBe(
      "the host's firewall answered 403 (x-vercel-mitigated: challenge) (challenged after retry) instead of the site, so the checker was treated as a bot and nothing was read",
    )
    expect(challenged(await get(`http://localhost:${site.port}/limited`))).toBe(
      'the host answered 429 (rate limited, challenged after retry) instead of the page',
    )
  } finally {
    restore()
  }
})

test('an answer that was not asked again is reported as it is', () => {
  expect(challenged(new Response('', { status: 429 }))).toBe('the host answered 429 (rate limited) instead of the page')
  expect(challenged(new Response('', { status: 200 }))).toBeUndefined()
})
