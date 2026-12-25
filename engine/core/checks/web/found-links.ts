import { LINK_PAGES_MAX, LINK_TEXT_MAX, type LinkProblem, LINKS_BYTES, LINKS_MAX, type Outcome } from '../../workspace/index.ts'
import { addressOf, wordsOf } from './crawl-map.ts'
import type { Page } from './crawl.ts'

/** A link that leads to no page: its address, what it came to, and each page it stands on with its text there. */
export interface FoundLink {
  href: string
  status: number
  on: { page: Pick<Page, 'url'>; text: string }[]
}

/**
 * The `links` of an outcome, in the order given and within what a result may carry: the first of them, the first pages of each, and no more once
 * all together would take too much. `links_total` counts every one. Nothing for none.
 */
export function linksFound(found: FoundLink[]): Pick<Outcome, 'links' | 'links_total'> {
  const links: LinkProblem[] = []
  let bytes = 0
  for (const { href, status, on } of found.slice(0, LINKS_MAX)) {
    const pages = on.slice(0, LINK_PAGES_MAX).map(({ page, text }) => ({ url: addressOf(page.url), text: wordsOf(text, LINK_TEXT_MAX) }))
    const link = { href: addressOf(href), status, pages, pages_total: on.length }
    // with the comma after it
    bytes += Buffer.byteLength(JSON.stringify(link)) + 1
    if (bytes > LINKS_BYTES) break
    links.push(link)
  }
  return links.length ? { links, links_total: found.length } : {}
}
