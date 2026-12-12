import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'
import consentMode from './check.ts'

setDefaultTimeout(60_000)
const available = await browserAvailable('measurement/consent-mode')

const gtag = (calls: string) => `<script>window.dataLayer = window.dataLayer || []; function gtag(){ dataLayer.push(arguments) }
  ${calls}
  gtag('js', new Date()); gtag('config', 'G-Q7RX2PL9KD')</script>`
const denied = "gtag('consent', 'default', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' })"
const site = serve({
  // the cheap pass of the old check: v2 defaults, denied, and an update that grants them all before anyone chose
  '/auto-grant/': html(
    gtag(`${denied}
  gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' })`),
  ),
  '/denied/': html(gtag(denied)),
})
afterAll(async () => {
  site.stop()
  await closeBrowser()
})

describe.skipIf(!available)('consent-mode', () => {
  test('junk: denied defaults granted by an update before any choice fail', async () => {
    expect(await checkItem('measurement/consent-mode', site.url('/auto-grant/'))).toMatchObject({
      state: 'fail',
      evidence: expect.stringContaining(
        'consent is updated to granted for ad_storage, analytics_storage, ad_user_data, ad_personalization before the visitor chose anything',
      ),
    })
  })
  test('denied v2 defaults, left alone until a choice, pass', async () => {
    expect((await checkItem('measurement/consent-mode', site.url('/denied/'))).state).toBe('pass')
  })
})

// The judge alone: the browser kind reports a script's na as a pass until the engine passes it through.
test('a page without Google tags is not applicable, not a pass', async () => {
  const visit = { url: 'https://acme.sk/', final: 'https://acme.sk/', status: 200, viewport: 'mobile', dpr: 2, requests: [], cookies: [], console: [] }
  const probe = { dataLayer: null, ics: null, gtag: false, gtm: false }
  expect(await consentMode([{ ...visit, probe } as Parameters<typeof consentMode>[0][number]], {} as Parameters<typeof consentMode>[1])).toEqual({
    state: 'na',
    evidence: 'no Google tags on the page: no consent mode to set',
  })
})
