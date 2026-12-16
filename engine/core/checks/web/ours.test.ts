// A request of the page the checker itself fails to pass on: the page then lacks a file, which must not read as the site's failure.
import { afterAll, expect, spyOn, test } from 'bun:test'
import { browserAvailable } from '../../../sdk/testing/browser.ts'
import { loopback } from '../../../sdk/testing/loopback.ts'
import { type Asset, type Business, Check, type LoadedItem } from '../../workspace/index.ts'
import { setEnv } from '../../env/index.ts'
import * as requests from '../expect.ts'
import { closeBrowser, runCheck } from '../kinds/index.ts'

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
