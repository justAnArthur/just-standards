import { type Context, get, type Outcome, type Page, pathOf, select } from 'just-standards/sdk'
import { imageSize } from 'just-standards/sdk/image'
import { htmlPages, pool, some } from 'just-standards/sdk/seo'
import { pngSameColour } from './blank.ts'

const WIDTH = 1200
const HEIGHT = 630
/** How far the shape may stray from 1200×630 (1.91:1) before a platform crops it. */
const TOLERANCE = 0.05
const MAX_BYTES = 5_000_000
/**
 * A PNG is decoded, and one colour on this share of its pixels is a blank placeholder (a flat card of a few kilobytes,
 * a logo and a headline on a plain background, is not). A JPEG, WebP or GIF isn't decoded: only one under MIN_BYTES is
 * known to be blank, so a one-colour JPEG of 13–22 KB (what most encoders write at 1200×630) passes. That is the limit.
 */
const SAME_COLOUR = 0.995
const MIN_BYTES = 5_000
const CONCURRENCY = 4
/**
 * One card for the whole site is fine for a small site. It fails when the same bytes (whatever the URL: `og.png?p=2`
 * is the same picture) stand for pages of different kinds (og:type website and article or product) and at least this
 * many pages with titles of their own: posts and products then all share as the home page.
 */
const DISTINCT_PAGES = 5

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`

/** The body, up to one byte past `limit`, so a larger file is known to be too large without downloading all of it. */
async function readUpTo(response: Response, limit: number) {
  const chunks: Uint8Array[] = []
  let length = 0
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array()
  while (length <= limit) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    length += value.length
  }
  await reader.cancel()
  return Buffer.concat(chunks)
}

/**
 * The image at `url`, judged by its bytes: it answers, it is a PNG, JPEG, WebP or GIF, 1200×630, not a placeholder;
 * with a hash of the bytes, which tells the same picture under two URLs.
 */
export async function inspect(url: string): Promise<{ problem?: string; hash?: string }> {
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return { problem: `${url} did not answer (${(error as Error).message})` }
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    return { problem: `${url} answered ${response.status}` }
  }
  const bytes = await readUpTo(response, MAX_BYTES)
  const hash = Bun.hash(bytes).toString(16)
  if (bytes.length > MAX_BYTES) return { problem: `${url} is over ${megabytes(MAX_BYTES)}` }
  const size = imageSize(bytes)
  const type = response.headers.get('content-type') || 'untyped'
  if (!size) return { problem: `${url} (${type}) is not a PNG, JPEG, WebP or GIF by its bytes, which every platform shows` }
  const shown = `${size.width}×${size.height} ${size.format.toUpperCase()}`
  const same = size.format === 'png' ? pngSameColour(bytes) : undefined
  if (same !== undefined && same >= SAME_COLOUR)
    return { problem: `${url} is ${shown} of one colour (${(same * 100).toFixed(1)}% of its pixels): a blank placeholder, not a card`, hash }
  if (same === undefined && bytes.length < MIN_BYTES)
    return { problem: `${url} is ${shown} in ${bytes.length} bytes: a blank or one-colour placeholder, not a card`, hash }
  const ratio = size.width / size.height
  if (size.width < WIDTH * (1 - TOLERANCE) || size.height < HEIGHT * (1 - TOLERANCE) || Math.abs(ratio / (WIDTH / HEIGHT) - 1) > TOLERANCE)
    return { problem: `${url} is ${shown}, expected ${WIDTH}×${HEIGHT} (or larger at that shape, ±${TOLERANCE * 100}%)`, hash }
  return { hash }
}

/** What is wrong with the image at `url`, or undefined. */
export const imageProblem = async (url: string) => (await inspect(url)).problem

/** The page's share images: every og:image, and twitter:image when it sets one; resolved, or the problem with each. */
async function imagesOf(page: Page) {
  const problems: string[] = []
  const urls: string[] = []
  const og = await select(page.html, 'meta[property="og:image"]')
  if (og.length === 0) problems.push('no og:image')
  for (const tag of [...og, ...(await select(page.html, 'meta[name="twitter:image"]'))]) {
    const content = tag.attrs.content?.trim()
    const name = tag.attrs.property ?? tag.attrs.name
    if (!content) problems.push(`an empty ${name}`)
    else if (!/^https?:\/\//.test(content)) problems.push(`${name} "${content}" is not an absolute URL`)
    else urls.push(content)
  }
  return { problems, urls, first: urls[0] }
}

export default async function ogImage(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const problems: string[] = []
  const pagesOf = new Map<string, string[]>()
  const firsts: { first?: string; type: string; title: string }[] = []
  for (const page of pages) {
    const found = await imagesOf(page)
    for (const problem of found.problems) problems.push(`${pathOf(page.url)}: ${problem}`)
    for (const url of found.urls) pagesOf.set(url, [...(pagesOf.get(url) ?? []), pathOf(page.url)])
    const type = (await select(page.html, 'meta[property="og:type"]'))[0]?.attrs.content?.trim() || 'website'
    const title = ((await select(page.html, 'meta[property="og:title"]'))[0]?.attrs.content ?? (await select(page.html, 'title'))[0]?.text ?? '').trim()
    firsts.push({ first: found.first, type, title })
  }

  // each image once, however many pages share it
  const images = [...pagesOf.keys()]
  const judged = await pool(images, CONCURRENCY, inspect)
  const hashOf = new Map<string, string | undefined>()
  judged.forEach(({ problem, hash }, i) => {
    hashOf.set(images[i] as string, hash)
    if (!problem) return
    const on = pagesOf.get(images[i] as string) ?? []
    problems.push(`${problem} (on ${some(on, 3, ', ')})`)
  })

  // the same picture (by its bytes) as the card of pages of different kinds: every post or product shares as the home page
  const byPicture = new Map<string, typeof firsts>()
  for (const page of firsts) {
    const hash = page.first && hashOf.get(page.first)
    if (hash) byPicture.set(hash, [...(byPicture.get(hash) ?? []), page])
  }
  let shared = ''
  for (const sharing of byPicture.values()) {
    if (sharing.length < 2) continue
    const types = [...new Set(sharing.map(page => page.type))]
    const titles = new Set(sharing.map(page => page.title.toLowerCase()).filter(Boolean))
    if (types.length >= 2 && titles.size >= DISTINCT_PAGES)
      problems.push(
        `one picture (${sharing[0]?.first}) is the card of ${sharing.length} pages of kinds ${types.join(', ')}: each kind of page, or each page, gets a card of its own`,
      )
    else if (sharing.length === pages.length) shared = `; one site-wide card on all ${pages.length} pages: fine for a small site, a card per page shares better`
  }

  const sample = `${pages.length} pages, ${images.length} images`
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${sample})` }
  return { state: 'pass', evidence: `every page has a ${WIDTH}×${HEIGHT} share image under ${megabytes(MAX_BYTES)} (${sample})${shared}` }
}
