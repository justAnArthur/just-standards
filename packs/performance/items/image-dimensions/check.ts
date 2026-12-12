import type { Page } from 'playwright-core'
import { type Context, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import type { ComputedStyleOf, DomDocument, DomImage } from 'just-standards/sdk/dom'
import { scrollThrough } from 'just-standards/sdk/probe'
import { tail } from 'just-standards/sdk/site'

declare const document: DomDocument
declare const getComputedStyle: ComputedStyleOf
/** What the probe does with an image beyond the DOM facade: its inline style, set and put back. */
interface Styled extends DomImage {
  removeAttribute(name: string): void
}

/** An image whose box isn't known before it loads, so the content around it moves when it does. */
export interface Unsized {
  src: string
  width: number
  height: number
}

/**
 * Scrolls through the page so lazy images load, then lists the images in the flow whose space nothing reserves: no
 * `width` and `height` attributes, and no CSS that sets both dimensions or one dimension and an `aspect-ratio`. The CSS
 * is read from the image itself, not displayed for a moment: its computed width and height are then the ones the
 * stylesheets give (`auto` when none does), not its natural size, and every selector that matches it still does.
 */
export async function probe(page: Page): Promise<{ checked: number; unsized: Unsized[] }> {
  await scrollThrough(page)
  return page.evaluate(() => {
    const unsized: { src: string; width: number; height: number }[] = []
    let checked = 0
    for (const image of [...document.images] as Styled[]) {
      const src = image.currentSrc || image.src
      const rect = image.getBoundingClientRect()
      if (!/^https?:/.test(src) || rect.width < 1 || rect.height < 1) continue
      // taken out of the flow, it moves nothing around it when it loads
      if (/^(absolute|fixed)$/.test(getComputedStyle(image).position ?? '')) continue
      checked++
      const attr = (name: string) => Number.parseFloat(image.getAttribute(name) ?? '') > 0
      if (attr('width') && attr('height')) continue
      const inline = image.getAttribute('style')
      image.setAttribute('style', `${inline ?? ''};display:none !important`)
      const style = getComputedStyle(image)
      const width = style.width !== 'auto'
      const height = style.height !== 'auto'
      // an aspect-ratio set in CSS, not the `auto w / h` the attributes give
      const ratio = /\//.test(style.aspectRatio ?? '') && !/^auto/.test(style.aspectRatio ?? '')
      if (inline === null) image.removeAttribute('style')
      else image.setAttribute('style', inline)
      if ((width && height) || (ratio && (width || height))) continue
      unsized.push({ src, width: Math.round(rect.width), height: Math.round(rect.height) })
    }
    return { checked, unsized }
  })
}

const SHOWN = 4

/** On every visited page, every image in the flow has its space reserved before it loads. */
export default async function imageDimensions(visits: Visit[], _ctx: Context): Promise<Outcome> {
  const found = new Map<string, string>()
  let checked = 0
  for (const visit of visits) {
    const seen = visit.probe as { checked: number; unsized: Unsized[] } | undefined
    if (!seen) continue
    checked += seen.checked
    for (const image of seen.unsized)
      if (!found.has(image.src)) found.set(image.src, `${tail(pathOf(image.src))} (${image.width}×${image.height}, on ${pathOf(visit.final)})`)
  }
  if (found.size) {
    const list = [...found.values()]
    return {
      state: 'fail',
      evidence: `${list.length} image${list.length === 1 ? '' : 's'} with no width and height reserved, so the page shifts when they load: ${list.slice(0, SHOWN).join(', ')}${list.length > SHOWN ? '…' : ''}`,
    }
  }
  if (checked === 0) return { state: 'na', evidence: `no images in the page's flow on ${visits.length} page${visits.length === 1 ? '' : 's'}` }
  return { state: 'pass', evidence: `${checked} images on ${visits.length} pages, each with its width and height reserved` }
}
