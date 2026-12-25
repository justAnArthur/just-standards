import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCheck } from './index.ts'
import { canLaunch, closeBrowser } from '../web/index.ts'
import { setEnv } from '../../env/index.ts'
import { type Asset, type Business, Check, type LoadedItem } from '../../workspace/index.ts'

// A page that refuses the checker (401, 403, 429, a firewall's challenge) was never read: it is couldn't measure
// (`error`), never not met. Two sites: one refuses everything, the other only one page of its sample.
setDefaultTimeout(60_000)
const html = (body: string) =>
  new Response(`<!doctype html><html lang="en"><head><title>Page</title></head><body>${body}</body></html>`, { headers: { 'content-type': 'text/html' } })

const walled = Bun.serve({ port: 0, fetch: () => new Response('Access denied', { status: 403, headers: { 'content-type': 'text/html' } }) })
const partly = Bun.serve({
  port: 0,
  fetch(request) {
    const { origin, pathname } = new URL(request.url)
    if (pathname === '/robots.txt') return new Response(`Sitemap: ${origin}/sitemap.xml`)
    if (pathname === '/sitemap.xml') return new Response(`<urlset>${['/', '/a', '/b'].map(p => `<url><loc>${origin}${p}</loc></url>`).join('')}</urlset>`)
    if (pathname === '/b') return new Response('Access denied', { status: 403, headers: { 'content-type': 'text/html' } })
    if (pathname === '/c') return new Response('Unauthorized', { status: 401 })
    if (pathname === '/gone') return new Response('gone', { status: 404 })
    return html(`<h1>${pathname}</h1><a id="refusing" href="/b">b</a><a id="missing" href="/gone">gone</a>`)
  },
})
afterAll(async () => {
  walled.stop(true)
  partly.stop(true)
  await closeBrowser()
})

