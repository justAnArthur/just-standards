import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

setDefaultTimeout(60_000)
const available = await browserAvailable('performance/third-party')

// 127.0.0.1 on the same port is another site
const other = (req: Request) => `http://127.0.0.1:${new URL(req.url).port}`
const page = (head: (req: Request) => string) => (req: Request) =>
  new Response(html('<main><h1>Cars</h1></main>', head(req)), { headers: { 'content-type': 'text/html' } })
const deferred = page(req => `<script defer src="${other(req)}/widget.js"></script><link rel="stylesheet" href="/own.css">`)
const blocking = page(req => `<link rel="stylesheet" href="${other(req)}/fonts.css"><script src="${other(req)}/widget.js"></script>`)
const assets = {
  '/fonts.css': () => new Response('body{}', { headers: { 'content-type': 'text/css' } }),
  '/own.css': () => new Response('body{}', { headers: { 'content-type': 'text/css' } }),
  '/widget.js': () => new Response('void 0', { headers: { 'content-type': 'text/javascript' } }),
}
// the cheap fix: the home page defers the widget, the booking template still blocks on it
const junk = serve({ '/': deferred, '/booking': blocking, '/fleet': deferred, ...assets })
const good = serve({ '/': deferred, '/booking': deferred, '/fleet': deferred, ...assets })
afterAll(async () => {
  junk.stop()
  good.stop()
  await closeBrowser()
})

describe.skipIf(!available)('third-party', () => {
  test('junk: a deferred home page does not hide a blocking template behind it', async () => {
    const outcome = await checkItem('performance/third-party', junk.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain(`stylesheet http://127.0.0.1:${junk.port}/fonts.css (on /booking)`)
    expect(outcome.evidence).toContain(`script http://127.0.0.1:${junk.port}/widget.js (on /booking)`)
  })
  test('deferred third parties on every page pass', async () => {
    expect(await checkItem('performance/third-party', good.url('/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('on 3 pages, all from localhost'),
    })
  })
})
