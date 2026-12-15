// What a scan has to itself: identical reads shared between its checks, a browser lane beside the others, quiet for its
// timings and a time limit. `standards check` has none of it.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { browserAvailable } from '../../sdk/testing/browser.ts'
import { loopback } from '../../sdk/testing/loopback.ts'
import { type Asset, type Business, loadPacks, type Result } from '../workspace/index.ts'
import { dailyBudget, noBudget } from './budget.ts'
import { checkCell } from './cells.ts'
import { timed } from './expect.ts'
import { inScan, ScanRun } from './scan-run.ts'
import { scan, scanItems } from './scan.ts'

const SDK = join(import.meta.dir, '../../sdk/index.ts')
const hasBrowser = await browserAvailable('scan lanes')

/** What the site was asked, in order: `GET /path`. */
let asked: string[] = []
const times = (request: string) => asked.filter(entry => entry === request).length
/** Answers by path, for one test; anything else is the plain page. */
let routes: Record<string, (request: Request, nth: number) => Response | Promise<Response>> = {}
const HTML = { headers: { 'content-type': 'text/html; charset=utf-8' } }
const page = (body = '<h1>Car hire in Bratislava</h1>') =>
  new Response(`<!doctype html><html lang="sk"><head><title>Acme</title></head><body>${body}</body></html>`, HTML)

const server = loopback({
  idleTimeout: 60,
  fetch(request) {
    const { pathname, search } = new URL(request.url)
    asked.push(`${request.method} ${pathname}${search}`)
    const nth = times(`${request.method} ${pathname}${search}`)
    return routes[pathname]?.(request, nth) ?? page()
  },
})
const url = `http://localhost:${server.port}`
const never = () => new Promise<Response>(() => {})

const dirs: string[] = []
const business: Business = { id: 'acme', name: 'Acme', assets: [], packs: ['made'], waivers: [] }
const asset: Asset = { id: 'site', kind: 'website', url }

/** A pack of anonymous items: each a check.ts body (`ctx.asset.url` is the site) or a whole `check:`. */
async function packOf(items: Record<string, { script?: string; check?: string; model?: boolean }>) {
  const dir = await mkdtemp(join(tmpdir(), 'standards-scan-run-'))
  dirs.push(dir)
  await Bun.write(join(dir, 'made/pack.yml'), `id: made\nversion: 1\ntitle: Made\nitems: [${Object.keys(items).join(', ')}]\n`)
  for (const [id, { script, check = '{ kind: script }', model }] of Object.entries(items)) {
    const folder = join(dir, 'made/items', id)
    await Bun.write(
      join(folder, 'item.yml'),
      `id: ${id}\nversion: 1\ntitle: Item ${id}\nwhy: For the scan.\napplies_to: [website]\ntags: [content]\nruns_on: anonymous\ncost: ${model ? 'model' : 'free'}\ncheck: ${check}\n`,
    )
    if (script)
      await Bun.write(
        join(folder, 'check.ts'),
        `import { ai, get, sitemapOf, sitemapPages, timed } from '${SDK}'\nexport default async (ctx) => {\n  const at = path => new URL(path, ctx.asset.url).href\n  const pass = evidence => ({ state: 'pass', evidence: String(evidence) })\n  ${script}\n}\n`,
      )
  }
  return loadPacks([dir])
}

const free = { budget: noBudget('none') }
const byItem = (results: Result[]) => Object.fromEntries(results.map(result => [result.item.replace('made/', ''), result]))

let restore = () => {}
beforeAll(() => {
  restore = setEnv({ STANDARDS_SITE_GAP_MS: '0', STANDARDS_RETRY_MS: '10' })
})
afterEach(() => {
  asked = []
  routes = {}
})
afterAll(async () => {
  restore()
  server.stop(true)
  await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true })))
})

const READ = { script: "const response = await get(at('/page'))\n  return pass(await response.text())" }

