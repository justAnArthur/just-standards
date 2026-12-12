import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import snippets from './check.ts'

const text = '<main><h1>Acme</h1><p>Car and van hire in Bratislava, at the airport and in the city.</p></main>'
const good = site({
  '/': html('<meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">', text),
  // a cookie notice kept out of snippets is fine: only the main content matters
  '/vans': html('<title>Vans</title>', `${text}<div data-nosnippet>We use cookies.</div>`),
})
// the cheapest hacks that hide a site from AI answers while it still ranks
const hidden = site({
  '/': html('<meta name="robots" content="max-snippet:0">', text),
  '/vans': html('<title>Vans</title>', text.replace('<main>', '<main data-nosnippet>')),
  '/cars': () => new Response(html('<title>Cars</title>', text), { headers: { 'content-type': 'text/html', 'x-robots-tag': 'nosnippet' } }),
})
afterAll(() => [good, hidden].forEach(s => s.server.stop(true)))

test('pages whose text may be shown and quoted pass; a data-nosnippet notice beside the content is fine', async () => {
  expect((await snippets(good.ctx())).state).toBe('pass')
})

test('junk: max-snippet:0, data-nosnippet on main and an X-Robots-Tag nosnippet fail', async () => {
  const outcome = await snippets(hidden.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/: <meta name="robots" content="max-snippet:0">')
  expect(outcome.evidence).toContain("/vans: data-nosnippet on the page's main content")
  expect(outcome.evidence).toContain('/cars: X-Robots-Tag: nosnippet')
})
