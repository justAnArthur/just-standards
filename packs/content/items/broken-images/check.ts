import { type Context, documentBase, get, type Outcome, pathOf, select } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'
import { imageSize, sniff } from 'just-standards/sdk/image'
import { imagesOf, pool, short, some } from 'just-standards/sdk/site'
import { htmlPages } from '../../shared.ts'

/** Distinct image URLs fetched across the sampled pages. */
const LIMIT = 400
// image optimizers are slow and rate limited: a burst reads as an attack
const CONCURRENCY = 4
/** Bytes read of each image: its header, where the format and the pixel size are. */
const HEAD_BYTES = 128 * 1024
/** At most this many pixels a side is a placeholder, not a picture: the 1×1 GIF of a template. */
const PLACEHOLDER_PX = 2
/** An SVG that draws something: a shape, a path, text or an embedded image. */
const DRAWS = /<(path|rect|circle|ellipse|line|polyline|polygon|text|image|use)\b/i

/** A tracking pixel declares itself: `width="1" height="1"`, or hidden. It is meant to be 1×1. */
const isPixel = (attrs: Record<string, string>) =>
  (attrs.width !== undefined && attrs.height !== undefined && Number(attrs.width) <= PLACEHOLDER_PX && Number(attrs.height) <= PLACEHOLDER_PX) ||
  /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrs.style ?? '')

/**
 * A CSS `url()`. A quoted one runs to its closing quote, so next/image's blur placeholder, a `data:` SVG holding `'` and its
 * own `url(%23b)`, is one value and the inner `url()` is never read as a source.
 */
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^'"()\s]+))\s*\)/gi

/** Background images set inline: `style="background-image: url(/hero.jpg)"`. */
async function backgrounds(html: string, page: string) {
  const base = documentBase(html, page)
  const urls: string[] = []
  for (const element of await select(html, '[style*="url(" i]')) {
    for (const match of (element.attrs.style ?? '').matchAll(CSS_URL)) {
      const written = (match[1] ?? match[2] ?? match[3] ?? '').trim()
      // an inline placeholder (next/image's blur SVG) is no request, and `url(#id)` points inside the document
      if (!written || /^(data|blob):/i.test(written) || written.startsWith('#')) continue
      try {
        urls.push(new URL(written, base).href)
      } catch {
        urls.push(written)
      }
    }
  }
  return urls
}

/** The distinct URLs of the images a page loads: each `img`, each `picture > source` and inline background images; tracking pixels left out. */
export async function imageUrls(html: string, base: string) {
  const images = (await imagesOf(html, base)).filter(image => !isPixel(image.attrs)).flatMap(image => (image.src ? [image.src] : []))
  return [...new Set([...images, ...(await backgrounds(html, base))])]
}

/** An image URL for evidence: an optimizer's (`/_next/image?url=…`) by the source it resizes, and short. */
export function shown(url: string) {
  let text = url
  try {
    const parsed = new URL(url)
    const source = parsed.pathname.endsWith('/_next/image') ? parsed.searchParams.get('url') : null
    if (source) text = `${source} (through /_next/image)`
  } catch {
    // not a URL: the evidence keeps it as written
  }
  return short(text, 120)
}

function concat(chunks: Uint8Array[], length: number) {
  const bytes = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.length
  }
  return bytes
}

/** The first `max` bytes of a body, and whether that was all of it. */
async function head(response: Response, max = HEAD_BYTES) {
  const reader = response.body?.getReader()
  if (!reader) return { bytes: new Uint8Array(), whole: true }
  const chunks: Uint8Array[] = []
  let length = 0
  let done = false
  while (!done && length < max) {
    const read = await reader.read()
    done = read.done
    if (read.value) {
      chunks.push(read.value)
      length += read.value.length
    }
  }
  if (!done) await reader.cancel()
  return { bytes: concat(chunks, length), whole: done }
}

/** What's wrong with an image's bytes: not an image whatever its header says, too small to be a picture, an SVG that draws nothing. */
export function bytesProblem(bytes: Uint8Array, whole: boolean): string | undefined {
  const format = sniff(bytes)
  if (format === 'svg') return DRAWS.test(new TextDecoder().decode(bytes)) ? undefined : 'is an SVG that draws nothing'
  if (format === 'avif' || format === 'ico') return undefined
  if (format !== 'png' && format !== 'jpeg' && format !== 'gif' && format !== 'webp')
    return `is ${format === 'empty' ? 'empty' : `${format} bytes`}, not an image`
  const size = imageSize(bytes)
  if (!size) return whole ? `is a ${format} that can't be decoded` : undefined
  if (size.width <= PLACEHOLDER_PX && size.height <= PLACEHOLDER_PX) return `is a ${size.width}×${size.height} placeholder, not a picture`
}

/** What's wrong with an image URL's answer, or undefined; `blocked` when the host's firewall answered instead. */
async function problemOf(url: string): Promise<string | { blocked: string } | undefined> {
  if (!/^https?:\/\//.test(url)) return `"${url}" is not a URL`
  try {
    const response = await get(url)
    const blocked = challenged(response)
    const type = response.headers.get('content-type') ?? ''
    if (blocked || response.status !== 200 || !/^image\//i.test(type)) await response.body?.cancel()
    if (blocked) return { blocked }
    if (response.status !== 200) return `answered ${response.status}`
    if (!/^image\//i.test(type)) return `is ${type || 'untyped'}, not an image`
    const { bytes, whole } = await head(response)
    return bytesProblem(bytes, whole)
  } catch (error) {
    return `did not respond (${(error as Error).message})`
  }
}

/** Every image on the crawled pages answers 200 with the bytes of a real picture: decoded, not a placeholder. */
export default async function brokenImages(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const firstSeen = new Map<string, string>()
  for (const page of pages) {
    for (const url of await imageUrls(page.html, page.final)) if (!firstSeen.has(url)) firstSeen.set(url, pathOf(page.url))
  }
  const urls = [...firstSeen.keys()].slice(0, LIMIT)
  if (urls.length === 0) return { state: 'pass', evidence: `no images on ${pages.length} pages` }
  const problems = await pool(urls, CONCURRENCY, problemOf)
  const blocked = problems.findIndex(problem => typeof problem === 'object')
  if (blocked >= 0) return { state: 'error', evidence: `${urls[blocked]}: ${(problems[blocked] as { blocked: string }).blocked}` }
  // one source resized to several widths is one broken image
  const broken = [...new Set(urls.flatMap((url, i) => (problems[i] ? [`${shown(url)} ${problems[i]} (on ${firstSeen.get(url)})`] : [])))]
  const skipped = firstSeen.size - urls.length
  const sample = `${urls.length} images on ${pages.length} pages${skipped > 0 ? `; ${skipped} more not fetched, the sample limit` : ''}`
  if (broken.length === 0) return { state: 'pass', evidence: `every image answers 200 with a picture's bytes (${sample})` }
  return { state: 'fail', evidence: `${broken.length} broken: ${some(broken)} (${sample})` }
}
