import { type Context, get, isPreview, type Outcome, type Page, pathOf, select, withChecker } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'
import { type PageProblem, pagesFound } from 'just-standards/sdk/links'
import { htmlPages, isHome, pool, some } from 'just-standards/sdk/seo'

/** Googlebot's published user agent. */
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
/** Pages asked for again as Googlebot: a staging noindex served to crawlers alone shows there. */
const AS_GOOGLEBOT = 5
/** The robots directives Google names that take a value (`max-image-preview: none`): a prefix that isn't one is a bot. */
const VALUED = new Set(['max-snippet', 'max-image-preview', 'max-video-preview', 'unavailable_after'])
/**
 * Whether robots directives say noindex. Every directive holds (`none` is noindex plus nofollow): an "index" tag beside a
 * "noindex" one doesn't win. A directive is a whole comma-separated item, maybe after a bot's name (`googlebot: noindex`):
 * the `none` in `max-image-preview: none` is the value of a directive Google names, not a bot.
 */
const saysNoindex = (directives: string) =>
  directives.split(',').some(item => {
    const [, prefix, directive] = /^(?:([\w-]+)\s*:\s*)?(\S+)$/.exec(item.trim()) ?? []
    return /^(noindex|none)$/i.test(directive ?? '') && !VALUED.has(prefix?.toLowerCase() ?? '')
  })

/**
 * The noindex directives the page at `url` gives search crawlers: robots and googlebot meta tags, and the X-Robots-Tag
 * header. On a preview standing in for production the header is the host's own (a preview says noindex of itself) and
 * tells nothing about the site; the meta tags are the site's and still count.
 */
async function noindexOf(url: string, html: string, headers: Headers) {
  const found: string[] = []
  for (const name of ['robots', 'googlebot']) {
    for (const tag of await select(html, `meta[name="${name}" i]`)) {
      const content = tag.attrs.content ?? ''
      if (saysNoindex(content)) found.push(`<meta name="${name}" content="${content}">`)
    }
  }
  const header = isPreview(url) ? undefined : headers.get('x-robots-tag')
  // a header may name a bot (`googlebot: noindex`): any directive it gives counts, as for the bot it names
  if (header && saysNoindex(header)) found.push(`X-Robots-Tag: ${header}`)
  return found
}

/**
 * The page asked for as Googlebot: its noindex directives when it answers 200, else undefined. A refusal (4xx, a
 * challenge) is what a firewall gives an impersonator, the checker's address not being Google's: it tells nothing.
 */
async function asGooglebot(page: Page) {
  try {
    const response = await get(page.final, { headers: { 'user-agent': withChecker(GOOGLEBOT) } })
    if (response.status !== 200 || challenged(response)) {
      await response.body?.cancel()
      return undefined
    }
    return noindexOf(response.url || page.final, await response.text(), response.headers)
  } catch {
    return undefined
  }
}

/**
 * The home page and every page the sitemap lists (pages a site asks to be indexed) carry no noindex, for a browser and
 * for Googlebot. A page reached by links alone may well be kept out of search on purpose (a login, a legal annex): not
 * judged.
 */
export default async function indexable(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const asked = pages.filter(page => isHome(page.url, ctx.asset.url as string) || page.via === 'sitemap' || page.listed === true)
  const problems: PageProblem[] = []
  for (const page of asked) {
    const found = await noindexOf(page.final, page.html, page.headers)
    if (found.length) problems.push({ page, said: `${pathOf(page.url)}: ${found.join(', ')}` })
  }
  const clean = asked.filter(page => !problems.some(problem => problem.page === page)).slice(0, AS_GOOGLEBOT)
  const asBot = await pool(clean, 2, asGooglebot)
  const unread = asBot.filter(found => found === undefined).length
  asBot.forEach((found, i) => {
    const page = clean[i] as Page
    if (found?.length) problems.push({ page, said: `${pathOf(page.url)}: ${found.join(', ')} for Googlebot alone (a browser gets none)` })
  })
  const sample = `${asked.length} of ${pages.length} pages are the home page or in the sitemap; ${clean.length - unread} asked for again as Googlebot${unread ? `, ${unread} refused to the checker's address (not judged)` : ''}`
  if (problems.length) return { state: 'fail', evidence: `${some(problems.map(({ said }) => said))} (${sample})`, ...pagesFound(problems) }
  // what Googlebot gets from the refused pages wasn't measured: a person reads it in Search Console's URL Inspection
  if (unread)
    return {
      state: 'manual',
      evidence: `no noindex on the pages the site asks to be indexed, for a browser; what Googlebot gets from ${unread} of them wasn't read: check them with Search Console's URL Inspection (${sample})`,
    }
  return { state: 'pass', evidence: `no noindex on the pages the site asks to be indexed (${sample})` }
}