describe('sharing reads', () => {
  test('an identical read is sent once in a scan, and every check reads it', async () => {
    const packs = await packOf({ a: READ, b: READ, c: READ })
    const { results } = await scan(url, { packs, ...free })
    expect(results.map(result => result.evidence.includes('Car hire'))).toEqual([true, true, true])
    expect(times('GET /page')).toBe(1)
  })

  test('a read with other headers or another method, a timing and a fresh one each have their own request', async () => {
    const READS = [
      "get(at('/page'), { headers: { 'user-agent': 'one' } })",
      "get(at('/page'), { headers: { 'user-agent': 'two' } })",
      "get(at('/page'), { method: 'POST', body: 'x' })",
      "get(at('/page'), { cache: 'no-store' })",
      "timed(at('/page'))",
    ]
    const script = `for (const ask of [${READS.map(read => `() => ${read}`).join(', ')}]) await ask()\n  return pass('asked')`
    await scan(url, { packs: await packOf({ a: { script }, b: { script } }), ...free })
    // shared between the two: each user agent; each its own: the fresh read and the timing
    expect(times('GET /page')).toBe(2 + 2 * 2)
    expect(times('POST /page')).toBe(2)
  })

  test('a page read with and without following redirects is one request; a redirect is its own answer to each', async () => {
    routes = { '/old': () => Response.redirect(`${url}/new`, 301) }
    const script = `const said = []
  for (const path of ['/new', '/old']) for (const redirect of ['follow', 'manual']) {
    const response = await get(at(path), { redirect })
    said.push(response.status + ' ' + new URL(response.url).pathname)
  }
  return pass(said)`
    const { results } = await scan(url, { packs: await packOf({ a: { script } }), ...free })
    expect(results[0]!.evidence).toBe('200 /new,200 /new,200 /new,301 /old')
    // /new once for its own reads, and as where the followed /old led
    expect([times('GET /new'), times('GET /old')]).toEqual([2, 2])
  })

  test('a server error or a refusal is never the answer of the next check', async () => {
    routes = {
      '/busy': (_, nth) => (nth === 1 ? new Response('busy', { status: 503 }) : page()),
      '/shut': () => new Response('no', { status: 403, ...HTML }),
      // a firewall that turns the first ask away: asked again, as anywhere, and that answer is everybody's
      '/limited': (_, nth) => (nth === 1 ? new Response('slow down', { status: 429 }) : page()),
    }
    const script =
      "const statuses = []\n  for (const path of ['/busy', '/shut', '/limited']) statuses.push((await get(at(path))).status)\n  return pass(statuses)"
    const { results } = await scan(url, { packs: await packOf({ a: { script }, b: { script } }), ...free })
    expect(results.map(result => result.evidence).sort()).toEqual(['200,403,200', '503,403,200'])
    expect([times('GET /busy'), times('GET /shut'), times('GET /limited')]).toEqual([2, 2, 2])
  })

  test('a sitemap too long to share as an answer is still read once, and the crawl of it too', async () => {
    const listed = `${url}/listed`
    routes = {
      '/robots.txt': () => new Response(`Sitemap: ${url}/sitemap.xml`, { headers: { 'content-type': 'text/plain' } }),
      '/sitemap.xml': () =>
        new Response(`<urlset><url><loc>${listed}</loc></url><!--${'x'.repeat(5_100_000)}--></urlset>`, { headers: { 'content-type': 'application/xml' } }),
    }
    const script = 'return pass(await sitemapPages(await sitemapOf(ctx.asset.url)))'
    const { results } = await scan(url, { packs: await packOf({ a: { script }, b: { script }, c: { script } }), ...free })
    expect(results.map(result => result.evidence)).toEqual([listed, listed, listed])
    expect(times('GET /sitemap.xml')).toBe(1)
  })

  test('the next scan of the site in the same process reads it anew', async () => {
    const packs = await packOf({ a: READ, b: { script: "return pass('crawled')", check: '{ kind: crawl, pages: 1, expect: [{ select: h1 }] }' } })
    const first = await scan(url, { packs, ...free })
    expect(byItem(first.results).b!.state).toBe('pass')
    routes = { '/': () => page('<p>No heading any more</p>') }
    const second = await scan(url, { packs, ...free })
    expect(byItem(second.results).b!.state).toBe('fail')
    expect(times('GET /page')).toBe(2)
  })

  test("outside a scan (standards check, a preview's re-check) every read is a request, as before", async () => {
    routes = { '/robots.txt': () => new Response(`Sitemap: ${url}/sitemap.xml`), '/sitemap.xml': () => new Response('<urlset></urlset>') }
    const script = `${READ.script.replace('return pass(await response.text())', 'await response.text()')}\n  await sitemapPages(await sitemapOf(ctx.asset.url))\n  return pass('read')`
    const items = scanItems(await packOf({ a: { script }, b: { script } }))
    for (const item of items) expect((await checkCell(business, { asset, item })).state).toBe('pass')
    expect(asked).toEqual([...Array(2)].flatMap(() => ['GET /page', 'GET /robots.txt', 'GET /sitemap.xml']))
  })
})

