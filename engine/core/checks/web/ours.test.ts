// A request of the page the checker itself fails to pass on: the page then lacks a file, which must not read as the site's failure.
import { afterAll, expect, spyOn, test } from 'bun:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { CDPSession } from 'playwright-core'
import { browserAvailable } from 'just-standards/sdk/testing/browser'
import { loopback } from 'just-standards/sdk/testing/loopback'
import { type Asset, type Business, Check, type LoadedItem } from '../../workspace/index.ts'
import { setEnv } from '../../env/index.ts'
import { withBypass } from '../bypass.ts'
import * as requests from '../expect.ts'
import { runCheck } from '../kinds/index.ts'
import { closeBrowser, visit } from './browser.ts'

const hasBrowser = await browserAvailable('a request the checker breaks')
afterAll(closeBrowser)

test.skipIf(!hasBrowser)(
  'the check says the failure is its own, and gives the site no reason',
  async () => {
    const restore = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost', STANDARDS_SITE_GAP_MS: '0' })
    const site = loopback({
      fetch: ({ url }) =>
        url.endsWith('/app.js')
          ? new Response('1', { headers: { 'content-type': 'text/javascript' } })
          : new Response('<!doctype html><title>Cars</title><h1>Cars</h1><script src="/app.js"></script>', { headers: { 'content-type': 'text/html' } }),
    })
    const url = `http://localhost:${site.port}/`
    const check = (at: string) =>
      runCheck({
        business: { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as Business,
        asset: { id: 'www', kind: 'website', url: at } as Asset,
        item: { key: 'test/item', check: Check.parse({ kind: 'browser', expect: [{ console: {} }] }) } as LoadedItem,
      })
    requests.checkedSite(url, 'acme-secret-0123456789')
    const real = requests.headersFor
    const broken = spyOn(requests, 'headersFor').mockImplementation((...args) => {
      if (args[0].endsWith('/app.js')) throw new Error('a mistake of ours')
      return real(...args)
    })
    try {
      const outcome = await check(url)
      expect(broken).toHaveBeenCalled()
      expect(outcome).toEqual({
        state: 'error',
        reason: 'error',
        evidence: "/ wasn't judged: the checker itself couldn't pass on a request of the page: a mistake of ours",
      })
      broken.mockRestore()
      // another address: the checks of one run share a visit
      expect((await check(`${url}?whole`)).state).toBe('pass')
    } finally {
      broken.mockRestore()
      restore()
      site.stop(true)
    }
  },
  60_000,
)

test.skipIf(!hasBrowser)(
  'a request the checker makes in the page’s place and that fails is named, and nobody is blamed: the cause may be either’s',
  async () => {
    const restore = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost', STANDARDS_SITE_GAP_MS: '0' })
    const site = createServer((request, response) => {
      if (request.url === '/map') return void request.socket.destroy()
      response.setHeader('content-type', 'text/html').end('<!doctype html><title>Cars</title><h1>Cars</h1><iframe src="/map"></iframe>')
    })
    // Bun's server can't hang up on a request, so Node's has the port, one that nobody else has on either loopback address
    const held = loopback({ fetch: () => new Response() })
    await held.stop(true)
    await new Promise<void>(listening => site.listen(held.port, '::', listening))
    const url = `http://localhost:${(site.address() as AddressInfo).port}/`
    requests.checkedSite(url, 'acme-secret-0123456789')
    // as for a document whose redirects the checker's header mustn't follow
    const stays = spyOn(requests, 'staysWith').mockImplementation(async at => !at.endsWith('/map'))
    try {
      const outcome = await runCheck({
        business: { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as Business,
        asset: { id: 'www', kind: 'website', url } as Asset,
        item: { key: 'test/item', check: Check.parse({ kind: 'browser', expect: [{ console: {} }] }) } as LoadedItem,
      })
      expect([outcome.state, outcome.reason]).toEqual(['error', undefined])
      expect(outcome.evidence).toContain(`${url}map, which the checker asks for in the page's place, failed (`)
      expect(outcome.evidence).toContain("whether that is the site's doing or the checker's isn't known")
    } finally {
      stays.mockRestore()
      restore()
      site.close()
    }
  },
  60_000,
)

test.skipIf(!hasBrowser)(
  'so is one that Chromium doesn’t take back from the checker in a scan with a secret; it isn’t left waiting',
  async () => {
    const restore = setEnv({ STANDARDS_PRIVATE_HOSTS: 'localhost', STANDARDS_SITE_GAP_MS: '0' })
    const site = loopback({ fetch: () => new Response('<!doctype html><title>Cars</title><h1>Cars</h1>', { headers: { 'content-type': 'text/html' } }) })
    const url = `http://localhost:${site.port}/`
    // what every session with Chromium is made of, from one of the engine's own
    let proto: Pick<CDPSession, 'send'> | undefined
    await visit(url, { viewport: 'desktop', probe: async page => void (proto = Object.getPrototypeOf(await page.context().newCDPSession(page))) })
    const real = proto!.send as (this: unknown, method: string, params?: unknown) => Promise<never>
    const broken = spyOn(proto!, 'send').mockImplementation(function (this: unknown, method: string, params?: unknown) {
      return method === 'Fetch.continueRequest' ? Promise.reject(new Error('Protocol error (Fetch.continueRequest): no')) : real.call(this, method, params)
    } as never)
    try {
      const started = performance.now()
      const outcome = await withBypass(url, 'acme-secret-0123456789', () =>
        runCheck({
          business: { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as Business,
          asset: { id: 'www', kind: 'website', url } as Asset,
          item: { key: 'test/item', check: Check.parse({ kind: 'browser', expect: [{ console: {} }] }) } as LoadedItem,
        }),
      )
      expect([outcome.state, outcome.reason]).toEqual(['error', undefined])
      expect(outcome.evidence).toContain("which the checker asks for in the page's place, failed (")
      expect(performance.now() - started).toBeLessThan(15_000)
    } finally {
      broken.mockRestore()
      restore()
      site.stop(true)
    }
  },
  60_000,
)
