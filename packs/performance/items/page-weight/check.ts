import type { Page } from 'playwright-core'
import { scrollThrough } from 'just-standards/sdk/probe'

/**
 * Scrolls through the page before the bytes are counted: lazy images and sections load as a visitor scrolls, and they are
 * the page's weight too. The judging is the item's `transfer` expectation.
 */
export const probe = (page: Page) => scrollThrough(page)
