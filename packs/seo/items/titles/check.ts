import { type Context, type Outcome, pathOf, select } from 'just-standards/sdk'
import { htmlPages, isHome, some } from 'just-standards/sdk/seo'

/** A title that is a placeholder, whatever the page: what a template or an editor left. */
const PLACEHOLDER = /^(untitled|home ?page|new page|document|lorem ipsum.*|page \d+|title|react app|vite \+ react.*|next\.js app|my (site|app|website))$/i
/** Outside this, Google cuts the title link or finds it says too little: reported, never failed (Google sets no limit). */
const SHORT = 10
const LONG = 70
/** One title on more than this share of the pages (and on 3 or more) is a template's, not the pages'. */
const TEMPLATE_SHARE = 0.5

const squash = (text: string) => text.replace(/\s+/g, ' ').trim()
const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/**
 * Every crawled page has a `<title>` in its `<head>` that names it: not missing or blank, not a placeholder, not the site
 * name alone on an inner page, and not one template title on most pages. A title out of 10–70 characters, or shared by
 * a few pages, is reported to improve: Google sets no length, and asks for titles of their own rather than requiring them.
 */
export default async function titles(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const problems: string[] = []
  const notes: string[] = []
  const byTitle = new Map<string, string[]>()
  for (const page of pages) {
    const path = pathOf(page.url)
    // `head > title`: an inline SVG's <title> is an icon's name, not the page's
    const found = await select(page.html, 'head > title')
    const title = squash(found[0]?.text ?? '')
    if (!found.length) problems.push(`${path}: no <title>`)
    else if (!title) problems.push(`${path}: a blank <title>`)
    else if (PLACEHOLDER.test(title)) problems.push(`${path}: the placeholder title "${title}"`)
    if (!title || PLACEHOLDER.test(title)) continue
    const site = (await select(page.html, 'meta[property="og:site_name"]'))[0]?.attrs.content
    if (site && bare(site) === bare(title) && !isHome(page.url, ctx.asset.url as string))
      problems.push(`${path}: the title "${title}" is the site name alone, not this page's`)
    if (title.length < SHORT || title.length > LONG) notes.push(`${path}: ${title.length} characters ("${title.slice(0, 40)}${title.length > 40 ? '…' : ''}")`)
    byTitle.set(title.toLowerCase(), [...(byTitle.get(title.toLowerCase()) ?? []), path])
  }
  for (const [title, on] of byTitle) {
    if (on.length < 2) continue
    if (on.length >= 3 && on.length > pages.length * TEMPLATE_SHARE)
      problems.push(`one title "${title}" on ${on.length} of ${pages.length} pages: a template's, not the pages'`)
    else notes.push(`"${title}" on ${some(on, 3, ' and ')}`)
  }
  const also = notes.length ? `; to improve: ${some(notes, 4)}` : ''
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${pages.length} pages)${also}` }
  return { state: 'pass', evidence: `every page has a title that names it (${pages.length} pages)${also}` }
}
