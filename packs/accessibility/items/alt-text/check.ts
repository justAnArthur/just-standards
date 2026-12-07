import { type Context, type Outcome, pathOf } from 'just-standards/sdk'
import { htmlPages, some } from 'just-standards/sdk/seo'
import { decoded, type Image, imagesOf, tail } from 'just-standards/sdk/site'

/**
 * What passes:
 * - a non-empty `alt` that isn't a file name or a placeholder ("image", "IMG_1234.jpg");
 * - `alt=""`: HTML's mark for a decorative image, which screen readers skip (`role="presentation"` is not needed with it);
 * - no `alt` on an image hidden from assistive technology (`aria-hidden="true"`, `role="presentation"` or `"none"`), or named
 *   by `aria-label`/`aria-labelledby`, or a 1×1 tracking pixel.
 * What fails: an image with no `alt` otherwise, a placeholder `alt`, and a link whose only content is images with no alt
 * text: the alt is that link's name.
 */
const PLACEHOLDER = /^(image|img|photo|picture|foto|obrázok|obrazok|logo|icon|banner|undefined|null|alt|\s*)$|\.(jpe?g|png|gif|webp|avif|svg)$/i

const hidden = ({ attrs }: Image) =>
  attrs['aria-hidden'] === 'true' ||
  /^(presentation|none)$/i.test(attrs.role ?? '') ||
  Boolean(attrs['aria-label']?.trim() || attrs['aria-labelledby']) ||
  (Number(attrs.width) <= 1 && Number(attrs.height) <= 1 && attrs.width !== undefined)

/** An image's source for evidence: Next's image optimizer by the original it resizes, and the end of a long one. */
const short = ({ written }: Image) => {
  const src = decoded(written) || '(no src)'
  return tail(src.match(/[?&]url=([^&]+)/)?.[1] ?? src)
}

export default async function imageAlt(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages

  const problems: string[] = []
  let total = 0
  let decorative = 0
  for (const page of pages) {
    const images = (await imagesOf(page.html, page.final)).filter(image => image.tag === 'img')
    const links = [...new Set(images.flatMap(image => (image.link ? [image.link] : [])))]
    total += images.length
    const missing = images.filter(image => image.attrs.alt === undefined && !hidden(image))
    const placeholder = images.filter(image => image.attrs.alt?.trim() && PLACEHOLDER.test(image.attrs.alt.trim()))
    decorative += images.filter(image => image.attrs.alt?.trim() === '').length
    const unnamed = links.filter(link => link.images.length > 0 && !link.named && !link.text.trim() && !link.images.some(image => image.attrs.alt?.trim()))
    const path = pathOf(page.url)
    if (missing.length) problems.push(`${path}: ${missing.length} of ${images.length} img have no alt (${missing.slice(0, 2).map(short).join(', ')})`)
    if (placeholder.length)
      problems.push(
        `${path}: alt "${placeholder[0]?.attrs.alt}" is a file name or placeholder${placeholder.length > 1 ? ` (and ${placeholder.length - 1} more)` : ''}`,
      )
    if (unnamed.length)
      problems.push(
        `${path}: ${unnamed.length} links hold only an image with no alt text, so they have no name (${unnamed[0]?.images[0] ? short(unnamed[0].images[0]) : ''})`,
      )
  }

  const sample = `${total} img on ${pages.length} pages, ${decorative} marked decorative with alt=""`
  if (problems.length > 0) return { state: 'fail', evidence: `${some(problems)} (${sample})` }
  return { state: 'pass', evidence: `every image has alt text or is marked decorative (${sample})` }
}
