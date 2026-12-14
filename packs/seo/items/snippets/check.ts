import { type Context, type Outcome, pathOf, select } from 'just-standards/sdk'
import { htmlPages, isHome, some } from 'just-standards/sdk/seo'

/** Rules that leave no text to show or to quote: nosnippet, and a snippet of zero characters. */
const NO_SNIPPET = /\bnosnippet\b|\bmax-snippet\s*:\s*0\b/i

/**
 * What keeps a page's text out of search snippets and AI answers: a robots or googlebot meta tag or an X-Robots-Tag
 * header with nosnippet (or max-snippet:0), or data-nosnippet on the page's body or main content.
 */
export async function snippetBlocks(html: string, headers: Headers) {
  const found: string[] = []
  for (const name of ['robots', 'googlebot']) {
    for (const tag of await select(html, `meta[name="${name}" i]`)) {
      const content = tag.attrs.content ?? ''
      if (NO_SNIPPET.test(content)) found.push(`<meta name="${name}" content="${content}">`)
    }
  }
  const header = headers.get('x-robots-tag')
  if (header && NO_SNIPPET.test(header)) found.push(`X-Robots-Tag: ${header}`)
  const wrapper = await select(html, 'body[data-nosnippet], main[data-nosnippet], [role="main"][data-nosnippet], article[data-nosnippet]')
  if (wrapper.length) found.push("data-nosnippet on the page's main content")
  return found
}

/**
 * The home page and the sitemap's pages let search engines show and quote their text: no nosnippet or max-snippet:0, and
 * no data-nosnippet around the main content. Google says nosnippet keeps the text out of AI Overviews and AI Mode too.
 */
export default async function snippets(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const asked = pages.filter(page => isHome(page.url, ctx.asset.url as string) || page.via === 'sitemap' || page.listed === true)
  const problems: string[] = []
  for (const page of asked) {
    const found = await snippetBlocks(page.html, page.headers)
    if (found.length) problems.push(`${pathOf(page.url)}: ${found.join(', ')}`)
  }
  const sample = `${asked.length} of ${pages.length} pages are the home page or in the sitemap`
  if (problems.length) return { state: 'fail', evidence: `${some(problems)}: no text snippet, and nothing AI Overviews may quote (${sample})` }
  return { state: 'pass', evidence: `search engines may show and quote every page's text (${sample})` }
}
