import { FOUND_PAGES_MAX, type Outcome } from '../../workspace/index.ts'
import { addressOf } from './crawl-map.ts'
import type { Page } from './crawl.ts'

/** Something a check holds against a page, as its evidence says it. The evidence and `pages` are made of the same list, so they can't disagree. */
export interface PageProblem {
  page: Pick<Page, 'url'>
  said: string
}

/** The `pages` of a failing outcome: those with a problem, each once, in the order given, and how many there are where that is more than it may carry. */
export function pagesFound(problems: Pick<PageProblem, 'page'>[]): Pick<Outcome, 'pages' | 'pages_total'> {
  const pages = [...new Set(problems.map(({ page }) => addressOf(page.url)))]
  if (!pages.length) return {}
  return { pages: pages.slice(0, FOUND_PAGES_MAX), ...(pages.length > FOUND_PAGES_MAX ? { pages_total: pages.length } : {}) }
}