describe('lanes', () => {
  test.skipIf(!hasBrowser)(
    "a browser item runs while the others do: it doesn't wait for them, nor they for it",
    async () => {
      // each of 8 plain items gets its answer only once a browser has asked for the home page, or gives up after 8 s
      const { promise: visited, resolve: visit } = Promise.withResolvers<string>()
      const opened = Promise.race([visited, Bun.sleep(8000).then(() => 'no browser came')])
      routes = {
        '/': request => {
          if (/Chrome/.test(request.headers.get('user-agent') ?? '')) visit('a browser came')
          return page()
        },
        '/wait': async () => new Response(await opened),
      }
      const waiting = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`w${i}`, { script: `return pass(await (await get(at('/wait?${i}'))).text())` }]))
      const packs = await packOf({ ...waiting, seen: { check: '{ kind: browser, pages: [/], viewport: mobile, expect: [{ console: {} }] }' } })
      const { results } = await scan(url, { packs, ...free })
      expect(results.filter(result => result.item !== 'made/seen').map(result => result.evidence)).toEqual(Array(8).fill('a browser came'))
      expect(byItem(results).seen!.state).toBe('pass')
    },
    60_000,
  )

  test('a timing waits for the pages that are loading, and holds the next ones back until its check ends', async () => {
    const run = new ScanRun()
    const log: string[] = []
    routes = { '/timed': () => (log.push('timed'), page()) }
    const load = async (name: string) => {
      const loaded = await run.quiet.load()
      log.push(`${name} loads`)
      await Bun.sleep(100)
      log.push(`${name} loaded`)
      loaded()
    }
    const first = load('first')
    const timing = inScan(run, async () => {
      for (let i = 0; i < 2; i++) await (await timed(`${url}/timed`)).response.body?.cancel()
      log.push('check ends')
    })
    await Bun.sleep(20)
    await Promise.all([first, timing, load('second')])
    expect(log).toEqual(['first loads', 'first loaded', 'timed', 'timed', 'check ends', 'second loads', 'second loaded'])
  })
})

