// What a scan has to itself: identical reads shared between its checks, a browser lane beside the others, quiet for its
// timings and a time limit. `standards check` has none of it.
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../env/index.ts'
import { browserAvailable, checkItem } from 'just-standards/sdk/testing/browser'
import { loopback } from 'just-standards/sdk/testing/loopback'
import { type Asset, BUNDLED_PACKS, type Business, loadPacks, type Result } from '../workspace/index.ts'
import { dailyBudget, noBudget } from './budget.ts'
import { checkCell } from './cells.ts'
import { checkedSite, get, getPage, timed } from './expect.ts'
import { inScan, ScanRun } from './scan-run.ts'
import { scan, scanItems } from './scan.ts'
import { crawl } from './web/index.ts'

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
const refuse = (seconds: number) => new Response('slow down', { status: 429, headers: { 'retry-after': `${seconds}`, 'content-type': 'text/plain' } })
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

/** One bundled item, as a scan's only one. */
const bundled = async (key: string) => {
  const [id] = key.split('/') as [string]
  const pack = (await loadPacks([BUNDLED_PACKS])).get(id)!
  return new Map([[id, { ...pack, entries: pack.entries.filter(item => item.key === key) }]])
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

describe('checks that ask twice, or ask for a control', () => {
  test('security/csp meets a site whose nonce is new on every response, and not one whose nonce stays', async () => {
    let nonce = () => crypto.randomUUID().replaceAll('-', '')
    const strict = () => {
      const value = nonce()
      const body = `<!doctype html><html lang="en"><head><title>Acme</title></head><body><h1>Cars</h1><script nonce="${value}">1</script></body></html>`
      return new Response(body, {
        headers: { ...HTML.headers, 'content-security-policy': `script-src 'nonce-${value}' 'strict-dynamic'; object-src 'none'; base-uri 'none'` },
      })
    }
    routes = { '/': strict }
    const packs = await bundled('security/csp')
    const fresh = await scan(url, { packs, ...free })
    expect(fresh.results[0]).toMatchObject({ state: 'pass', evidence: expect.stringContaining('with a fresh nonce per response') })
    nonce = () => 'c2FtZQ'
    expect((await scan(url, { packs, ...free })).results[0]).toMatchObject({ state: 'fail', evidence: expect.stringContaining('same on a second request') })
  })

  const REFUSAL = new Response('no', { status: 403 })
  const BLOCK = new Response('no', { status: 403, headers: { 'cf-mitigated': 'block' } })
  test.each([
    ['content/not-found', REFUSAL, 'the host refuses the checker on every URL'],
    ['ai-visibility/ai-crawlers', REFUSAL, 'answered 403 to a plain request'],
    ['security/exposed-files', BLOCK, "the host's firewall answered 403"],
  ])('%s asks whether the host refuses the checker now, whatever it answered earlier in the scan', async (key, refusal, said) => {
    let open = true
    routes = new Proxy({}, { get: () => () => (open ? page() : refusal.clone()) })
    const outcome = await inScan(new ScanRun({ url }), async () => {
      await (await get(url)).text()
      open = false
      return checkItem(key, url)
    })
    expect(outcome).toMatchObject({ state: 'error', evidence: expect.stringContaining(said) })
  })
})

describe('lanes', () => {
  test.skipIf(!hasBrowser)(
    "a browser item runs while the others do: it doesn't wait for them, nor they for it",
    async () => {
      // each of 8 plain items asks until a browser has come, or gives up after 8 s
      let visited = false
      routes = {
        '/': request => {
          visited ||= /Chrome/.test(request.headers.get('user-agent') ?? '')
          return page()
        },
        '/visited': () => new Response(String(visited)),
      }
      const script = `for (const until = Date.now() + 8000; Date.now() < until; await Bun.sleep(100))
    if ((await (await get(at('/visited'), { cache: 'no-store' })).text()) === 'true') return pass('a browser came')
  return pass('no browser came')`
      const waiting = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`w${i}`, { script }]))
      const packs = await packOf({ ...waiting, seen: { check: '{ kind: browser, pages: [/], viewport: mobile, expect: [{ console: {} }] }' } })
      const { results } = await scan(url, { packs, ...free })
      expect(results.filter(result => result.item !== 'made/seen').map(result => result.evidence)).toEqual(Array(8).fill('a browser came'))
      expect(byItem(results).seen!.state).toBe('pass')
    },
    60_000,
  )

  test('a timing waits for the pages that are loading, and holds the next ones back until its check ends', async () => {
    const run = new ScanRun({ url })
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

  test('a site whose scanned page refuses on after the waits is asked no more: every check left is refused', async () => {
    const all = () => refuse(1)
    routes = { '/': all, ...Object.fromEntries(CRAWLED.map(path => [path, all])) }
    const home = { script: 'return pass((await get(ctx.asset.url)).status)' }
    const { results } = await scan(url, { packs: await packOf({ a: home, ...plain(8) }), ...free, maxSeconds: 60 })
    for (const result of results.filter(result => result.item !== 'made/a')) expect(result).toMatchObject({ state: 'error', reason: 'refused' })
    // a few waits for the first ones, not one for every item
    expect(asked.length).toBeLessThan(20)
  }, 70_000)

  test("a scanned page that wants a longer wait than the scan has is asked once more, then nothing is; what isn't asked is no answer", async () => {
    routes = { '/': () => refuse(3600) }
    // each takes an error for something about the site, as checks do
    const swallows = (state: string) => ({
      script: `return get(at('/about')).then(response => pass(response.status), () => ({ state: '${state}', evidence: 'no answer' }))`,
    })
    const packs = await packOf({
      a: { script: 'return pass((await get(ctx.asset.url)).status)' },
      b: swallows('pass'),
      c: swallows('fail'),
      d: swallows('na'),
      e: swallows('manual'),
    })
    const run = new ScanRun({ url, endsAt: performance.now() + 20_000 })
    const [first, ...rest] = scanItems(packs)
    const check = (item: typeof first) =>
      inScan(run, () => checkCell(business, { asset, item: item! }, undefined, { ai: { model: 'none', budget: free.budget } }))
    // the site's own answer, and the one more ask
    expect(await check(first)).toMatchObject({ state: 'pass', evidence: '429' })
    expect(times('GET /')).toBe(2)
    for (const item of rest)
      expect(await check(item)).toMatchObject({ state: 'error', reason: 'refused', evidence: expect.stringContaining("/about wasn't asked for again") })
    expect(asked).toHaveLength(2)
  }, 30_000)

  test('a check kept from asking keeps the reason it gave itself', async () => {
    routes = { '/p0': () => refuse(3600) }
    const gives = (reason: string) => ({ script: `await get(at('/p0')).catch(() => {})\n  return { state: 'error', evidence: 'none'${reason} }` })
    const packs = await packOf({ a: gives(", reason: 'budget'"), b: gives('') })
    const run = new ScanRun({ url, endsAt: performance.now() + 20_000 })
    const states = await inScan(run, async () => {
      checkedSite(url)
      await (await get(`${url}/p0`)).body?.cancel()
      return Promise.all(scanItems(packs).map(item => checkCell(business, { asset, item })))
    })
    expect(states.map(({ reason }) => reason)).toEqual(['budget', 'refused'])
  })

  test('a wait is in vain once, however many requests waited for it; after two such waits a file is no longer waited for', async () => {
    const { backoff } = new ScanRun({ url, endsAt: performance.now() + 600_000 })
    const asks = new Headers({ 'retry-after': '0.02' })
    const round = async () => {
      const waits = Array.from({ length: 4 }, () => backoff.wait(asks, false))
      await backoff.over()
      for (const wait of waits) if (wait) backoff.waited(wait, true)
      return waits.filter(Boolean).length
    }
    expect([await round(), await round(), await round()]).toEqual([4, 4, 0])
    // a page is waited for still, and one answer after a wait clears it for files
    const wait = backoff.wait(asks, true)!
    backoff.waited(wait, false)
    expect(backoff.wait(asks, false)).toBeDefined()
  })

  test('a Retry-After that proves too short is doubled, as far as the time for waiting goes', async () => {
    const started = performance.now()
    routes = { '/p0': () => (performance.now() - started < 2300 ? refuse(1) : page()) }
    const { results } = await scan(url, { packs: await packOf(plain(1)), ...free, maxSeconds: 60 })
    expect(statesOf(results)).toEqual({ r0: 'pass' })
    expect(times('GET /p0')).toBe(3)

    // 3 s for waiting in all: the third ask comes as late as they allow, not never
    const { backoff } = new ScanRun({ url, endsAt: performance.now() + 9_000 })
    const asks = new Headers({ 'retry-after': '2' })
    const left = performance.now() + 3000
    const wait = backoff.wait(asks, true, 1)!
    expect(Math.abs(wait.until - left)).toBeLessThan(100)
    expect(backoff.wait(new Headers({ 'retry-after': '5' }), true)).toBeUndefined()
  }, 30_000)

  test("a crawl says how many pages weren't asked for", async () => {
    routes = {
      '/robots.txt': () => new Response(`Sitemap: ${url}/sitemap.xml`),
      '/sitemap.xml': () => new Response(`<urlset>${['/p0', '/p1', '/p2'].map(path => `<url><loc>${url}${path}</loc></url>`).join('')}</urlset>`),
      '/p0': () => refuse(3600),
      '/p1': () => refuse(3600),
    }
    const [item] = scanItems(await packOf({ crawled: { check: '{ kind: crawl, pages: 10, expect: [{ select: h1 }] }' } }))
    const run = new ScanRun({ url, endsAt: performance.now() + 20_000 })
    const result = await inScan(run, async () => {
      checkedSite(url)
      for (const path of ['/p0', '/p1']) await (await get(url + path)).body?.cancel()
      return checkCell(business, { asset, item: item! })
    })
    // no pass rests on the pages that were read
    expect([result.state, result.reason]).toEqual(['error', 'refused'])
    expect(result.evidence).toBe(
      "not every page could be read: 2 pages (the home page, 1 from the sitemap); 2 pages weren't asked for: the site had answered 429",
    )
  })

  test('a check of the crawl passes on no part of it: pages answered 429 are named, and what fails without them fails', async () => {
    const titled = (title: string) => () =>
      new Response(`<!doctype html><html lang="en"><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`, {
        headers: { 'content-type': 'text/html' },
      })
    const checked = async (limited: string[], others: typeof routes = {}) => {
      routes = {
        '/robots.txt': () => new Response(`Sitemap: ${url}/sitemap.xml`),
        '/sitemap.xml': () => new Response(`<urlset>${['/p0', '/p1', '/p2'].map(path => `<url><loc>${url}${path}</loc></url>`).join('')}</urlset>`),
        '/': titled('Car hire in Bratislava from Acme'),
        ...Object.fromEntries(['/p0', '/p1', '/p2'].map((path, i) => [path, titled(`Car number ${i + 1} for hire in Bratislava`)])),
        ...others,
        ...Object.fromEntries(limited.map(path => [path, () => refuse(0)])),
      }
      const item = [...(await bundled('seo/titles')).values()].flatMap(pack => pack.entries)[0]!
      // a run of its own: a crawl is read once a run
      return inScan(new ScanRun({ url, endsAt: performance.now() + 20_000 }), () => {
        checkedSite(url)
        return checkCell(business, { asset, item })
      })
    }
    expect((await checked([])).state).toBe('pass')
    const limited = await checked(['/p0', '/p2'])
    expect([limited.state, limited.reason]).toEqual(['error', 'refused'])
    expect(limited.evidence).toContain('turned the checker away from /p0 and 1 more pages (429 or a challenge)')
    const untitled = () =>
      new Response('<!doctype html><html lang="en"><head></head><body><h1>Cars</h1></body></html>', { headers: { 'content-type': 'text/html' } })
    expect((await checked(['/p0'], { '/p1': untitled })).state).toBe('fail')

    // pages the sitemap lists are for everybody: one that stays shut or broken is missing from the measure
    const answers = (status: number) => () => new Response('no', { status, headers: { 'content-type': 'text/html' } })
    for (const [status, reason] of [
      [403, 'refused'],
      [500, 'unavailable'],
    ] as const) {
      const unread = await checked([], { '/p1': answers(status) })
      expect([unread.state, unread.reason]).toEqual(['error', reason])
      expect(unread.evidence).toContain(`not read: /p1 (${status})`)
    }
    // a login found by a link is no page of the site's content: named, unless most of the crawl is like it
    const linking =
      (...paths: string[]) =>
      () =>
        new Response(
          `<!doctype html><html lang="en"><head><title>Car hire in Bratislava from Acme</title></head><body><h1>Cars</h1>${paths.map(path => `<a href="${path}">x</a>`).join('')}</body></html>`,
          { headers: { 'content-type': 'text/html' } },
        )
    const login = await checked([], { '/': linking('/account'), '/account': answers(401) })
    expect(login.state).toBe('pass')
    expect(login.evidence).toContain('not read: /account (401)')
    const shut = Array.from({ length: 5 }, (_, i) => `/shut${i}`)
    const most = await checked([], { '/': linking(...shut), ...Object.fromEntries(shut.map(path => [path, answers(403)])) })
    expect([most.state, most.reason]).toEqual(['error', 'refused'])
  }, 60_000)

  describe('a page that answers 500 or 403, or nothing, is asked for once more before it counts as unread', () => {
    const titles = async (others: typeof routes, run = new ScanRun({ url, endsAt: performance.now() + 20_000 }), retryMs = '10') => {
      const titled = (title: string) => () =>
        new Response(`<!doctype html><html lang="en"><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`, HTML)
      const paths = Array.from({ length: 6 }, (_, i) => `/p${i}`)
      routes = {
        '/robots.txt': () => new Response(`Sitemap: ${url}/sitemap.xml`),
        '/sitemap.xml': () => new Response(`<urlset>${paths.map(path => `<url><loc>${url}${path}</loc></url>`).join('')}</urlset>`),
        '/': titled('Car hire in Bratislava from Acme'),
        ...Object.fromEntries(paths.map((path, i) => [path, titled(`Car number ${i + 1} for hire in Bratislava`)])),
      }
      const good = { ...routes }
      for (const [path, answer] of Object.entries(others)) routes[path] = async (request, nth) => (await answer(request, nth)) ?? good[path]!(request, nth)
      asked = []
      const restore = setEnv({ STANDARDS_RETRY_MS: retryMs })
      const item = [...(await bundled('seo/titles')).values()].flatMap(pack => pack.entries)[0]!
      try {
        return await inScan(run, () => {
          checkedSite(url)
          return checkCell(business, { asset, item })
        })
      } finally {
        restore()
      }
    }
    const once = (status: number) => (_: Request, nth: number) => (nth === 1 ? new Response('no', { status }) : undefined) as Response
    const always = (status: number) => () => new Response('no', { status })

    test('once is no reason: the second answer counts, the home page’s too', async () => {
      for (const status of [500, 403]) expect([status, (await titles({ '/p1': once(status) })).state]).toEqual([status, 'pass'])
      expect(times('GET /p1')).toBe(2)
      expect((await titles({ '/': once(503) })).state).toBe('pass')
    })

    test('twice is: the page is named, and the evidence claims no more than that', async () => {
      const result = await titles({ '/p1': always(500) })
      expect([result.state, result.reason]).toEqual(['error', 'unavailable'])
      expect(result.evidence).toStartWith('not every page could be read: ')
      expect(result.evidence).toContain('not read: /p1 (500)')
      expect(times('GET /p1')).toBe(2)
    })

    test('a login, a missing page and a limit are answers already: none of them is asked for again for this', async () => {
      await titles({ '/p1': always(401), '/p2': always(404) })
      expect([times('GET /p1'), times('GET /p2')]).toEqual([1, 1])
    })

    test("a site that refuses every page isn't asked for all of them twice", async () => {
      await titles(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`/p${i}`, always(403)])))
      const pages = asked.filter(entry => /^GET \/p\d$/.test(entry)).length
      expect(pages).toBeGreaterThan(6)
      expect(pages).toBeLessThanOrEqual(9)
    })

    const everyPage = (answer: (nth: number) => Response) =>
      Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`/p${i}`, (_: Request, nth: number) => answer(nth)]))
    const pagesAsked = () => asked.filter(entry => /^GET \/p\d$/.test(entry)).length

    test('any second answer that is no page counts as in vain, and a limit or a challenge ends the asking', async () => {
      const seconds: [string, () => Response, number][] = [
        ['404', () => new Response('no', { status: 404 }), 9],
        ['401', () => new Response('no', { status: 401 }), 9],
        // the limit itself may be asked about again, as anywhere
        ['429', () => refuse(3600), 7],
        ['challenge', () => new Response('no', { status: 403, headers: { 'x-vercel-mitigated': 'challenge' } }), 8],
      ]
      for (const [name, second, most] of seconds) {
        await titles(everyPage(nth => (nth === 1 ? new Response('no', { status: 403 }) : second())))
        expect([name, pagesAsked()]).toEqual([name, most])
      }
    })

    test("a page that hangs isn't asked for again, nor is any after one that hangs the second time", async () => {
      const real = AbortSignal.timeout.bind(AbortSignal)
      const short = spyOn(AbortSignal, 'timeout').mockImplementation(ms => real(ms === 20_000 ? 300 : ms))
      const hangs = () => new Promise<Response>(resolve => setTimeout(() => resolve(new Response('late')), 900))
      try {
        const result = await titles({ '/p1': hangs, '/p2': hangs })
        expect([result.state, times('GET /p1'), times('GET /p2')]).toEqual(['error', 1, 1])
        await titles({
          ...everyPage(() => new Response('no', { status: 500 })),
          '/p0': (_, nth) => (nth === 1 ? new Response('no', { status: 500 }) : hangs()),
        })
        expect(pagesAsked()).toBe(7)
      } finally {
        short.mockRestore()
      }
    })

    test("a 503's Retry-After is waited for; one longer than there is time for, and the page isn't asked for sooner", async () => {
      const at: number[] = []
      const busy = (seconds: number) => (_: Request, nth: number) => {
        at.push(performance.now())
        return nth === 1 ? new Response('busy', { status: 503, headers: { 'retry-after': `${seconds}` } }) : undefined
      }
      const others = (seconds: number) => ({ '/p1': busy(seconds) as unknown as (typeof routes)[string] })
      expect((await titles(others(1))).state).toBe('pass')
      expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(990)
      // a sixth of the scan's 20 s may go to asking again
      for (const seconds of [10, 3600]) {
        expect([seconds, (await titles(others(seconds))).state]).toEqual([seconds, 'error'])
        expect(times('GET /p1')).toBe(1)
      }
    })

    test('pages that answer slowly cost no more than a small share of the scan, the first time asked or the second', async () => {
      const slow =
        (ms: number, status = 504) =>
        () =>
          Bun.sleep(ms).then(() => new Response('late', { status }))
      const four = (answer: (nth: number) => ReturnType<(typeof routes)[string]>) =>
        Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`/p${i}`, (_: Request, nth: number) => answer(nth)]))
      const scanned = async (others: typeof routes, seconds: number) => {
        const started = performance.now()
        const { state } = await titles(others, new ScanRun({ url, endsAt: started + seconds * 1000 }))
        return { state, seconds: (performance.now() - started) / 1000, asked: pagesAsked() }
      }
      // 1.4 s in a scan of 7 s, as 14 s in one of 70 s: asked again one by one, they would take 5.6 s more
      const first = await scanned(
        four(() => slow(1400)()),
        7,
      )
      expect(first).toMatchObject({ state: 'error', asked: 6 })
      expect(first.seconds).toBeLessThan(3)
      // quick to fail, then slow: the first second ask is left when its time is up, and no other is made
      const second = await scanned(
        four(nth => (nth === 1 ? new Response('no', { status: 500 }) : slow(4000)())),
        6,
      )
      expect(second).toMatchObject({ state: 'error', asked: 7 })
      expect(second.seconds).toBeLessThan(2)
    }, 20_000)

    test('the pause before asking again leaves time to ask, in a short scan too', async () => {
      // the longest pause there is: one and a half times STANDARDS_RETRY_MS, more than the sixth of 12 s there is for all of it
      const random = spyOn(Math, 'random').mockReturnValue(0.999)
      try {
        const result = await titles({ '/p1': once(500) }, new ScanRun({ url, endsAt: performance.now() + 12_000 }), '3000')
        expect([result.state, times('GET /p1')]).toEqual(['pass', 2])
        // a wait the site asks for that would leave hardly any: not asked sooner, nor too late to hear the answer
        const busy = (_: Request, nth: number) => (nth === 1 ? new Response('busy', { status: 503, headers: { 'retry-after': '2' } }) : undefined) as Response
        await titles({ '/p1': busy }, new ScanRun({ url, endsAt: performance.now() + 14_000 }))
        expect(times('GET /p1')).toBe(1)
        // a first answer that took two thirds of the time there is: the pause leaves as much again
        const slowly = async (_: Request, nth: number) => {
          if (nth > 1) return undefined as unknown as Response
          await Bun.sleep(1300)
          return new Response('no', { status: 500 })
        }
        const slow = await titles({ '/p1': slowly }, new ScanRun({ url, endsAt: performance.now() + 12_000 }), '3000')
        expect([slow.state, times('GET /p1')]).toEqual(['pass', 2])
      } finally {
        random.mockRestore()
      }
    }, 20_000)

    test('a good second answer is the one the other checks get, and is asked for no more', async () => {
      const run = new ScanRun({ url, endsAt: performance.now() + 20_000 })
      expect((await titles({ '/p1': once(500) }, run)).state).toBe('pass')
      const answer = await inScan(run, () => get(`${url}/p1`))
      expect([answer.status, await answer.text(), times('GET /p1')]).toEqual([200, expect.stringContaining('Car number 2'), 2])
    }, 20_000)

    test('a request given up while the site asks for a pause ends at once; the pause goes on for the others', async () => {
      routes = { '/busy': (_, nth) => (nth === 1 ? refuse(2) : page()), '/other': () => page() }
      asked = []
      const given = new AbortController()
      const run = new ScanRun({ url })
      const since = performance.now()
      const after = <T>(work: Promise<T>) => work.then(value => ({ value, ms: performance.now() - since }))
      const [mine, other] = await inScan(run, async () => {
        checkedSite(url)
        const mine = get(`${url}/busy`, { signal: given.signal }).then(
          () => ({ said: 'an answer', ms: performance.now() - since }),
          (error: Error) => ({ said: error.message, ms: performance.now() - since }),
        )
        await Bun.sleep(150)
        const other = after(get(`${url}/other`))
        given.abort(new Error('given up'))
        return Promise.all([mine, other])
      })
      expect([mine.said, mine.ms < 1000, times('GET /busy')]).toEqual(['given up', true, 1])
      expect([other.value.status, other.ms > 1800]).toEqual([200, true])
    }, 20_000)

    test('a request given up while the scanned page is asked whether the site refuses everything ends at once', async () => {
      // refused for longer than any wait: the page itself is then asked once more, which hangs here
      routes = { '/': (_, nth) => (nth === 1 ? refuse(3600) : never()) }
      asked = []
      const given = new AbortController()
      setTimeout(() => given.abort(new Error('given up')), 150)
      const since = performance.now()
      const asking = inScan(new ScanRun({ url: `${url}/` }), () => {
        checkedSite(url)
        return get(`${url}/`, { signal: given.signal })
      })
      await expect(asking).rejects.toThrow('given up')
      expect([performance.now() - since < 1000, times('GET /') >= 2]).toEqual([true, true])
    }, 20_000)

    test('a request given up in its wait says so, even when the site was closed to the checker meanwhile', async () => {
      const run = new ScanRun({ url: `${url}/` })
      const given = new AbortController()
      // in the wait: the scanned page is found refused for good, and the caller gives up
      const over = spyOn(run.backoff, 'over').mockImplementationOnce(async () => {
        run.backoff.refuse('requests', `GET ${url}/`, { url: `${url}/`, headers: new Headers(), page: true, asked: 2 })
        await run.backoff.confirm('requests', async () => true)
        given.abort(new Error('given up'))
      })
      try {
        const asking = inScan(run, () => {
          checkedSite(url)
          return get(`${url}/p0`, { signal: given.signal })
        })
        await expect(asking).rejects.toThrow('given up')
        expect(run.backoff.withholds('requests', `GET ${url}/p0`)).toBe(true)
      } finally {
        over.mockRestore()
      }
    })

    test('a check that waits for the answer to an ask that is given up asks for itself', async () => {
      routes = { '/slow': (_, nth) => (nth === 1 ? never() : page()) }
      asked = []
      const given = new AbortController()
      setTimeout(() => given.abort(new Error('given up')), 100)
      const [mine, others] = await inScan(new ScanRun({ url }), () => Promise.allSettled([getPage(`${url}/slow`, given.signal), get(`${url}/slow`)]))
      expect(mine).toMatchObject({ status: 'rejected', reason: { message: 'given up' } })
      expect([others, times('GET /slow')]).toEqual([expect.objectContaining({ status: 'fulfilled' }), 2])
    }, 20_000)

    test('a second ask that is given up is ended, so it holds no turn at the site', async () => {
      const ended = Promise.withResolvers<number>()
      const started = performance.now()
      const hangs = (request: Request, nth: number) => {
        if (nth === 1) return new Response('no', { status: 500 })
        request.signal.addEventListener('abort', () => ended.resolve(performance.now() - started))
        return never()
      }
      await titles({ '/p1': hangs }, new ScanRun({ url, endsAt: performance.now() + 6000 }))
      expect(await Promise.race([ended.promise, Bun.sleep(3000).then(() => Infinity)])).toBeLessThan(2500)
    }, 20_000)

    test('without a limit, the waits for Retry-After are capped together, not one by one', async () => {
      const now = performance.now.bind(performance)
      const real = Bun.sleep
      let waited = 0
      // half a minute passes at once
      const sleep = spyOn(Bun, 'sleep').mockImplementation(ms => (ms === 30_000 ? ((waited += ms), Promise.resolve()) : real(ms)))
      const clock = spyOn(performance, 'now').mockImplementation(() => now() + waited)
      const html = (body: string) => new Response(`<!doctype html><html><head><title>x</title></head><body>${body}</body></html>`, HTML)
      const busy = () => new Response('busy', { status: 503, headers: { 'retry-after': '30' } })
      // each page shows the next once it was asked twice
      routes = {
        '/': (_, nth) => (nth === 1 ? busy() : html('<a href="/l1">x</a>')),
        '/l1': (_, nth) => (nth === 1 ? busy() : html('<a href="/l2">x</a>')),
        '/l2': (_, nth) => (nth === 1 ? busy() : html('<a href="/l3">x</a>')),
        '/l3': (_, nth) => (nth === 1 ? busy() : html('')),
      }
      try {
        await crawl(`${url}/`, 10)
        expect(waited).toBe(30_000)
        expect([times('GET /'), times('GET /l1')]).toEqual([2, 1])
      } finally {
        sleep.mockRestore()
        clock.mockRestore()
      }
    })

    test("a scan out of time doesn't ask again", async () => {
      const time = new AbortController()
      const run = new ScanRun({ url, endsAt: performance.now() + 20_000, signal: time.signal } as ConstructorParameters<typeof ScanRun>[0])
      await titles(
        {
          '/p1': () => {
            time.abort()
            return new Response('no', { status: 500 })
          },
        },
        run,
      ).catch(() => undefined)
      expect(times('GET /p1')).toBe(1)
    })
  })

  test("what a check finds nothing of on the pages it could read isn't n/a while others weren't read", async () => {
    const paths = Array.from({ length: 11 }, (_, i) => `/p${i}`)
    routes = {
      '/robots.txt': () => new Response(`Sitemap: ${url}/sitemap.xml`),
      '/sitemap.xml': () => new Response(`<urlset>${paths.map(path => `<url><loc>${url}${path}</loc></url>`).join('')}</urlset>`),
      '/': () => page('<h1>Cars</h1>'),
      ...Object.fromEntries(paths.map(path => [path, () => refuse(0)])),
    }
    const item = [...(await bundled('seo/internal-links')).values()].flatMap(pack => pack.entries)[0]!
    const result = await inScan(new ScanRun({ url, endsAt: performance.now() + 20_000 }), () => {
      checkedSite(url)
      return checkCell(business, { asset, item })
    })
    expect([result.state, result.reason]).toEqual(['error', 'refused'])
    expect(result.evidence).toContain('no internal links on 1 pages')
  }, 30_000)

  describe('seo/internal-links', () => {
    const links = async (hrefs: string[], limited: string[], others: typeof routes = {}) => {
      routes = {
        '/shut': () => new Response('sign in', { status: 401 }),
        '/': () => page(hrefs.map(href => `<a href="${href}">Cars ${href}</a>`).join(' ')),
        '/missing': () => new Response('not found', { status: 404 }),
        '/standards-check-missing-page-7f3a': () => new Response('not found', { status: 404 }),
        ...Object.fromEntries(limited.map(path => [path, () => refuse(3600)])),
        ...others,
      }
      return inScan(new ScanRun({ url, endsAt: performance.now() + 20_000 }), async () => {
        checkedSite(url)
        // refused before the check comes to it, so it isn't asked for again
        for (const path of limited) for (const method of ['HEAD', 'GET']) await (await get(url + path, { method })).body?.cancel()
        const before = asked.length
        const item = [...(await bundled('seo/internal-links')).values()].flatMap(pack => pack.entries)[0]!
        const result = await checkCell(business, { asset, item })
        for (const path of limited) expect(asked.slice(before)).not.toContain(`GET ${path}`)
        return result
      })
    }

    test("a link the site didn't let it ask for is rate-limited, and hides no broken one", async () => {
      const broken = await links(['/p0', '/p1', '/missing'], ['/p0'])
      expect(broken.state).toBe('fail')
      expect(broken.evidence).toContain('/missing → 404 (on /)')
      expect(broken.evidence).toContain('1 rate-limited (429) and not judged')
    })

    test('one link that stays rate-limited, or all but one, is no pass: it may be the broken one', async () => {
      for (const limited of [['/p0'], Array.from({ length: 29 }, (_, i) => `/p${i}`)]) {
        const result = await links([...limited, '/p29'], limited)
        expect([result.state, result.reason]).toEqual(['error', 'refused'])
        expect(result.evidence).toContain(`${limited.length} rate-limited (429) and not judged`)
      }
      expect((await links(['/p0', '/p1'], [])).state).toBe('pass')
    })

    test('with every link rate-limited or gated none was judged', async () => {
      expect(await links(['/p0'], ['/p0'])).toMatchObject({ state: 'error', reason: 'refused' })
      expect(await links(['/p0', '/shut'], ['/p0'])).toMatchObject({ state: 'error', reason: 'refused' })
    })

    test("without an answer for a page that doesn't exist a soft 404 can't be told from a link that works", async () => {
      const missing = '/standards-check-missing-page-7f3a'
      const unread = await links(['/p1'], [missing])
      expect([unread.state, unread.reason]).toEqual(['error', 'refused'])
      expect(unread.evidence).toContain("the request for a page that doesn't exist")
      // sent, and answered 429
      expect(await links(['/p1'], [], { [missing]: () => refuse(3600) })).toMatchObject({ state: 'error', reason: 'refused' })
      // a broken link is broken all the same
      const broken = await links(['/p1', '/missing'], [missing])
      expect(broken.state).toBe('fail')
      expect(broken.evidence).toContain("soft 404s isn't known")
    })
  })

  test("seo/robots doesn't take a robots.txt that wasn't asked for as one that isn't there", async () => {
    routes = { '/': () => refuse(3600) }
    const item = [...(await bundled('seo/robots')).values()].flatMap(pack => pack.entries)[0]!
    const result = await inScan(new ScanRun({ url, endsAt: performance.now() + 20_000 }), async () => {
      checkedSite(url)
      await get(url)
      return checkCell(business, { asset, item })
    })
    expect(result).toMatchObject({ state: 'error', reason: 'refused' })
    expect(times('GET /robots.txt')).toBe(0)
  })

  test.skipIf(!hasBrowser)(
    'a site that refuses the browser alone is still read by plain requests, and the browser asks no more',
    async () => {
      routes = { '/': request => (/Chrome/.test(request.headers.get('user-agent') ?? '') ? refuse(3600) : page()) }
      const packs = await packOf({
        home: { check: '{ kind: http, requests: [{ path: /, expect: [{ select: h1 }] }] }' },
        ...plain(4),
        t1: look('/'),
        t2: look('/', 'desktop'),
        t3: look('/fleet'),
      })
      const { results } = await scan(url, { packs, ...free, maxSeconds: 40 })
      const { t1, t2, t3, ...rest } = statesOf(results)
      expect([t1, t2]).toEqual(['error refused', 'error refused'])
      expect(['pass', 'error refused']).toContain(t3!)
      expect(new Set(Object.values(rest))).toEqual(new Set(['pass']))
    },
    60_000,
  )

  /** Items that read `/p0`… each with a plain request. */
  const plain = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`r${i}`, { check: `{ kind: http, requests: [{ path: /p${i}, expect: [{ select: h1 }] }] }` }]))
  /** A browser item that doesn't mind a file that failed to load. */
  const look = (path: string, viewport = 'mobile') => ({
    check: `{ kind: browser, pages: [${path}], viewport: ${viewport}, expect: [{ axe: { rules: [image-alt] } }] }`,
  })
  const statesOf = (results: Result[]) =>
    Object.fromEntries(results.map(({ item, state, reason }) => [item.replace('made/', ''), reason ? `${state} ${reason}` : state]))

  test.skipIf(!hasBrowser)(
    'one file that asks for an hour is left alone: the rest of the site is read',
    async () => {
      const withScript = () => page('<h1>Cars</h1><script src="/limited.js"></script>')
      routes = { '/': withScript, '/fleet': withScript, '/limited.js': () => refuse(3600) }
      const { results } = await scan(url, { packs: await packOf({ ...plain(5), t1: look('/'), t2: look('/fleet') }), ...free, maxSeconds: 60 })
      expect(new Set(Object.values(statesOf(results)))).toEqual(new Set(['pass']))
      // nor is a page loaded again for it
      expect([times('GET /fleet'), times('GET /limited.js')]).toEqual([1, 2])
    },
    70_000,
  )

  test.skipIf(!hasBrowser)(
    'a file that answers 429 again after its wait has no more pages loaded again for it',
    async () => {
      const PAGES = ['/one', '/two', '/three', '/four', '/five']
      const withScript = () => page('<h1>Cars</h1><script src="/limited.js"></script>')
      routes = { ...Object.fromEntries(PAGES.map(path => [path, withScript])), '/limited.js': () => refuse(1) }
      const { results } = await scan(url, { packs: await packOf(Object.fromEntries(PAGES.map((path, i) => [`t${i}`, look(path)]))), ...free, maxSeconds: 90 })
      expect(new Set(Object.values(statesOf(results)))).toEqual(new Set(['pass']))
      // two pages may load at once when the first 429 comes: each once more, and no other
      expect(PAGES.reduce((sum, path) => sum + times(`GET ${path}`), 0)).toBeLessThanOrEqual(PAGES.length + 2)
    },
    100_000,
  )

  test("a 429 of another host the site redirects to is that host's", async () => {
    const other = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => refuse(3600) })
    try {
      routes = { '/p0': () => Response.redirect(`http://127.0.0.1:${other.port}/`, 302) }
      const { results } = await scan(url, { packs: await packOf(plain(8)), ...free, maxSeconds: 5 })
      const { r0, ...rest } = statesOf(results)
      expect(r0).not.toBe('pass')
      expect(new Set(Object.values(rest))).toEqual(new Set(['pass']))
    } finally {
      other.stop(true)
    }
  }, 30_000)

  test('one page that refuses for an hour is refused alone; a crawler shut out by name shuts out nobody else', async () => {
    const byName = (request: Request) => (request.headers.get('user-agent') === 'GPTBot' ? refuse(3600) : page())
    routes = { '/p0': () => refuse(3600), '/': byName }
    const bot = { script: "return pass((await get(at('/'), { headers: { 'user-agent': 'GPTBot' } })).status)" }
    const home = { check: '{ kind: http, requests: [{ path: /, expect: [{ select: h1 }] }] }' }
    const { results } = await scan(url, { packs: await packOf({ bot, home, ...plain(6) }), ...free, maxSeconds: 30 })
    const { r0, ...rest } = statesOf(results)
    expect(r0).toBe('error refused')
    expect(new Set(Object.values(rest))).toEqual(new Set(['pass']))
    expect(byItem(results).bot!.evidence).toBe('429')
  }, 40_000)

  test("a site that answers 200 and 429 in turn can't hold the scan: its waits have an allowance", async () => {
    let n = 0
    routes = { '/turn': () => (++n % 2 ? page() : refuse(1)) }
    // one read after another, so every second one is turned away: 40 s of waits if each were waited for
    const script = `const said = []
  for (let i = 0; i < 40; i++) said.push((await get(at('/turn?' + i))).status)
  return pass(said.filter(status => status === 200).length + ' read')`
    const summary = await scan(url, { packs: await packOf({ a: { script } }), ...free, maxSeconds: 15 })
    expect(summary.unfinished).toEqual([])
    // the first ones after their waits, then every second one
    expect(parseInt(summary.results[0]!.evidence)).toBeGreaterThan(20)
  }, 40_000)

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

