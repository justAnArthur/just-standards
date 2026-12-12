import type { Page } from 'playwright-core'
import { type Context, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import { closeBanner } from 'just-standards/sdk/probe'
import type { ComputedStyleOf, DomDocument, DomElement } from 'just-standards/sdk/dom'

/** The slice of `Range` the probe reads: where an element's text itself ends, which a wide block box doesn't say. */
interface TextRange {
  selectNodeContents(node: DomElement): void
  getBoundingClientRect(): { left: number; right: number; width: number }
}
declare const document: DomDocument & { createRange(): TextRange }, getComputedStyle: ComputedStyleOf

/** WCAG 1.4.10's width: 320 CSS pixels, a 1280 px desktop at 400 % zoom. */
const WIDTH = 320
const HEIGHT = 640
/** Sub-pixel rounding and a scrollbar's gutter aren't a page that scrolls. */
const SLACK = 2
const SHOWN = 3

interface Reflow {
  /** the page asks to be laid out at the device's width (`width=device-width`); without it a phone lays it out 980 px wide and shrinks it */
  fits: boolean
  /** how far the page's content reaches past 320 px, when the page scrolls its overflow */
  overflow: number
  /** the elements reaching furthest past the right edge, widest first */
  wide: { what: string; right: number }[]
  /** text cut off at the right edge by a box that hides its overflow: the page itself, or a wrapper inside it */
  clipped: string[]
}

/**
 * In the page, at `width` CSS pixels: how far the content reaches past the right edge, and what reaches it. A phone
 * widens the layout to fit content that overflows, so the edge is `width`, not the window's current width.
 */
function measure([width, slack]: [number, number]): Reflow {
  const viewport = document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? ''
  const fits = /width\s*=\s*device-width/i.test(viewport)
  const describe = (el: DomElement) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : ''
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : cls ? `.${cls}` : ''}`
  }
  /** The nearest box below the body that scrolls its overflow, or hides it (`overflow-x: hidden` or `clip`). */
  const container = (el: DomElement) => {
    for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const { overflowX } = getComputedStyle(parent)
      if (overflowX === 'auto' || overflowX === 'scroll') return { scrolls: true, box: parent.getBoundingClientRect() }
      if (overflowX === 'hidden' || overflowX === 'clip') return { scrolls: false, box: parent.getBoundingClientRect() }
    }
    return undefined
  }
  // fixed elements (a closed off-canvas menu at left: 100%) never make a page scroll
  const fixed = (el: DomElement) => {
    for (let node: DomElement | null = el; node && node !== document.body; node = node.parentElement)
      if (getComputedStyle(node).position === 'fixed') return true
    return false
  }
  const hides = (el: DomElement) => ['hidden', 'clip'].includes(getComputedStyle(el).overflowX ?? '')
  const rootHides = hides(document.documentElement) || hides(document.body)
  const wide: { what: string; right: number }[] = []
  const clipped: string[] = []
  for (const el of document.querySelectorAll('body *')) {
    const box = el.getBoundingClientRect()
    if (box.width === 0 || fixed(el)) continue
    if (!el.checkVisibility?.({ checkOpacity: false, checkVisibilityCSS: true })) continue
    const inside = container(el)
    // a box the visitor can scroll (a wide table, a map) keeps its content reachable: WCAG 1.4.10 allows it
    if (inside?.scrolls) continue
    if (!inside && !rootHides) {
      if (box.right > width + slack) wide.push({ what: describe(el), right: Math.round(box.right) })
      continue
    }
    // a box that hides its overflow (the page itself, or a wrapper one level down) loses what runs past its edge: text cut
    // off. Its visible part ends at its own right edge or the screen's, whichever comes first.
    const left = inside ? Math.max(0, inside.box.left) : 0
    const right = inside ? Math.min(width, inside.box.right) : width
    if (el.firstElementChild || !el.innerText?.trim() || box.right <= right + slack || box.left >= right - slack) continue
    // the text, not its block: a heading's box may reach past the edge while its words end well before it
    const range = document.createRange()
    range.selectNodeContents(el)
    const text = range.getBoundingClientRect()
    if (text.width === 0 || text.right <= right + slack || text.left >= right - slack) continue
    // inside a wrapper, text that would fit if moved (a carousel's next slide, peeking in) isn't lost: only text wider
    // than the visible part can never be read
    if (inside && text.width <= right - left + slack) continue
    if (clipped.length < 6) clipped.push(`${describe(el)} "${el.innerText.trim().replace(/\s+/g, ' ').slice(0, 30)}"`)
  }
  wide.sort((x, y) => y.right - x.right)
  const overflow = rootHides ? 0 : Math.max(0, Math.max(...wide.map(el => el.right), width) - width)
  return { fits, overflow, wide: wide.slice(0, 12), clipped }
}

/** Narrows the page to 320 CSS pixels (the phone viewport, so its media queries apply), lets it lay out again, and measures. */
export async function probe(page: Page) {
  await closeBanner(page)
  await page.setViewportSize({ width: WIDTH, height: HEIGHT })
  await page.waitForTimeout(400)
  return await page.evaluate(measure, [WIDTH, SLACK] as [number, number])
}

/**
 * At 320 CSS pixels wide, every sampled page fits: it doesn't scroll sideways. Content in its own scrolling box (a data
 * table, a map, a carousel) is allowed, as WCAG 1.4.10 allows content that needs two dimensions.
 */
export default async function reflow(visits: Visit[], _ctx: Context): Promise<Outcome> {
  const problems: string[] = []
  const unmeasured: string[] = []
  for (const visit of visits) {
    const found = visit.probe as Reflow | undefined
    const path = pathOf(visit.final)
    if (!found) return { state: 'error', evidence: `${path}: the page couldn't be measured at ${WIDTH} px` }
    // a page shrunk to fit instead of laid out for the phone can't reflow; accessibility/viewport names the tag
    if (!found.fits) {
      unmeasured.push(path)
      continue
    }
    if (found.clipped.length) problems.push(`${path}: text is cut off at the right edge, its overflow hidden (${found.clipped.slice(0, SHOWN).join(', ')})`)
    if (found.overflow <= SLACK) continue
    const what = [...new Set(found.wide.map(el => `${el.what} to ${el.right} px`))].slice(0, SHOWN).join(', ')
    problems.push(`${path}: scrolls ${found.overflow} px sideways (${what})`)
  }
  if (problems.length || unmeasured.length)
    return {
      state: 'fail',
      evidence: [
        problems.length && `at ${WIDTH} CSS px wide: ${problems.join('; ')}`,
        unmeasured.length && `shrunk to fit, not reflowed (no width=device-width viewport): ${unmeasured.join(', ')}`,
      ]
        .filter(Boolean)
        .join('; '),
    }
  return { state: 'pass', evidence: `at ${WIDTH} CSS px wide, no page scrolls sideways or cuts text off` }
}
