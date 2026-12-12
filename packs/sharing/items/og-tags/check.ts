import { type Check, type Context, type Outcome, pathOf, runCheck, select } from 'just-standards/sdk'
import { htmlPages, isHome, PAGES, some } from 'just-standards/sdk/seo'

/** A title shorter than this, in letters and digits, says nothing: "x", "--". "Contact", "Kontakt", "FAQ" are fine. */
const MIN_VISIBLE = 3

/** What every crawled page's card must have, read by the crawl's own matchers. */
const CARD: Extract<Check, { kind: 'crawl' }> = {
  kind: 'crawl',
  pages: PAGES,
  expect: [
    // no other page's title (the site name on the home page is fine: that page is the site)
    { select: 'meta[property="og:title"]', attr: 'content', max_length: 95, unique: true },
    // absolute, and the page's own URL (what its canonical names), so shares of every spelling count for one page
    { select: 'meta[property="og:url"]', attr: 'content', absolute_url: true, self: true },
    {
      select: 'meta[property="og:type"]',
      attr: 'content',
      matches:
        // the protocol's global types, or a namespaced one (Facebook's product.item, restaurant.restaurant; a custom prefix:type)
        '^(website|article|profile|book|product|place|video\\.(movie|episode|tv_show|other)|music\\.(song|album|playlist|radio_station)|[a-z][a-z0-9_]*[.:][a-z][a-z0-9_.]*)$',
    },
    // a picture for the card: og:image, or twitter:image
    { select: 'meta[property="og:image"], meta[name="twitter:image"]', attr: 'content', any: true, absolute_url: true },
  ],
}

/** Letters and digits only, lower case: how a reader tells two titles apart. */
const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

const contentOf = async (html: string, selector: string) => (await select(html, selector))[0]?.attrs.content?.trim()

/** What each page's og:title says on its own: enough visible characters, and the page's name, not the site's (but on the home page). */
async function titleProblems(html: string, home: boolean) {
  const title = await contentOf(html, 'meta[property="og:title"]')
  if (!title) return [] // the crawl's matchers report it missing
  const visible = normalize(title).length
  if (visible < MIN_VISIBLE) return [`og:title "${title.slice(0, 40)}" has ${visible} letters or digits, under ${MIN_VISIBLE}`]
  const site = await contentOf(html, 'meta[property="og:site_name"]')
  if (!home && site && normalize(site) === normalize(title)) return [`og:title "${title.slice(0, 60)}" is the site name (og:site_name), not this page's`]
  return []
}

/** What makes a card weaker without breaking it: no description (optional, the platform takes the page's), no site name, a locale spelt another way, X's small card. */
async function weaker(html: string) {
  const notes: string[] = []
  const description = await contentOf(html, 'meta[property="og:description"]')
  const title = await contentOf(html, 'meta[property="og:title"]')
  if (!description) notes.push('no og:description')
  else if (title && normalize(description) === normalize(title)) notes.push('og:description repeats og:title')
  if (!(await contentOf(html, 'meta[property="og:site_name"]'))) notes.push('no og:site_name')
  const locale = await contentOf(html, 'meta[property="og:locale"]')
  if (!locale) notes.push('no og:locale')
  else if (!/^[a-z]{2,3}_[a-z]{2}$/i.test(locale)) notes.push(`og:locale "${locale}" is not language_TERRITORY (sk_SK)`)
  const card = await contentOf(html, 'meta[name="twitter:card"]')
  if (card !== 'summary_large_image') notes.push(card ? `twitter:card "${card}", not summary_large_image` : 'no twitter:card (X shows a small card)')
  return notes
}

/**
 * Every crawled page's og:title (its own: 3 letters or more, no other page's, not the site name but on the home page),
 * og:url, og:type and an image: the protocol's four required properties. og:description, og:site_name, og:locale and
 * twitter:card are reported, not required.
 */
export default async function ogTags(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const tags = await runCheck({ ...ctx, item: { ...ctx.item, check: CARD } })
  if (tags.state === 'error' || tags.state === 'na') return tags
  const problems: string[] = []
  const notes = new Map<string, string[]>()
  for (const page of pages) {
    const home = isHome(page.url, ctx.asset.url as string)
    for (const problem of await titleProblems(page.html, home)) problems.push(`${pathOf(page.url)}: ${problem}`)
    for (const note of await weaker(page.html)) notes.set(note, [...(notes.get(note) ?? []), pathOf(page.url)])
  }
  const warned = [...notes].map(([note, on]) => `${note} (${some(on, 3, ', ')})`)
  const also = warned.length ? `; to improve: ${some(warned)}` : ''
  if (tags.state === 'fail' || problems.length) return { state: 'fail', evidence: [...problems, ...(tags.state === 'fail' ? [tags.evidence] : [])].join('; ') }
  return { state: 'pass', evidence: `every page's card names that page: ${tags.evidence}${also}` }
}
