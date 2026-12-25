import { type Context, get, type Outcome, pathOf, sameUrl, select } from 'just-standards/sdk'
import { unlessUnread } from 'just-standards/sdk/links'
import { refusal } from 'just-standards/sdk/firewall'
import { visibleText } from 'just-standards/sdk/text'
import { htmlPages, isHome, some } from 'just-standards/sdk/seo'

/** A title shorter than this, in letters and digits, says nothing: "x", "--". "Contact", "Kontakt", "FAQ" are fine. */
const MIN_VISIBLE = 3
/** The protocol's global types, or a namespaced one (Facebook's product.item, restaurant.restaurant; a custom prefix:type). */
const TYPE =
  /^(website|article|profile|book|product|place|video\.(movie|episode|tv_show|other)|music\.(song|album|playlist|radio_station)|[a-z][a-z0-9_]*[.:][a-z][a-z0-9_.]*)$/

const wordsOf = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(word => word.length > 2),
  )

/** Whether `url` serves the page `html` is (90 % of the smaller one's words shared); undefined when it can't be read. */
async function samePage(html: string, url: string, unread: string[]) {
  try {
    const response = await get(url)
    const turnedAway = refusal(response)
    if (turnedAway) {
      await response.body?.cancel()
      unread.push(`${url}: ${turnedAway}`)
      return 'unread' as const
    }
    if (response.status !== 200 || !/html/.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel()
      return undefined
    }
    const [mine, theirs] = [wordsOf(await visibleText(html)), wordsOf(await visibleText(await response.text()))]
    let shared = 0
    for (const word of mine) if (theirs.has(word)) shared++
    return shared / Math.max(1, Math.min(mine.size, theirs.size)) >= 0.9
  } catch {
    return undefined
  }
}

/** Letters and digits only, lower case: how a reader tells two titles apart. */
const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const contentOf = async (html: string, selector: string) => (await select(html, selector))[0]?.attrs.content?.trim()
const withoutQuery = (url: string) => {
  const clean = new URL(url)
  clean.search = ''
  return clean.href
}

/**
 * What a page's card gets wrong, and what it leaves out. Wrong: an og:title of under 3 letters, or the site name on an
 * inner page; an og:url that isn't absolute or names another page than this one (its URL, its canonical, or its URL
 * without the query); an og:type that is neither a global type nor namespaced. Left out (the platform falls back to the
 * page's title, URL and description, and the protocol reads a missing type as website): reported.
 */
async function cardOf(html: string, url: string, home: boolean) {
  const problems: string[] = []
  const notes: string[] = []
  let elsewhere: string | undefined
  const title = await contentOf(html, 'meta[property="og:title"]')
  if (!title) notes.push('no og:title')
  else {
    const visible = normalize(title).length
    if (visible < MIN_VISIBLE) problems.push(`og:title "${title.slice(0, 40)}" has ${visible} letters or digits, under ${MIN_VISIBLE}`)
    const site = await contentOf(html, 'meta[property="og:site_name"]')
    if (!home && site && normalize(site) === normalize(title))
      problems.push(`og:title "${title.slice(0, 60)}" is the site name (og:site_name), not this page's`)
  }
  const ogUrl = await contentOf(html, 'meta[property="og:url"]')
  if (!ogUrl) notes.push('no og:url')
  else if (!/^https?:\/\//i.test(ogUrl)) problems.push(`og:url "${ogUrl}" is not an absolute URL`)
  else {
    const canonical = (await select(html, 'link[rel="canonical"]'))[0]?.attrs.href
    const own = [url, withoutQuery(url), ...(canonical ? [new URL(canonical, url).href] : [])]
    if (!own.some(each => sameUrl(each, ogUrl))) elsewhere = ogUrl
  }
  const type = await contentOf(html, 'meta[property="og:type"]')
  if (!type) notes.push('no og:type')
  else if (!TYPE.test(type)) problems.push(`og:type "${type}" is neither one of the protocol's types nor namespaced`)
  const description = await contentOf(html, 'meta[property="og:description"]')
  if (!description) notes.push('no og:description')
  else if (title && normalize(description) === normalize(title)) notes.push('og:description repeats og:title')
  if (!(await contentOf(html, 'meta[property="og:site_name"]'))) notes.push('no og:site_name')
  const locale = await contentOf(html, 'meta[property="og:locale"]')
  if (!locale) notes.push('no og:locale')
  else if (!/^[a-z]{2,3}_[a-z]{2}$/i.test(locale)) notes.push(`og:locale "${locale}" is not language_TERRITORY (sk_SK)`)
  const card = await contentOf(html, 'meta[name="twitter:card"]')
  if (card !== 'summary_large_image') notes.push(card ? `twitter:card "${card}", not summary_large_image` : 'no twitter:card (X shows a small card)')
  return { problems, notes, title, elsewhere }
}

/**
 * Every crawled page's Open Graph names that page: what it sets is right (og:title its own, og:url this page, og:type a
 * valid type). What it leaves out, and an inner page whose og:title is the home page's, are reported, not failed.
 */
export default async function ogTags(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const problems: string[] = []
  const unread: string[] = []
  const notes = new Map<string, string[]>()
  const note = (text: string, path: string) => notes.set(text, [...(notes.get(text) ?? []), path])
  let homeTitle: string | undefined
  const cards = []
  for (const page of pages) {
    const home = isHome(page.url, ctx.asset.url as string)
    const card = await cardOf(page.html, page.final, home)
    if (home) homeTitle ??= card.title
    cards.push({ page, home, card })
  }
  for (const { page, home, card } of cards) {
    const path = pathOf(page.url)
    for (const problem of card.problems) problems.push(`${path}: ${problem}`)
    if (card.elsewhere) {
      // the same page under another URL (the root serving a language's home) shares as itself: only another page is wrong
      const same = await samePage(page.html, card.elsewhere, unread)
      if (same === true) note('og:url naming the same page under another URL', path)
      else if (same !== 'unread')
        problems.push(`${path}: og:url is ${card.elsewhere}, ${same === false ? 'another page than this one' : "which doesn't answer 200 with a page"}`)
    }
    for (const text of card.notes) note(text, path)
    if (!home && homeTitle && card.title && normalize(card.title) === normalize(homeTitle)) note("the home page's og:title", path)
  }
  const warned = [...notes].map(([text, on]) => `${text} (${some(on, 3, ', ')})`)
  const also = warned.length ? `; to improve: ${some(warned)}` : ''
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${pages.length} pages)${also}` }
  return unlessUnread({ state: 'pass', evidence: `every page's Open Graph names that page (${pages.length} pages)${also}` }, unread, 'missing')
}
