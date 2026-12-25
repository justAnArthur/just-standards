// What the content items share: the crawl, a page's visible text, and quoted evidence.
import { type Context, crawl, decode, type Outcome, type Page, pathOf } from 'just-standards/sdk'
import { challenged, unreadReason } from 'just-standards/sdk/firewall'
import { short } from 'just-standards/sdk/site'

/** The crawl's page count: the same as the seo items', so the site is crawled once. */
export const PAGES = 20

/**
 * The crawled pages that answered with HTML, or the outcome to return when the site can't be read. Stricter than the seo
 * items' `htmlPages`: a home page that errors, or a challenge on any page, is an error, since these items judge every page.
 */
export async function htmlPages({ asset }: Context): Promise<Page[] | Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url, PAGES)
  const home = pages[0]
  if (!home || home.status === 0) return { state: 'error', evidence: `${asset.url} did not respond${home?.error ? ` (${home.error})` : ''}` }
  // a challenge mid-crawl leaves pages unread: a pass over the rest would claim more than was seen
  const blocked = pages.find(page => challenged(page))
  if (blocked) return { state: 'error', reason: 'refused', evidence: `${pathOf(blocked.url)}: ${challenged(blocked)}` }
  if (home.status >= 400) return { state: 'error', ...unreadReason(home), evidence: `${home.url} answered ${home.status}` }
  return pages.filter(page => page.status < 400 && page.html)
}

/** What a reader never sees as text. Code samples are left out too: `{name}` there is code, not a leftover. */
const HIDDEN = 'script, style, template, noscript, svg, code, pre, textarea, head'

/**
 * The page's text nodes as served, decoded and with whitespace collapsed, empty ones dropped. React's `<!-- -->` markers
 * split an expression's output into its own node, so `{price}` rendering "NaN" is a node of its own.
 */
export async function textNodes(html: string, root = 'body'): Promise<string[]> {
  const nodes: string[] = []
  let current = ''
  let hidden = 0
  await new HTMLRewriter()
    .on(HIDDEN, {
      element(element) {
        if (element.selfClosing || !element.canHaveContent) return
        hidden++
        element.onEndTag(() => void hidden--)
      },
    })
    .on(root, {
      text(chunk) {
        if (hidden === 0) current += chunk.text
        if (chunk.lastInTextNode) {
          const text = decode(current).replace(/\s+/g, ' ').trim()
          if (text) nodes.push(text)
          current = ''
        }
      },
    })
    .transform(new Response(html))
    .text()
  return nodes
}

export const quote = (text: string, max = 60) => `"${short(text, max)}"`