const asset = (server: { port?: number }): Asset => ({ id: 'site', kind: 'website', url: `http://localhost:${server.port}` })
const business = { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as Business
const run = (check: unknown, a: Asset) => runCheck({ business, asset: a, item: { check: Check.parse(check) } as LoadedItem })
const quick = () => setEnv({ STANDARDS_RETRY_MS: '10', STANDARDS_SITE_GAP_MS: '0' })

describe('http', () => {
  test("a refused page is couldn't measure, not a missing header", async () => {
    const restore = quick()
    try {
      const outcome = await run({ kind: 'http', requests: [{ path: '/', expect: [{ header: 'x-content-type-options', equals: 'nosniff' }] }] }, asset(walled))
      expect(outcome).toMatchObject({ state: 'error', reason: 'refused' })
      expect(outcome.evidence).toContain('answered 403: the host refused the checker')
    } finally {
      restore()
    }
  })

  test('an item that asks for that very status still gets it judged', async () => {
    const outcome = await run({ kind: 'http', requests: [{ path: '/c', expect: [{ status: 401 }] }] }, asset(partly))
    expect(outcome.state).toBe('pass')
  })

  test("a link that refuses the checker is couldn't measure; one that is missing is not met", async () => {
    const restore = quick()
    try {
      const follow = (id: string) => ({ kind: 'http', requests: [{ path: '/', expect: [{ select: `a#${id}`, attr: 'href', follow: { status: 200 } }] }] })
      const refused = await run(follow('refusing'), asset(partly))
      expect(refused).toMatchObject({ state: 'error', reason: 'refused' })
      expect(refused.evidence).toContain('answered 403: the host refused the checker')
      expect((await run(follow('missing'), asset(partly))).state).toBe('fail')
    } finally {
      restore()
    }
  })
})

describe('crawl', () => {
  test("a refused home page is couldn't measure", async () => {
    const restore = quick()
    try {
      const outcome = await run({ kind: 'crawl', pages: 3, expect: [{ select: 'h1' }] }, asset(walled))
      expect(outcome).toMatchObject({ state: 'error', reason: 'refused' })
      expect(outcome.evidence).toContain('answered 403: the host refused the checker')
    } finally {
      restore()
    }
  })

  test('a page the sitemap lists that refuses the checker is named and fails nothing, and the rest alone is no pass', async () => {
    const restore = quick()
    try {
      const outcome = await run({ kind: 'crawl', pages: 3, expect: [{ select: 'h1' }] }, asset(partly))
      expect(outcome).toMatchObject({ state: 'error', reason: 'refused' })
      expect(outcome.evidence).toContain('/b (403) refused the checker, not read')
    } finally {
      restore()
    }
  })
})

describe('refusals', () => {
  test('left out, it stays out: existing checks parse as before', () => {
    expect(Check.parse({ kind: 'browser', pages: ['/'], expect: [{ console: {} }] })).not.toHaveProperty('refusals')
  })
  test('judge needs a script and takes no expect', () => {
    const issues = (check: unknown) => Check.safeParse(check).error?.issues.map(issue => issue.message) ?? []
    expect(issues({ kind: 'browser', refusals: 'judge' })).toEqual(['refusals: judge needs a script to judge the refused visits'])
    expect(issues({ kind: 'browser', refusals: 'judge', script: 'check.ts', expect: [{ console: {} }] })).toEqual([
      "refusals: judge takes no expect: it would judge a refusal's page as the site's",
    ])
    expect(issues({ kind: 'browser', refusals: 'judge', script: 'check.ts' })).toEqual([])
  })
})

describe('browser', async () => {
  const available = await canLaunch()
  if (!available) console.warn('refused.test.ts: browser tests skipped, no Chromium could be launched')

  test.skipIf(!available)("a refused page is couldn't measure, not an accessibility failure", async () => {
    const restore = quick()
    try {
      const outcome = await run({ kind: 'browser', pages: ['/'], expect: [{ console: {} }] }, asset(walled))
      expect(outcome).toMatchObject({ state: 'error', reason: 'refused' })
      expect(outcome.evidence).toContain('/ answered 403: the host refused the checker')
    } finally {
      restore()
    }
  })

  test.skipIf(!available)('a refused page of several leaves the sample and is named; a missing one still fails', async () => {
    const restore = quick()
    try {
      const outcome = await run({ kind: 'browser', pages: ['/', '/b'], expect: [{ console: {} }] }, asset(partly))
      expect(outcome.state).toBe('pass')
      expect(outcome.evidence).toContain('/b (403) refused the checker, not read')
      const missing = await run({ kind: 'browser', pages: ['/', '/gone'], expect: [{ console: {} }] }, asset(partly))
      expect(missing.state).toBe('fail')
    } finally {
      restore()
    }
  })

  test.skipIf(!available)('refusals: judge hands the refused visit to the script, for an item about the refusal itself', async () => {
    const restore = quick()
    const dir = await mkdtemp(join(tmpdir(), 'refusals-'))
    try {
      await writeFile(
        join(dir, 'judge.ts'),
        "export default async visits => ({ state: 'fail', evidence: visits.map(v => `${new URL(v.url).pathname} ${v.status}`).join() })",
      )
      const check = Check.parse({ kind: 'browser', pages: ['/'], refusals: 'judge', script: 'judge.ts' })
      const outcome = await runCheck({ business, asset: asset(walled), item: { check, dir } as LoadedItem })
      expect(outcome).toMatchObject({ state: 'fail', evidence: '/ 403' })
    } finally {
      restore()
      await rm(dir, { recursive: true, force: true })
    }
  })
})

test("a crawl that read no HTML page is couldn't measure, never met", async () => {
  const json = Bun.serve({ port: 0, fetch: () => Response.json({ ok: true }) })
  try {
    const check = Check.parse({ kind: 'crawl', expect: [{ select: 'title' }] })
    const item = { key: 'house/titles', id: 'titles', check } as unknown as LoadedItem
    const outcome = await runCheck({ business: {} as Business, asset: { id: 'site', kind: 'website', url: `http://localhost:${json.port}/` } as Asset, item })
    expect(outcome).toMatchObject({ state: 'error', reason: 'unavailable', evidence: expect.stringContaining('no HTML page to check') })
  } finally {
    json.stop(true)
  }
})