/** What reads the images, or the time they take: the rest of a scan must not notice that they are limited. */
const READS_IMAGES = new Set([
  'content/broken-images',
  'content/no-console-errors',
  'performance/image-dimensions',
  'performance/lcp-image',
  'performance/modern-images',
  'performance/page-weight',
  'performance/ttfb',
])

test.skipIf(!hasBrowser)(
  'a full scan of a healthy site whose images are limited gives what it gives without the limit, with a Retry-After and without',
  async () => {
    const picture = Uint8Array.fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
    const IMAGES = Array.from({ length: 6 }, (_, i) => `/img/${i}`)
    const PATHS = ['/', '/about', '/fleet', '/contact', '/prices']
    const view = (path: string) =>
      page(
        `<nav>${PATHS.map(to => `<a href="${to}">Page ${to}</a>`).join(' ')}</nav><main><h1>Cars ${path}</h1><p>Book a car from ${path} in a minute, pick it up in town and bring it back when you are done.</p>${IMAGES.map(src => `<img src="${src}" alt="A car" width="20" height="20">`).join('')}</main>`,
      )
    const site = (image: () => Response) => {
      routes = {
        ...Object.fromEntries(PATHS.map(path => [path, () => view(path)])),
        ...Object.fromEntries(IMAGES.map(path => [path, image])),
        '/robots.txt': () => new Response(`User-agent: *\nAllow: /\nSitemap: ${url}/sitemap.xml`, { headers: { 'content-type': 'text/plain' } }),
        '/sitemap.xml': () =>
          new Response(`<urlset>${PATHS.map(path => `<url><loc>${url}${path}</loc></url>`).join('')}</urlset>`, {
            headers: { 'content-type': 'application/xml' },
          }),
        '/nu': () => Response.json({ messages: [] }),
      }
      // the plain page answers any other path: here one that isn't there is
      const known = routes
      routes = new Proxy(known, { get: (_, path: string) => known[path] ?? (() => new Response('not found', { status: 404 })) })
    }
    const undo = setEnv({ STANDARDS_NU_URL: `${url}/nu`, STANDARDS_NU_GAP_MS: '0' })
    const statesWith = async (image: () => Response) => {
      site(image)
      const { results } = await scan(url, free)
      return Object.fromEntries(
        results.filter(result => !READS_IMAGES.has(result.item)).map(({ item, state, reason }) => [item, reason ? `${state} ${reason}` : state]),
      )
    }
    try {
      const healthy = await statesWith(() => new Response(picture, { headers: { 'content-type': 'image/png' } }))
      expect(Object.values(healthy).filter(state => state === 'pass').length).toBeGreaterThan(30)
      expect(await statesWith(() => refuse(3600))).toEqual(healthy)
      expect(await statesWith(() => new Response('slow down', { status: 429 }))).toEqual(healthy)
    } finally {
      undo()
    }
  },
  400_000,
)

