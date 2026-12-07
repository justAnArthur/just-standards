// What browser probes share before they read the page: the cookie banner out of the way, lazy content loaded.
import type { Page } from 'playwright-core'
import { dismissConsent } from '../../core/checks/index.ts'
import type { DomDocument } from '../dom.ts'

declare const document: DomDocument, innerHeight: number, scrollTo: (x: number, y: number) => void

/** Closes a cookie banner as a visitor who declines would; `dismissed` is the button clicked, for the evidence. */
export async function closeBanner(page: Page): Promise<{ dismissed?: string }> {
  const button = await dismissConsent(page)
  return button ? { dismissed: button.text } : {}
}

/** Scrolls down the page a screen at a time (at most `screens`) so lazy content loads, waits for the network, and scrolls back up. */
export async function scrollThrough(page: Page, screens = 12) {
  for (let step = 1; step <= screens; step++) {
    const more = await page.evaluate(n => {
      scrollTo(0, innerHeight * n)
      return innerHeight * (n + 1) < document.documentElement.scrollHeight
    }, step)
    await page.waitForTimeout(200)
    if (!more) break
  }
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
  await page.evaluate(() => scrollTo(0, 0))
}
