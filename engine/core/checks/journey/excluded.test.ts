// A walk with hosts to leave alone: nothing is asked of them, and neither the run's record nor the model is told which they are.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../../env/index.ts'
import { excludeHosts } from '../../guard/index.ts'
import { canLaunch, closeBrowser } from '../index.ts'
import { html, testSite } from './fixtures/harness.ts'
import { errand, scripted, stuck } from './fixtures/script.ts'
import { walk } from './run.ts'

const LISTED = '127.0.0.1'
const site: ReturnType<typeof testSite> = testSite({
  '/prices': () => html(`<h1>Prices</h1><p>Ask us.</p><script src="http://${LISTED}:${site.server.port}/widget.js"></script>`),
  '/robots.txt': () => new Response(''),
})
let dir = ''
let restore = () => {}
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-walk-excluded-'))
  restore = setEnv({ STANDARDS_PRIVATE_HOSTS: `localhost,${LISTED}` })
  await closeBrowser()
  excludeHosts([LISTED])
})
afterAll(async () => {
  excludeHosts([])
  restore()
  await site.stop()
  await rm(dir, { recursive: true, force: true })
})

test.skipIf(!(await canLaunch()))(
  'what such a host was to give is unread, and the record doesn’t name it',
  async () => {
    const run = await walk(new URL('/prices', site.base), errand('price', 'Find a price.'), scripted([stuck]), { run: 1, dir })
    expect(site.served.some(line => line.includes('widget'))).toBe(false)
    expect(run.record.refusedRequests).toEqual([])
    expect(run.gated).toBe(true)
    expect(JSON.stringify(run)).not.toContain(LISTED)
  },
  60_000,
)