describe('a site that limits its visitors', () => {
  const CRAWLED = Array.from({ length: 10 }, (_, i) => `/p${i}`)
  const readAll = (from: string) =>
    `for (const path of ${JSON.stringify(CRAWLED)}) if ((await get(at(path + '?${from}'))).status !== 200) throw new Error(path)\n  return pass('read')`
  const tab = (viewport: string, path: string) => ({ check: `{ kind: browser, pages: [${path}], viewport: ${viewport}, expect: [{ console: {} }] }` })
  const refuse = (seconds: number) => new Response('slow down', { status: 429, headers: { 'retry-after': `${seconds}`, 'content-type': 'text/plain' } })

  test.skipIf(!hasBrowser)(
    'a 429 holds both lanes back for its Retry-After, then the scan goes on: every item is measured',
    async () => {
      const MOST = 14
      const WAIT_MS = 1000
      let seen = 0
      let shutUntil = 0
      /** when each request came, and when the site shut */
      const came: number[] = []
      const shut: number[] = []
      const limited = (answer: () => Response) => () => {
        const now = performance.now()
        came.push(now)
        if (now < shutUntil) return refuse(1)
        if (++seen <= MOST) return answer()
        seen = 0
        shutUntil = now + WAIT_MS - 50
        shut.push(now)
        return refuse(1)
      }
      const withFiles = limited(() => page('<h1>Cars</h1><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css">'))
      const css = limited(() => new Response('h1 { color: black }', { headers: { 'content-type': 'text/css', 'cache-control': 'no-store' } }))
      routes = { ...Object.fromEntries(CRAWLED.map(path => [path, limited(page)])), '/': withFiles, '/fleet': withFiles, '/a.css': css, '/b.css': css }
      const packs = await packOf({
        a: { script: readAll('a') },
        b: { script: readAll('b') },
        t1: tab('mobile', '/'),
        t2: tab('desktop', '/'),
        t3: tab('mobile', '/fleet'),
        t4: tab('desktop', '/fleet'),
      })
      const { results } = await scan(url, { packs, ...free, maxSeconds: 60 })
      expect(results.map(({ item, state, evidence }) => [item, state, evidence]).filter(([, state]) => state !== 'pass')).toEqual([])
      expect(results).toHaveLength(6)
      expect(shut.length).toBeGreaterThan(0)
      // once the site shut, only what was already on its way still came
      for (const at of shut) expect(came.filter(time => time > at + 300 && time < at + WAIT_MS - 50)).toEqual([])
    },
    90_000,
  )

  test('a site that refuses on after the waits is asked no more: refused, as the site said', async () => {
    const all = () => refuse(1)
    routes = { '/': all, ...Object.fromEntries(CRAWLED.map(path => [path, all])) }
    const items = Object.fromEntries(CRAWLED.map((path, i) => [`r${i}`, { check: `{ kind: http, requests: [{ path: ${path}, expect: [{ select: h1 }] }] }` }]))
    const { results } = await scan(url, { packs: await packOf(items), ...free, maxSeconds: 40 })
    expect(new Set(results.map(result => `${result.state} ${result.reason}`))).toEqual(new Set(['error refused']))
    // a few waits for the first ones, not one for every item
    expect(asked.length).toBeLessThan(CRAWLED.length * 2)
  }, 50_000)

  test("a wait longer than the scan has isn't waited, nor asked through", async () => {
    const all = () => refuse(3600)
    routes = { '/': all, ...Object.fromEntries(CRAWLED.map(path => [path, all])) }
    const items = Object.fromEntries(CRAWLED.map((path, i) => [`r${i}`, { check: `{ kind: http, requests: [{ path: ${path}, expect: [{ select: h1 }] }] }` }]))
    const started = performance.now()
    const { results } = await scan(url, { packs: await packOf(items), ...free, maxSeconds: 20 })
    expect(performance.now() - started).toBeLessThan(5000)
    expect(new Set(results.map(result => result.reason))).toEqual(new Set(['refused']))
    expect(asked.length).toBeLessThanOrEqual(3)
  }, 30_000)

  test.skipIf(!hasBrowser)(
    'pages loading and requests share the site: never more than two at once, both lanes together',
    async () => {
      let open = 0
      let most = 0
      const slow = async () => {
        most = Math.max(most, ++open)
        await Bun.sleep(150)
        open--
        return page()
      }
      routes = { '/': slow, '/fleet': slow, ...Object.fromEntries(CRAWLED.map(path => [path, slow])) }
      await scan(url, {
        packs: await packOf({
          a: { script: readAll('a') },
          b: { script: readAll('b') },
          c: { script: readAll('c') },
          t1: tab('mobile', '/'),
          t2: tab('desktop', '/fleet'),
        }),
        ...free,
      })
      expect(most).toBe(2)
    },
    60_000,
  )
})

