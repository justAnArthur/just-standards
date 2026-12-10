import { afterAll, expect, test } from 'bun:test'
import { canLaunch, closeBrowser, sharedBrowser } from './browser.ts'
import { dismissConsent } from './consent.ts'

const available = await canLaunch()
afterAll(() => closeBrowser())

// A cookie banner, and far below it a lazy iframe the page never scrolls to: a frame with no document yet.
const page = `<!doctype html><html lang="en"><body>
<div role="dialog" aria-label="Cookies"><p>We use cookies.</p><button id="reject">Reject all</button><button>Accept all</button></div>
<div style="height: 6000px"></div>
<iframe loading="lazy" src="https://example.com/never" title="map"></iframe>
</body></html>`

test.skipIf(!available)(
  "a frame that never loads holds up no banner: the page's own banner is still found and clicked",
  async () => {
    const context = await (await sharedBrowser()).newContext()
    try {
      const tab = await context.newPage()
      await tab.setContent(page)
      await tab.evaluate(() => document.getElementById('reject')!.addEventListener('click', () => document.body.setAttribute('data-choice', 'reject')))
      const started = Date.now()
      const button = await dismissConsent(tab)
      expect(Date.now() - started).toBeLessThan(10_000)
      expect(button).toMatchObject({ kind: 'reject' })
      expect(await tab.getAttribute('body', 'data-choice')).toBe('reject')
    } finally {
      await context.close()
    }
  },
  30_000,
)
