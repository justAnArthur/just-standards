// A page's share images, each fetched once and judged by its bytes: shared by sharing/og-image and sharing/og-image-shape.
import { get, type Page, select } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'
import { imageSize } from 'just-standards/sdk/image'
import { pngSameColour } from './blank.ts'

/** Over this, LinkedIn and X show no picture (both document a 5 MB limit). */
export const MAX_BYTES = 5_000_000
/**
 * A PNG is decoded, and one colour on this share of its pixels is a blank placeholder (a flat card of a few kilobytes,
 * a logo and a headline on a plain background, is not). A JPEG, WebP or GIF isn't decoded: only one under MIN_BYTES is
 * known to be blank, so a one-colour JPEG of 13–22 KB (what most encoders write at 1200×630) passes. That is the limit.
 */
const SAME_COLOUR = 0.995
const MIN_BYTES = 5_000

export const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`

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

export interface Inspected {
  /** why no platform would show it: it doesn't answer, isn't an image, is too large or a blank placeholder */
  problem?: string
  /** why it couldn't be read: it answered 401 or 403 to the checker, which a firewall gives an unknown client */
  unread?: string
  /** a hash of its bytes, which tells the same picture under two URLs */
  hash?: string
  size?: { width: number; height: number; format: string }
}

/** The image at `url`, judged by its bytes: it answers, it is a PNG, JPEG, WebP or GIF, at most 5 MB, not a placeholder. */
export async function inspect(url: string): Promise<Inspected> {
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return { problem: `${url} did not answer (${(error as Error).message})` }
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    if ([401, 403].includes(response.status) || challenged(response)) return { unread: `${url} answered ${response.status} to the checker` }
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
    return { problem: `${url} is ${shown} of one colour (${(same * 100).toFixed(1)}% of its pixels): a blank placeholder, not a card`, hash, size }
  if (same === undefined && bytes.length < MIN_BYTES)
    return { problem: `${url} is ${shown} in ${bytes.length} bytes: a blank or one-colour placeholder, not a card`, hash, size }
  return { hash, size }
}

/** The page's share images: every og:image, and twitter:image when it sets one; resolved, or the problem with each. */
export async function imagesOf(page: Page) {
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
