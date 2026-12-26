// A walk with hosts to leave alone: nothing is asked of them, and neither the run's record nor the model is told which they are.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../../env/index.ts'
import { excludeHosts } from '../../guard/index.ts'
import { canLaunch, closeBrowser } from '../index.ts'
import { html, testSite } from './fixtures/harness.ts'
import { click, errand, scripted, stuck } from './fixtures/script.ts'
import { walk } from './run.ts'

const LISTED = 'localhost'
const site: ReturnType<typeof testSite> = testSite({
  '/prices': () => html(`<h1>Prices</h1><p>Ask us.</p><script src="http://${LISTED}:${site.server.port}/widget.js"></script>`),
  '/partners': () => html(`<h1>Partners</h1><a href="http://${LISTED}:${site.server.port}/shop">Shop</a> <a href="/away">Away</a>`),
  '/away': () => Response.redirect(`http://${LISTED}:${site.server.port}/shop`, 302),
  '/robots.txt': () => new Response(''),
})
const at = (path: string) => new URL(path, `http://127.0.0.1:${site.server.port}`)
let dir = ''
let restore = () => {}
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'standards-walk-excluded-'))
  restore = setEnv({ STANDARDS_PRIVATE_HOSTS: `127.0.0.1,${LISTED}` })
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
    const run = await walk(at('/prices'), errand('price', 'Find a price.'), scripted([stuck]), { run: 1, dir })
    expect(site.served.some(line => line.includes('widget'))).toBe(false)
    expect(run.record.refusedRequests).toEqual([])
    expect(run.gated).toBe(true)
    expect(JSON.stringify(run)).not.toContain(LISTED)
  },
  60_000,
)

test.skipIf(!(await canLaunch()))(
  'a link that leads to one is a link to another host, as it is without a list',
  async () => {
    const walked = async (list: string[], folder: string) => {
      excludeHosts(list)
      const { record } = await walk(at('/partners'), errand('price', 'Find a price.'), scripted([click('Shop'), click('Away'), stuck]), {
        run: 1,
        dir: join(dir, folder),
      })
      return { steps: record.steps.map(({ kind, outcome, target }) => ({ kind, outcome, target: target?.name })), refused: record.refusedRequests }
    }
    const without = await walked([], 'without')
    expect(without.steps.filter(({ outcome }) => outcome.kind === 'refused')).toEqual([
      { kind: 'click', outcome: { kind: 'refused', by: 'guard', rule: 'other-host' }, target: 'Shop' },
      { kind: 'click', outcome: { kind: 'refused', by: 'network', rule: 'other-host' }, target: 'Away' },
    ])
    expect(await walked([LISTED], 'with')).toEqual(without)
  },
  60_000,
)
