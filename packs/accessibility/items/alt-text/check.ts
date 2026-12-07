import { type Context, type Outcome, pathOf } from 'just-standards/sdk'
import { htmlPages, some } from 'just-standards/sdk/seo'
import { decoded, type Image, imagesOf, tail } from 'just-standards/sdk/site'

/**
 * What passes:
 * - a non-empty `alt` that describes: not a file name, a placeholder ("image", "IMG_1234"), a word of one or two letters,
 *   nor the one alt the site puts on many different images;
 * - `alt=""`: HTML's mark for a decorative image, which screen readers skip (`role="presentation"` is not needed with it);
 * - no `alt` on an image hidden from assistive technology (`aria-hidden="true"`, `role="presentation"` or `"none"`), or named
 *   by `aria-label`/`aria-labelledby`, or a 1×1 tracking pixel.
 * What fails: an image with no `alt` otherwise, a junk `alt`, and a link whose only content is images with no alt text:
 * the alt is that link's name. Read on the crawl sample, so the same alt across pages is seen.
 */
const PLACEHOLDER =
  /^(image|img|photo|picture|pic|foto|fotka|obrázok|obrazok|bild|logo|icon|banner|graphic|undefined|null|alt|alt text|placeholder|untitled|default|image description|description|todo|test|\s*)$|\.(jpe?g|png|gif|webp|avif|svg)$/i
/** A camera's or a CMS's name for a file: IMG_1234, DSC01234, image-3, photo 12, screenshot-2024-05-01. */
const FILE_NAME = /^(img|dsc|dscn|dcim|pxl|image|photo|picture|foto|screenshot|screen shot|unnamed|file|upload|bez názvu)[-_ ]?[\d-_ ]+$/i
/** The same alt on this many different images is a label pasted everywhere, not a description. */
const REPEATED = 4

const hidden = ({ attrs }: Image) =>
  attrs['aria-hidden'] === 'true' ||
  /^(presentation|none)$/i.test(attrs.role ?? '') ||
  Boolean(attrs['aria-label']?.trim() || attrs['aria-labelledby']) ||
  (Number(attrs.width) <= 1 && Number(attrs.height) <= 1 && attrs.width !== undefined)

/** The original an image optimizer resizes (Next's `/_next/image?url=`), so its sizes count as one image. */
const original = ({ written }: Image) => {
  const src = decoded(written) || '(no src)'
  return src.match(/[?&]url=([^&]+)/)?.[1] ?? src
}
/** An image's source for evidence: the original, and the end of a long one. */
const short = (image: Image) => tail(original(image))

/** The file name without folder and extension, as words: `/uploads/sprinter-exterier_2.webp` → `sprinter exterier 2`. */
const stem = (image: Image) =>
  (original(image).split(/[?#]/)[0]?.split('/').pop() ?? '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_.]+/g, ' ')
    .trim()
    .toLowerCase()

/** Why an alt is junk, or undefined when it may describe the image. */
function junkOf(image: Image, alt: string) {
  if (PLACEHOLDER.test(alt)) return 'a file name or placeholder'
  if (FILE_NAME.test(alt)) return 'a file name'
  const words = alt
    .replace(/[-_.]+/g, ' ')
    .trim()
    .toLowerCase()
  if (words.length > 0 && words === stem(image)) return "the image's file name"
  if ((alt.match(/\p{L}/gu) ?? []).length < 3) return 'too short to describe anything'
}

export default async function altText(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages

  const problems: string[] = []
  /** each described alt → the different images that carry it, and a page where it is */
  const uses = new Map<string, { images: Set<string>; path: string }>()
  let total = 0
  let decorative = 0
  for (const page of pages) {
    const images = (await imagesOf(page.html, page.final)).filter(image => image.tag === 'img')
    const links = [...new Set(images.flatMap(image => (image.link ? [image.link] : [])))]
    const path = pathOf(page.url)
    total += images.length
    const missing = images.filter(image => image.attrs.alt === undefined && !hidden(image))
    const junk = images.flatMap(image => {
      const alt = image.attrs.alt?.trim()
      const why = alt ? junkOf(image, alt) : undefined
      return why ? [{ alt, why }] : []
    })
    decorative += images.filter(image => image.attrs.alt?.trim() === '').length
    for (const image of images) {
      const alt = image.attrs.alt?.trim()
      if (!alt || junkOf(image, alt)) continue
      const use = uses.get(alt.toLowerCase()) ?? { images: new Set(), path }
      use.images.add(original(image))
      uses.set(alt.toLowerCase(), use)
    }
    const unnamed = links.filter(link => link.images.length > 0 && !link.named && !link.text.trim() && !link.images.some(image => image.attrs.alt?.trim()))
    if (missing.length) problems.push(`${path}: ${missing.length} of ${images.length} img have no alt (${missing.slice(0, 2).map(short).join(', ')})`)
    if (junk.length) problems.push(`${path}: alt "${junk[0]?.alt}" is ${junk[0]?.why}${junk.length > 1 ? ` (and ${junk.length - 1} more)` : ''}`)
    if (unnamed.length)
      problems.push(
        `${path}: ${unnamed.length} links hold only an image with no alt text, so they have no name (${unnamed[0]?.images[0] ? short(unnamed[0].images[0]) : ''})`,
      )
  }
  for (const [alt, use] of uses) {
    if (use.images.size >= REPEATED)
      problems.push(`the alt "${alt}" is on ${use.images.size} different images (from ${use.path}): one label pasted, not a description`)
  }

  const sample = `${total} img on ${pages.length} pages, ${decorative} marked decorative with alt=""`
  if (problems.length > 0) return { state: 'fail', evidence: `${some(problems)} (${sample})` }
  return { state: 'pass', evidence: `every image has its own alt text or is marked decorative (${sample})` }
}
