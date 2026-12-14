import { type Context, type Outcome, pathOf } from 'just-standards/sdk'
import { htmlPages, pool, some } from 'just-standards/sdk/seo'
import { imagesOf, inspect, MAX_BYTES, megabytes } from '../../cards.ts'

const CONCURRENCY = 4

/**
 * Every crawled page's og:image (and twitter:image, when set) is an absolute URL to a picture every platform shows: it
 * answers 200, is a PNG, JPEG, WebP or GIF by its bytes, at most 5 MB, and not a blank placeholder. Its shape, and
 * whether pages of different kinds share one picture, are sharing/og-image-shape's.
 */
export default async function ogImage(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const problems: string[] = []
  const pagesOf = new Map<string, string[]>()
  for (const page of pages) {
    const found = await imagesOf(page)
    for (const problem of found.problems) problems.push(`${pathOf(page.url)}: ${problem}`)
    for (const url of found.urls) pagesOf.set(url, [...(pagesOf.get(url) ?? []), pathOf(page.url)])
  }
  // each image once, however many pages share it
  const images = [...pagesOf.keys()]
  const judged = await pool(images, CONCURRENCY, inspect)
  const unread: string[] = []
  judged.forEach(({ problem, unread: why }, i) => {
    if (problem) problems.push(`${problem} (on ${some(pagesOf.get(images[i] as string) ?? [], 3, ', ')})`)
    if (why) unread.push(why)
  })
  // a firewall may answer the checker and still serve the platforms' crawlers: not judged, but said
  const also = unread.length ? `; not read: ${some(unread, 2, ', ')}, which a firewall gives an unknown client` : ''
  const sample = `${pages.length} pages, ${images.length} images`
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${sample})${also}` }
  if (unread.length === images.length && images.length) return { state: 'error', evidence: `no share picture could be read: ${some(unread, 2, ', ')}` }
  const sizes = [...new Set(judged.map(({ size }) => (size ? `${size.width}×${size.height}` : '')).filter(Boolean))]
  // a picture the checker couldn't read may well reach the platforms: a person opens it in a platform's preview tool
  if (unread.length)
    return {
      state: 'manual',
      evidence: `every picture read is one platforms show, under ${megabytes(MAX_BYTES)}: ${some(sizes, 3, ', ')} (${sample})${also}: check those in a platform's share preview (LinkedIn Post Inspector, Facebook Sharing Debugger)`,
    }
  return { state: 'pass', evidence: `every page has a share picture under ${megabytes(MAX_BYTES)}: ${some(sizes, 3, ', ')} (${sample})` }
}