describe('a time limit', () => {
  const HANGS = { script: "return pass((await get(at('/hangs?' + ctx.item.id))).status)" }

  test("what hasn't finished couldn't be measured, nothing new starts, and the whole result comes", async () => {
    routes = { '/hangs': never }
    const hanging = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`h${i}`, HANGS]))
    const packs = await packOf({
      // asks for nothing, so no slow machine keeps it from ending in time
      done: { script: "return pass('done')" },
      ...hanging,
      ...(hasBrowser ? { tab: { check: '{ kind: browser, pages: [/hangs], viewport: mobile, expect: [{ console: {} }] }' } } : {}),
    })
    const landed: Result[] = []
    const started = performance.now()
    const summary = await scan(url, { packs, ...free, maxSeconds: 3, onResult: result => landed.push(result) })
    // well under the 20 s a request hangs, however busy the machine
    expect(performance.now() - started).toBeLessThan(15_000)

    const { done, ...rest } = byItem(summary.results)
    expect(done!.state).toBe('pass')
    for (const result of Object.values(rest))
      expect(result).toMatchObject({ state: 'error', reason: 'time', evidence: "the scan's time ran out before this check finished" })
    expect(landed).toEqual(summary.results)
    expect(summary.results).toHaveLength(scanItems(packs).length)
    expect(summary.unfinished.sort()).toEqual(
      Object.keys(rest)
        .map(id => `made/${id}`)
        .sort(),
    )
    expect(summary.tally).toMatchObject({ met: 1, of: 1, error: Object.keys(rest).length })
    const before = asked.length
    await Bun.sleep(500)
    expect(asked).toHaveLength(before)
  }, 30_000)

  test('a check that ignores the limit holds nothing up', async () => {
    const packs = await packOf({ deaf: { script: 'await new Promise(() => {})' } })
    const started = performance.now()
    const summary = await scan(url, { packs, ...free, maxSeconds: 0.3 })
    expect(performance.now() - started).toBeLessThan(15_000)
    expect(summary.unfinished).toEqual(['made/deaf'])
  }, 20_000)

  test('a judge stopped at the limit is killed if it must be, and its whole share is charged and said: what it spent is unknown', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'standards-judge-'))
    dirs.push(dir)
    await Bun.write(
      join(dir, 'claude'),
      `#!/bin/sh\n[ "$1" = --version ] && echo '2.1.299 (Claude Code)' && exit\ntrap '' TERM\necho $$ > "${dir}/pid"\nwhile :; do sleep 1; done\n`,
    )
    await chmod(join(dir, 'claude'), 0o755)
    const undo = setEnv({ STANDARDS_CLAUDE_BIN: join(dir, 'claude') })
    try {
      const packs = await packOf({ judged: { script: "return ai({ kind: 'ai', model: 'haiku', prompt: 'Judge.', pages: ['/'] }, ctx)", model: true } })
      const summary = await scan(url, { packs, budget: dailyBudget({ usd: 1, ledger: join(dir, 'ledger'), callUsd: 0.02 }), maxSeconds: 3 })
      expect(summary.unfinished).toEqual(['made/judged'])
      expect(summary.results[0]).toMatchObject({ reason: 'time', uncounted_usd: 0.02 })
      expect(summary.results[0]).not.toHaveProperty('cost_usd')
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
    // beyond what a timer holds it would fire at once
    await expect(scan(url, { packs, maxSeconds: 2 ** 31 / 1000 })).rejects.toThrow(RangeError)
  })

  test('a scan that fails leaves no timer behind to hold its process', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'standards-timer-'))
    dirs.push(dir)
    const fails = `import { scan } from '${join(import.meta.dir, 'index.ts')}'
import { loadPacks } from '${join(import.meta.dir, '../workspace/index.ts')}'
const onResult = () => { throw new Error('stop') }
await scan('${url}', { packs: await loadPacks([process.argv[2]]), maxSeconds: 40, onResult }).catch(error => console.log(error.message))
`
    await Bun.write(join(dir, 'fails.ts'), fails)
    await packOf({ a: { script: "return pass('done')" } })
    const started = performance.now()
    const proc = Bun.spawn(['bun', join(dir, 'fails.ts'), dirs.at(-1)!], {
      stdout: 'pipe',
      stderr: 'inherit',
      env: { ...process.env, STANDARDS_PRIVATE_HOSTS: '*' },
    })
    expect(await new Response(proc.stdout).text()).toContain('stop')
    await proc.exited
    expect(performance.now() - started).toBeLessThan(25_000)
  }, 60_000)
})

