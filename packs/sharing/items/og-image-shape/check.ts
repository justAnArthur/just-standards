import { type Context, type Outcome, pathOf, select } from 'just-standards/sdk'
import { htmlPages, pool, some } from 'just-standards/sdk/seo'
import { imagesOf, inspect } from '../../cards.ts'

/** LinkedIn's minimum for a large share picture is 1200×627; Open Graph's usual card is 1200×630, 1.91:1. */
const WIDTH = 1200
const HEIGHT = 630
/** How far the shape may stray from 1.91:1, and the size from the minimum, before a platform crops it or shows it small. */
const TOLERANCE = 0.05
const CONCURRENCY = 4
/**
 * One card for the whole site is fine for a small site. It fails when the same bytes (whatever the URL: `og.png?p=2`
 * is the same picture) stand for pages of different kinds (og:type website and article or product) and at least this
 * many pages with titles of their own: posts and products then all share as the home page.
 */
const DISTINCT_PAGES = 5

/**
 * Every crawled page's share picture is 1200×630 or larger at that 1.91:1 shape (within 5%), and pages of different kinds
 * don't all share one picture. Pages without a usable picture are sharing/og-image's finding, not this item's.
 */
export default async function ogImageShape(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const cards: { first: string; type: string; title: string; path: string }[] = []
  for (const page of pages) {
    const { first } = await imagesOf(page)
    if (!first) continue
    const type = (await select(page.html, 'meta[property="og:type"]'))[0]?.attrs.content?.trim() || 'website'
    const title = ((await select(page.html, 'meta[property="og:title"]'))[0]?.attrs.content ?? (await select(page.html, 'title'))[0]?.text ?? '').trim()
    cards.push({ first, type, title, path: pathOf(page.url) })
  }
  if (!cards.length) return { state: 'na', evidence: `none of ${pages.length} pages has an absolute og:image to measure (sharing/og-image's finding)` }
  const images = [...new Set(cards.map(card => card.first))]
  const judged = new Map((await pool(images, CONCURRENCY, inspect)).map((inspected, i) => [images[i] as string, inspected]))
  const problems: string[] = []
  for (const url of images) {
    const { size } = judged.get(url) ?? {}
    if (!size) continue
    const ratio = size.width / size.height
    if (size.width < WIDTH * (1 - TOLERANCE) || size.height < HEIGHT * (1 - TOLERANCE) || Math.abs(ratio / (WIDTH / HEIGHT) - 1) > TOLERANCE) {
      const on = cards.filter(card => card.first === url).map(card => card.path)
      problems.push(
        `${url} is ${size.width}×${size.height}, expected ${WIDTH}×${HEIGHT} (or larger at that shape, ±${TOLERANCE * 100}%) (on ${some(on, 3, ', ')})`,
      )
    }
  }
  // the same picture (by its bytes) as the card of pages of different kinds: every post or product shares as the home page
  const byPicture = new Map<string, typeof cards>()
  for (const card of cards) {
    const hash = judged.get(card.first)?.hash
    if (hash) byPicture.set(hash, [...(byPicture.get(hash) ?? []), card])
  }
  let shared = ''
  for (const sharing of byPicture.values()) {
    if (sharing.length < 2) continue
    const types = [...new Set(sharing.map(card => card.type))]
    const titles = new Set(sharing.map(card => card.title.toLowerCase()).filter(Boolean))
    if (types.length >= 2 && titles.size >= DISTINCT_PAGES)
      problems.push(
        `one picture (${sharing[0]?.first}) is the card of ${sharing.length} pages of kinds ${types.join(', ')}: each kind of page, or each page, gets a card of its own`,
      )
    else if (sharing.length === cards.length) shared = `; one site-wide card on all ${cards.length} pages: fine for a small site, a card per page shares better`
  }
  const sample = `${cards.length} pages with a picture, ${images.length} pictures`
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${sample})` }
  return { state: 'pass', evidence: `every share picture is ${WIDTH}×${HEIGHT} or larger at that shape (${sample})${shared}` }
}
