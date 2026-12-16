// Why a check couldn't measure (`reason` on an `error` outcome), from each place one is produced: the host refusing the
// checker, a site that didn't serve the page, a prerequisite missing on the checker's side, and a check that failed.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCheck } from './index.ts'
import { get, sitesFault, whyUnanswered } from '../expect.ts'
import { canLaunch, closeBrowser, PrivateAddressError } from '../web/index.ts'
import { setEnv } from '../../env/index.ts'
import { type Asset, type Business, Check, type LoadedItem } from '../../workspace/index.ts'

const site = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/down') return new Response('oops', { status: 503 })
    if (pathname === '/challenge') return new Response('challenge', { status: 403, headers: { 'x-vercel-mitigated': 'challenge' } })
    if (pathname === '/loop') return new Response(null, { status: 302, headers: { location: '/loop' } })
    return new Response('<!doctype html><title>ok</title><h1>ok</h1>', { headers: { 'content-type': 'text/html' } })
  },
})
const down = Bun.serve({ port: 0, fetch: () => new Response('oops', { status: 503 }) })
// a port nothing listens on: no answer
const closed = Bun.serve({ port: 0, fetch: () => new Response('') })
const deadUrl = `http://localhost:${closed.port}`
closed.stop(true)
afterAll(async () => {
  site.stop(true)
  down.stop(true)
  await closeBrowser()
})

const business = { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as Business
const asset = (url?: string): Asset => ({ id: 'site', kind: 'website', ...(url ? { url } : {}) })
const run = (check: unknown, a: Asset, dir?: string) =>
  runCheck({ business, asset: a, item: { key: 'test/item', check: Check.parse(check), dir } as LoadedItem })
const header = (path: string) => ({ kind: 'http', requests: [{ path, expect: [{ header: 'x-content-type-options', equals: 'nosniff' }] }] })
const quick = () => setEnv({ STANDARDS_RETRY_MS: '10', STANDARDS_SITE_GAP_MS: '0' })

describe('http', () => {
  test('a firewall challenge is refused', async () => {
    const restore = quick()
    try {
      expect(await run(header('/challenge'), asset(`http://localhost:${site.port}`))).toMatchObject({ state: 'error', reason: 'refused' })
    } finally {
      restore()
    }
  })
  test('a server error and no answer are unavailable', async () => {
    expect(await run(header('/down'), asset(`http://localhost:${site.port}`))).toMatchObject({ state: 'error', reason: 'unavailable' })
    expect(await run(header('/'), asset(deadUrl))).toMatchObject({ state: 'error', reason: 'unavailable' })
  })
  test('an asset without a url is a prerequisite', async () => {
    expect(await run(header('/'), asset())).toMatchObject({ state: 'error', reason: 'prerequisite' })
  })
})

describe('crawl', () => {
  test('a home page that is down or not answering is unavailable', async () => {
    const crawl = { kind: 'crawl', pages: 1, expect: [{ select: 'h1' }] }
    const restore = quick()
    try {
      expect(await run(crawl, asset(`http://localhost:${down.port}`))).toMatchObject({ state: 'error', reason: 'unavailable' })
      expect(await run(crawl, asset(deadUrl))).toMatchObject({ state: 'error', reason: 'unavailable' })
      expect(await run(crawl, asset())).toMatchObject({ state: 'error', reason: 'prerequisite' })
    } finally {
      restore()
    }
  })
})

describe('browser', async () => {
  const available = await canLaunch()
  test.skipIf(!available)('a page that is down is unavailable; a check without expect or script is a prerequisite', async () => {
    expect(await run({ kind: 'browser', pages: ['/'], expect: [{ console: {} }] }, asset(`http://localhost:${down.port}`))).toMatchObject({
      state: 'error',
      reason: 'unavailable',
    })
    expect(await run({ kind: 'browser', pages: ['/'] }, asset(`http://localhost:${site.port}`))).toMatchObject({ state: 'error', reason: 'prerequisite' })
    // a page that never loaded, for a cause the engine can't tell (the site, the network, the browser): no reason
    const never = await run({ kind: 'browser', pages: ['/'], expect: [{ console: {} }] }, asset(deadUrl))
    expect(never.state).toBe('error')
    expect(never).not.toHaveProperty('reason')
  })
})

describe('a check that throws', () => {
  test("is the check failing (error), unless it threw because the site didn't answer (unavailable)", async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reasons-'))
    try {
      await writeFile(join(dir, 'throws.ts'), "export default async () => { throw new Error('the script broke') }")
      const sdk = join(import.meta.dir, '../../../sdk/index.ts')
      await writeFile(
        join(dir, 'fetches.ts'),
        `import { get } from '${sdk}'\nexport default async ({ asset }) => { await get(asset.url); return { state: 'pass', evidence: 'read' } }`,
      )
      expect(await run({ kind: 'script', file: 'throws.ts' }, asset(`http://localhost:${site.port}`), dir)).toEqual({
        state: 'error',
        reason: 'error',
        evidence: 'the script broke',
      })
      expect(await run({ kind: 'script', file: 'fetches.ts' }, asset(deadUrl), dir)).toMatchObject({ state: 'error', reason: 'unavailable' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('whyUnanswered', () => {
  test('no answer, endless redirects and a name that does not resolve are unavailable', async () => {
    const thrown = (url: string) =>
      get(url).then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(whyUnanswered(await thrown(deadUrl))).toBe('unavailable')
    expect(whyUnanswered(await thrown(`http://localhost:${site.port}/loop`))).toBe('unavailable')
    expect(whyUnanswered(await thrown('http://no-such-host.invalid/'))).toBe('unavailable')
    expect(whyUnanswered(new PrivateAddressError('no-such-host.example', 'no address'))).toBe('unavailable')
    // an error that wraps one says why its cause does
    expect(whyUnanswered(new Error('the check gave up', { cause: await thrown(deadUrl) }))).toBe('unavailable')
  })
  test("our own resolver failing for a moment (EAI_AGAIN) isn't the site's; a name that doesn't exist is", () => {
    const lookup = (code: string) => Object.assign(new Error(`getaddrinfo ${code}`), { code, syscall: 'getaddrinfo' })
    expect(sitesFault(lookup('EAI_AGAIN'), 'https://example.com/')).toBe(false)
    expect(sitesFault(lookup('ENOTFOUND'), 'https://example.com/')).toBe(true)
    // a failed tunnel through the guard's proxy is the site's only when the guard didn't just refuse that host
    expect(sitesFault(Object.assign(new Error('Proxy refused to open a tunnel: 502 Bad Gateway'), { code: 'ERR_PROXY_TUNNEL' }), 'https://example.com/')).toBe(
      true,
    )
  })
  test("the guard refusing a private address, or any other error, is not the site's: no reason", () => {
    expect(whyUnanswered(new PrivateAddressError('intranet.example', '10.0.0.1'))).toBeUndefined()
    expect(whyUnanswered(new Error('something else'))).toBeUndefined()
    expect(whyUnanswered('not an error')).toBeUndefined()
  })
})