describe('how the site answered', () => {
  const slowly = async () => {
    await Bun.sleep(300)
    return page()
  }

  test('each request to the site is timed from when it was sent to its headers, and each page load to its load event', async () => {
    routes = { '/': slowly, '/slow': slowly }
    const packs = await packOf({
      a: { script: "return pass((await get(at('/slow?a'))).status)" },
      b: { script: "return pass((await get(at('/slow?b'))).status)" },
      ...(hasBrowser ? { tab: { check: '{ kind: browser, pages: [/slow], viewport: mobile, expect: [{ console: {} }] }' } } : {}),
    })
    const { site_timing } = await scan(url, { packs, ...free, maxSeconds: 60 })
    expect(site_timing.requests.answered).toBeGreaterThanOrEqual(2)
    expect(site_timing.requests.median_ms).toBeGreaterThanOrEqual(280)
    expect(site_timing.requests.timed_out).toBe(0)
    if (hasBrowser) {
      expect(site_timing.page_loads.loaded).toBeGreaterThanOrEqual(1)
      expect(site_timing.page_loads.median_ms).toBeGreaterThanOrEqual(280)
    }
    expect(site_timing.page_loads.timed_out).toBe(0)
  }, 60_000)

  test("a request the site doesn't answer in 20 s timed out: the site's slowness", async () => {
    routes = { '/never': never }
    const packs = await packOf({ wait: { script: "await get(at('/never')).catch(() => {})\n  return pass('asked')" } })
    const { site_timing } = await scan(url, { packs, ...free })
    expect(site_timing.requests.timed_out).toBe(1)
  }, 40_000)

  test('a site that closes every connection dropped each request and page load: it stopped answering', async () => {
    const closing = createServer(socket => socket.destroy()).listen(0, '127.0.0.1')
    await new Promise(resolve => closing.once('listening', resolve))
    const at = `http://localhost:${(closing.address() as AddressInfo).port}`
    try {
      const packs = await packOf({
        a: { script: "await get(at('/a')).catch(() => {})\n  return pass('asked')" },
        ...(hasBrowser ? { tab: { check: '{ kind: browser, pages: [/], viewport: mobile, expect: [{ console: {} }] }' } } : {}),
      })
      const { site_timing } = await scan(at, { packs, ...free, maxSeconds: 60 })
      expect(site_timing.requests.dropped).toBeGreaterThanOrEqual(1)
      expect(site_timing.requests.answered).toBe(0)
      expect(site_timing.requests.timed_out).toBe(0)
      if (hasBrowser) expect(site_timing.page_loads.dropped).toBeGreaterThanOrEqual(1)
    } finally {
      closing.close()
    }
  }, 60_000)

  test("what the scan's own time limit cut short timed nothing out: that is our limit, not the site", async () => {
    routes = { '/hangs': never }
    const packs = await packOf({
      a: { script: "return pass((await get(at('/hangs?a'))).status)" },
      ...(hasBrowser ? { tab: { check: '{ kind: browser, pages: [/hangs], viewport: mobile, expect: [{ console: {} }] }' } } : {}),
    })
    const { site_timing } = await scan(url, { packs, ...free, maxSeconds: 2 })
    expect(site_timing.requests).toMatchObject({ timed_out: 0, dropped: 0 })
    expect(site_timing.page_loads).toMatchObject({ timed_out: 0, dropped: 0 })
  }, 30_000)

  test('a scan that timed nothing has no medians, never a 0', async () => {
    const packs = await packOf({ done: { script: "return pass('done')" } })
    const { site_timing } = await scan(url, { packs, ...free, maxSeconds: 0 })
    expect(site_timing.requests).not.toHaveProperty('median_ms')
    expect(site_timing.page_loads).toEqual({ loaded: 0, timed_out: 0, dropped: 0 })
  })
})
