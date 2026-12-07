import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closeBrowser } from 'just-standards/sdk'
import { browserAvailable, checkItem, html, serve } from 'just-standards/sdk/testing/browser'

// a real browser: loading five pages and running axe on each takes seconds
setDefaultTimeout(90_000)
const available = await browserAvailable('accessibility/axe')

const clean = html('<header><nav><a href="/fleet">Fleet</a></nav></header><main><h1>Rent a car</h1><p>Cars for every trip.</p></main>')
const broken = html('<main><h1>Fleet</h1><button></button><a href="/x"><img src="/car.png"></a></main>')
// the home page is fixed, the templates behind it are not
const site = serve({ '/': clean, '/fleet': broken, '/places': clean, '/contact': clean, '/blog': clean })
const good = serve({ '/': clean, '/fleet': clean, '/places': clean, '/contact': clean, '/blog': clean })
afterAll(async () => {
  site.stop()
  good.stop()
  await closeBrowser()
})

describe.skipIf(!available)('axe', () => {
  test('junk: a clean home page does not hide violations on the pages behind it', async () => {
    const outcome = await checkItem('accessibility/axe', site.url('/'))
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain('/fleet: ')
    expect(outcome.evidence).toContain('button-name (critical)')
  })
  test('five clean pages pass', async () => {
    expect(await checkItem('accessibility/axe', good.url('/'))).toMatchObject({
      state: 'pass',
      evidence: expect.stringContaining('no serious or critical axe violations'),
    })
  })
})
