import { type Context, get, type Outcome, type Page, pathOf, select } from 'just-standards/sdk'
import { imageSize } from 'just-standards/sdk/image'
import { htmlPages, pool, some } from 'just-standards/sdk/seo'

const WIDTH = 1200
const HEIGHT = 630
/** How far the shape may stray from 1200×630 (1.91:1) before a platform crops it. */
const TOLERANCE = 0.05
const MAX_BYTES = 5_000_000
/** A 1200×630 image of one colour compresses to a few kilobytes: under this, it is a placeholder, not a card. */
const MIN_BYTES = 5_000
const CONCURRENCY = 4
/** Pages it takes before one image on all of them is a site-wide default rather than one page's card. */
const SAME_ON_ALL = 3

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

/** What is wrong with the image at `url`, judged by its bytes: it answers, it is a PNG, JPEG, WebP or GIF, 1200×630, not a placeholder. */
export async function imageProblem(url: string): Promise<string | undefined> {
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return `${url} did not answer (${(error as Error).message})`
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    return `${url} answered ${response.status}`
  }
  const bytes = await readUpTo(response, MAX_BYTES)
  if (bytes.length > MAX_BYTES) return `${url} is over ${megabytes(MAX_BYTES)}`
  const size = imageSize(bytes)
  const type = response.headers.get('content-type') || 'untyped'
  if (!size) return `${url} (${type}) is not a PNG, JPEG, WebP or GIF by its bytes, which every platform shows`
  const shown = `${size.width}×${size.height} ${size.format.toUpperCase()}`
  if (bytes.length < MIN_BYTES) return `${url} is ${shown} in ${bytes.length} bytes: a blank or one-colour placeholder, not a card`
  const ratio = size.width / size.height
  if (size.width < WIDTH * (1 - TOLERANCE) || size.height < HEIGHT * (1 - TOLERANCE) || Math.abs(ratio / (WIDTH / HEIGHT) - 1) > TOLERANCE)
    return `${url} is ${shown}, expected ${WIDTH}×${HEIGHT} (or larger at that shape, ±${TOLERANCE * 100}%)`
}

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
  const firsts: (string | undefined)[] = []
  for (const page of pages) {
    const found = await imagesOf(page)
    for (const problem of found.problems) problems.push(`${pathOf(page.url)}: ${problem}`)
    for (const url of found.urls) pagesOf.set(url, [...(pagesOf.get(url) ?? []), pathOf(page.url)])
    firsts.push(found.first)
  }

  // each image once, however many pages share it
  const images = [...pagesOf.keys()]
  const judged = await pool(images, CONCURRENCY, imageProblem)
  judged.forEach((problem, i) => {
    if (!problem) return
    const on = pagesOf.get(images[i] as string) ?? []
    problems.push(`${problem} (on ${some(on, 3, ', ')})`)
  })

  // one picture on every page of a site whose pages differ: every share looks the same
  const [only] = firsts
  if (only && pages.length >= SAME_ON_ALL && firsts.every(first => first === only))
    problems.push(`the same og:image on all ${pages.length} pages (${only}): each page, or each kind of page, gets a card of its own`)

  const sample = `${pages.length} pages, ${images.length} images`
  if (problems.length) return { state: 'fail', evidence: `${some(problems)} (${sample})` }
  return { state: 'pass', evidence: `every page has a ${WIDTH}×${HEIGHT} share image under ${megabytes(MAX_BYTES)} (${sample})` }
}
