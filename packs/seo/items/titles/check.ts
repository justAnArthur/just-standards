import { type Context, type Outcome, pathOf, select } from 'just-standards/sdk'
import { htmlPages, isHome, some } from 'just-standards/sdk/seo'
import { visibleText } from 'just-standards/sdk/text'

/** A title that is a placeholder, whatever the page: what a template or an editor left. */
const PLACEHOLDER = /^(untitled|home ?page|new page|document|lorem ipsum.*|page \d+|title|react app|vite \+ react.*|next\.js app|my (site|app|website))$/i
/** Outside this, Google cuts the title link or finds it says too little: reported, never failed (Google sets no limit). */
const SHORT = 10
const LONG = 70
/** One title on more than this share of the pages (and on 3 or more) is a template's, not the pages'. */
const TEMPLATE_SHARE = 0.5

/** Under this many words of text as served, with a script, a page is a shell JavaScript draws, title and all. */
const SHELL_WORDS = 20

/**
 * Whether the HTML as served is a shell a script fills: Google renders JavaScript and reads a title it sets (JavaScript SEO
 * basics), so the HTML as served can't tell whether such a page has a title.
 */
async function shell(html: string) {
  if (!(await select(html, 'script')).length) return false
  return (await visibleText(html)).split(/\s+/).filter(Boolean).length < SHELL_WORDS
}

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
  const drawn: string[] = []
  const shells = new Set<string>()
  for (const page of pages) {
    const path = pathOf(page.url)
    // in <head>, or right in <html> when the page leaves <head> out (HTML allows it); an inline SVG's <title> is an icon's
    const found = await select(page.html, 'head > title, html > title')
    const title = squash(found[0]?.text ?? '')
    // the title is read first: only a shell serving none leaves it to the script, which only rendering shows; a
    // placeholder is junk whoever sets the title later, and a title of the page's own is judged as it is
    if (await shell(page.html)) {
      if (!title) {
        drawn.push(path)
        continue
      }
      shells.add(path)
    }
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
  // one title on shells alone is the template's, which the script replaces on each page: set aside, not failed
  for (const [title, on] of byTitle) {
    if (on.length < 2 || !on.every(path => shells.has(path))) continue
    drawn.push(...on)
    byTitle.delete(title)
  }
  const read = pages.length - drawn.length
  const kept = notes.filter(note => !drawn.some(path => note.startsWith(`${path}: `)))
  notes.length = 0
  notes.push(...kept)
  for (const [title, on] of byTitle) {
    if (on.length < 2) continue
    if (on.length >= 3 && on.length > read * TEMPLATE_SHARE)
      problems.push(`one title "${title}" on ${on.length} of ${read} pages: a template's, not the pages'`)
    else notes.push(`"${title}" on ${some(on, 3, ' and ')}`)
  }
  const unread = drawn.length ? `; not read: ${some(drawn, 3, ', ')}, served as a shell that JavaScript draws (its title too, which Google renders)` : ''
  const also = notes.length ? `; to improve: ${some(notes, 4)}` : ''
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${pages.length} pages)${unread}${also}` }
  if (!read)
    return {
      state: 'error',
      evidence: `every page is served as a shell that JavaScript draws, its title too: the HTML as served can't tell (${some(drawn, 3, ', ')})`,
    }
  if (drawn.length)
    return {
      state: 'manual',
      evidence: `every page read as served has a title that names it (${read} of ${pages.length} pages)${unread}: open them in a browser to see their titles${also}`,
    }
  return { state: 'pass', evidence: `every page has a title that names it (${pages.length} pages)${also}` }
}
