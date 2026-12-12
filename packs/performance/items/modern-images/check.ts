import type { Page } from 'playwright-core'
import { type Context, get, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import { sniff } from 'just-standards/sdk/image'
import { scrollThrough } from 'just-standards/sdk/probe'
import { tail } from 'just-standards/sdk/site'
import type { DomDocument } from 'just-standards/sdk/dom'

declare const document: DomDocument

/** Smaller than this (CSS px²) is an icon or a logo, not a content image. */
const CONTENT_AREA = 100 * 100
/** Delivered at more than this many times the device pixels it is shown at, in both dimensions. */
const OVERSIZED = 2
const LEGACY = /^image\/(jpeg|jpg|png|gif|bmp)$/
const SHOWN = 4
/** Content images whose bytes are read, so a PNG served as `image/webp` is still a PNG. */
const SNIFFED = 16
const LEGACY_BYTES = new Set(['png', 'jpeg', 'gif'])

/** What a browser asks for: image CDNs and optimizers (Next's `/_next/image`) negotiate the format from it. */
export const IMAGE_ACCEPT = 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'

/**
 * What the image a browser gets really is: fetched with a browser's `Accept`, its content type and the format of its first
 * bytes (undefined when they can't be read).
 */
export async function formatOf(url: string): Promise<{ bytes?: string; mime?: string }> {
  try {
    const response = await get(url, { headers: { accept: IMAGE_ACCEPT } })
    const mime = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || undefined
    const reader = response.body?.getReader()
    const first = reader ? (await reader.read()).value : undefined
    await reader?.cancel()
    return { bytes: first ? sniff(first) : undefined, mime }
  } catch {
    return {}
  }
}

interface Shown {
  src: string
  naturalWidth: number
  naturalHeight: number
  width: number
  height: number
}

/** Scrolls through the page so lazy images load, then lists the loaded `<img>`s with their delivered and rendered sizes. */
export async function probe(page: Page): Promise<Shown[]> {
  await scrollThrough(page)
  return page.evaluate(() =>
    [...document.images]
      .filter(img => img.complete && img.naturalWidth > 0 && /^https?:/.test(img.currentSrc || img.src))
      .map(img => {
        const rect = img.getBoundingClientRect()
        return { src: img.currentSrc || img.src, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, width: rect.width, height: rect.height }
      }),
  )
}

const short = (url: string) => tail(pathOf(url))

/**
 * Every content image on the visited pages is AVIF or WebP (or SVG), by its bytes and not only its content type, and none
 * is delivered at more than twice the pixels it fills.
 */
export default async function modernImages(visits: Visit[], _ctx: Context): Promise<Outcome> {
  const legacy: string[] = []
  const oversized: string[] = []
  const unrecorded: string[] = []
  let content = 0
  let read = 0
  const seen = new Set<string>()
  for (const visit of visits) {
    const mimes = new Map(visit.requests.map(request => [request.url, request.mime]))
    for (const image of (visit.probe ?? []) as Shown[]) {
      if (image.width * image.height < CONTENT_AREA || seen.has(image.src)) continue
      seen.add(image.src)
      content++
      // The browser's own response decides the format. Fetched again, an image's bytes show what it really is (a PNG
      // served as image/webp), but only when that fetch got the variant the browser got: a CDN that picks the format
      // by the client (Cloudinary's f_auto) can send the checker a JPEG and the browser a WebP or JPEG XL. When the
      // browser's response wasn't recorded, what the checker got is only a guess at it, and is said apart.
      const recorded = mimes.get(image.src) || undefined
      const fetched = read++ < SNIFFED ? await formatOf(image.src) : {}
      // the same variant only when both name the same type: a fetch without one may have got anything
      const sameVariant = !recorded || fetched.mime === recorded
      const mime = recorded ?? fetched.mime ?? ''
      const bytes = sameVariant ? fetched.bytes : undefined
      const found =
        bytes && LEGACY_BYTES.has(bytes)
          ? `${short(image.src)} (${bytes}${LEGACY.test(mime) || !mime ? '' : `, served as ${mime}`})`
          : !bytes && LEGACY.test(mime)
            ? `${short(image.src)} (served as ${mime})`
            : undefined
      if (found) (recorded ? legacy : unrecorded).push(found)
      const needW = image.width * visit.dpr
      const needH = image.height * visit.dpr
      if (image.naturalWidth > OVERSIZED * needW && image.naturalHeight > OVERSIZED * needH) {
        oversized.push(
          `${short(image.src)} ${image.naturalWidth}×${image.naturalHeight} shown at ${Math.round(image.width)}×${Math.round(image.height)} CSS px (${Math.round(needW)}×${Math.round(needH)} device px)`,
        )
      }
    }
  }
  const failures = [
    ...(legacy.length
      ? [`${legacy.length} of ${content} content images not AVIF/WebP: ${legacy.slice(0, SHOWN).join(', ')}${legacy.length > SHOWN ? '…' : ''}`]
      : []),
    ...(oversized.length ? [`${oversized.length} oversized: ${oversized.slice(0, SHOWN).join(', ')}${oversized.length > SHOWN ? '…' : ''}`] : []),
  ]
  const unsure = unrecorded.length
    ? `${unrecorded.length} more JPEG or PNG only when the checker fetched ${unrecorded.length === 1 ? 'it' : 'them'} again (the browser's own response wasn't recorded, and a CDN may send a browser another format): ${unrecorded.slice(0, SHOWN).join(', ')}${unrecorded.length > SHOWN ? '…' : ''}`
    : ''
  if (failures.length) return { state: 'fail', evidence: [...failures, ...(unsure ? [`not counted: ${unsure}`] : [])].join('; ') }
  if (unsure) return { state: 'error', evidence: `couldn't tell the format the browser got: ${unsure}` }
  return { state: 'pass', evidence: `${content} content images on ${visits.length} pages, all AVIF, WebP or SVG and sized to fit` }
}