describe('a time limit', () => {
  const HANGS = { script: "return pass((await get(at('/hangs?' + ctx.item.id))).status)" }

  test("what hasn't finished couldn't be measured, nothing new starts, and the whole result comes", async () => {
    routes = { '/hangs': never }
    const hanging = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`h${i}`, HANGS]))
    const packs = await packOf({
      done: READ,
      ...hanging,
      ...(hasBrowser ? { tab: { check: '{ kind: browser, pages: [/hangs], viewport: mobile, expect: [{ console: {} }] }' } } : {}),
    })
    const landed: Result[] = []
    const started = performance.now()
    const summary = await scan(url, { packs, ...free, maxSeconds: 3, onResult: result => landed.push(result) })
    expect(performance.now() - started).toBeLessThan(6500)

    const { done, ...rest } = byItem(summary.results)
    expect(done!.state).toBe('pass')
    for (const result of Object.values(rest))
      expect(result).toMatchObject({ state: 'error', reason: 'error', evidence: "the scan's time ran out before this check finished" })
    expect(landed).toEqual(summary.results)
    expect(summary.results).toHaveLength(scanItems(packs).length)
    expect(summary.unfinished.sort()).toEqual(
      Object.keys(rest)
        .map(id => `made/${id}`)
        .sort(),
    )
    expect(summary.tally).toMatchObject({ met: 1, of: 1, error: Object.keys(rest).length })
    // the jurisdiction's home page was never read, or was: either way it didn't hold the result
    const before = asked.length
    await Bun.sleep(500)
    expect(asked).toHaveLength(before)
  }, 30_000)

  test('a check that ignores the limit holds nothing up', async () => {
    const packs = await packOf({ deaf: { script: 'await new Promise(() => {})' } })
    const started = performance.now()
    const summary = await scan(url, { packs, ...free, maxSeconds: 0.3 })
    expect(performance.now() - started).toBeLessThan(5500)
    expect(summary.unfinished).toEqual(['made/deaf'])
  }, 20_000)

  test('a judge stopped at the limit is ended and charged its whole share: what it spent is unknown', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'standards-judge-'))
    dirs.push(dir)
    await Bun.write(join(dir, 'claude'), `#!/bin/sh\n[ "$1" = --version ] && echo '2.1.299 (Claude Code)' && exit\necho $$ > "${dir}/pid"\nexec sleep 60\n`)
    await chmod(join(dir, 'claude'), 0o755)
    const undo = setEnv({ STANDARDS_CLAUDE_BIN: join(dir, 'claude') })
    try {
      const packs = await packOf({ judged: { script: "return ai({ kind: 'ai', model: 'haiku', prompt: 'Judge.', pages: ['/'] }, ctx)", model: true } })
      const summary = await scan(url, { packs, budget: dailyBudget({ usd: 1, ledger: join(dir, 'ledger'), callUsd: 0.02 }), maxSeconds: 3 })
      expect(summary.unfinished).toEqual(['made/judged'])
      // not paused: the budget had room
      expect(summary.paused).toEqual([])
      const day = new Date().toISOString().slice(0, 10)
      expect(JSON.parse(await Bun.file(join(dir, 'ledger', `${day}.jsonl`)).text()).usd).toBe(0.02)
      const pid = Number(await Bun.file(join(dir, 'pid')).text())
      expect(() => process.kill(pid, 0)).toThrow()
    } finally {
      undo()
    }
  }, 30_000)

  test('a scan that ends in time is the same with a limit, and one that is no number is refused', async () => {
    const packs = await packOf({ a: READ })
    const summary = await scan(url, { packs, ...free, maxSeconds: 30 })
    expect(summary).toMatchObject({ unfinished: [], tally: { met: 1, of: 1 } })
    expect(summary.jurisdiction?.seen.host).toBe('localhost')
    await expect(scan(url, { packs, maxSeconds: Number.NaN })).rejects.toThrow(RangeError)
  })
})
