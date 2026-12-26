// A walk with hosts to leave alone: nothing is asked of them, and neither the run's record nor the model is told which they are.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../../env/index.ts'
import { excludeHosts, LEFT_ALONE } from '../../guard/index.ts'
import { canLaunch, closeBrowser } from '../index.ts'
import { html, testSite } from './fixtures/harness.ts'
import { click, errand, scripted, stuck } from './fixtures/script.ts'
import type { Model } from './model.ts'
import { verdictOf } from './proof.ts'
import { type Run, walk } from './run.ts'

const LISTED = 'localhost'
const site: ReturnType<typeof testSite> = testSite({
  '/prices': () => html(`<h1>Prices</h1><p>Ask us.</p><script src="http://${LISTED}:${site.server.port}/widget.js"></script>`),
  '/partners': () => html(`<h1>Partners</h1><a href="http://${LISTED}:${site.server.port}/shop">Shop</a> <a href="/away">Away</a>`),
  '/away': () => Response.redirect(`http://${LISTED}:${site.server.port}/shop`, 302),
  '/later': () => html('<h1>Cars</h1><button id=b>Show prices</button><p id=p></p><script src="/to/app.js"></script>'),
  '/framed': () => html('<h1>Prices</h1><iframe title="Prices" width=600 height=300 src="/to/inner"></iframe>'),
  '/to/app.js': () => Response.redirect(`http://${LISTED}:${site.server.port}/app.js`, 302),
  '/to/inner': () => Response.redirect(`http://${LISTED}:${site.server.port}/inner`, 302),
  '/app.js': () => new Response('b.onclick = () => (p.textContent = "Price 10 EUR")', { headers: { 'content-type': 'text/javascript' } }),
  '/inner': () => html('<p>Price 10 EUR</p>'),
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

test.skipIf(!(await canLaunch()))(
  'a script or a frame that is led there by a redirect is missed as one asked for there is: no finding, and no word of it',
  async () => {
    excludeHosts([LISTED])
    const later = (run: 1 | 2) =>
      walk(at('/later'), errand('price', 'Find a price.'), scripted([click('Show prices', 'button'), stuck]), { run, dir: join(dir, 'later') })
    const runs: [Run, Run] = [await later(1), await later(2)]
    expect(runs.map(({ gated }) => gated)).toEqual([true, true])
    expect(verdictOf('price', runs)).toMatchObject({ state: 'unclear', reason: 'request_refused' })

    let read = ''
    const model: Model = {
      name: 'reads',
      next: async step => {
        read = JSON.stringify(step)
        return { action: { tool: 'stuck', why: 'no price' }, usage: { inputTokens: 1, outputTokens: 1, usd: 0 } }
      },
    }
    const framed = await walk(at('/framed'), errand('price', 'Find a price.'), model, { run: 1, dir: join(dir, 'framed') })
    expect(framed.gated).toBe(true)
    expect(read).toContain('Prices')
    for (const said of [LEFT_ALONE, LISTED, 'leave alone']) expect(read + JSON.stringify(framed)).not.toContain(said)
    expect(site.served.some(line => /GET \/(app\.js|inner)/.test(line))).toBe(false)
  },
  60_000,
)
