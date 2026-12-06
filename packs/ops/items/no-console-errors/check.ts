import type { Page } from 'playwright-core'
import { scrollThrough } from 'just-standards/sdk/probe'

/**
 * Scrolls through the page before the console is read: lazy sections, carousels and embeds start as a visitor scrolls,
 * and their errors are the page's too. The judging is the item's `console` expectation.
 */
export const probe = (page: Page) => scrollThrough(page)
