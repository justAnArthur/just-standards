import type { Page } from 'playwright-core'
import type { Context, Focus, Outcome, Visit } from 'just-standards/sdk'
import { pngPixels } from 'just-standards/sdk/image'
import { closeBanner } from 'just-standards/sdk/probe'
import type { ComputedStyleOf, DomDocument, DomElement, DomField, StyleSheetConstructor } from 'just-standards/sdk/dom'

declare const document: DomDocument,
  innerHeight: number,
  innerWidth: number,
  scrollY: number,
  getComputedStyle: ComputedStyleOf,
  CSSStyleSheet: StyleSheetConstructor
declare const window: {
  __stdLook?: { el: DomElement; raw: string; seen: string; colours: Colours[] }
  __stdInvisible?: DomElement[]
  __stdHeld?: DomElement
  __stdLooked?: DomElement[]
  scrollTo(x: number, y: number): void
}

/** The colours a focus style is drawn in, parsed from the computed style: null where nothing is drawn. */
type Colour = [number, number, number]
interface Colours {
  outline: Colour | null
  shadows: Colour[]
  borders: (Colour | null)[]
  background: Colour | null
  text: Colour | null
  underline: boolean
}

const TARGETS = 20
const SHOWN = 4
/** Tab presses in a row inside one frame, to the end of the run, that mean focus never came back to the page. */
const FRAME_HELD = 20

interface Probe {
  /** the cookie banner's button clicked first, so Tab starts on the page itself */
  dismissed?: string
  /** what Tab must reach, with its place in document order */
  targets: { id: string; tag: string; text: string; order: number }[]
  /** elements Tab can stop on */
  tabbable: number
  /** stops whose focus style changes only in ways nobody sees (a transparent outline or shadow), and whose pixels show no ring */
  invisible?: string[]
  /** stops whose styles changed only in transparent colours, and whose pixels the probe couldn't judge */
  unlooked?: string[]
}

/**
 * The probe marks each element it looked at with a `looked` token in its `data-std-target`, each it saw draw a focus
 * ring with a `ring` token, and each whose styles changed a colour by 3:1 on focus with a `styled` token, beside the target id the element may have: the engine records that attribute on the element's
 * own Tab stop, so a verdict belongs to that element and never to another one with the same name.
 */
const RING = 'ring'
const LOOKED = 'looked'
const marksOf = (stop: Focus) => (stop.target ?? '').split(' ').filter(Boolean)
const STYLED = 'styled'
const targetOf = (stop: Focus) => marksOf(stop).find(mark => mark !== RING && mark !== LOOKED && mark !== STYLED)
/** Focus shows on the element: its pixels drew a ring, or, while it is in view, its styles changed a colour by 3:1. */
const ringed = (stop: Focus) => marksOf(stop).includes(RING) || (stop.shown && marksOf(stop).includes(STYLED))
/** Whether the probe looked at this very element: one a script put in after it (a block rendered again) it never saw. */
const looked = (stop: Focus) => marksOf(stop).includes(LOOKED)
/** The band around the element's edge a focus ring is drawn in: this far outside it (an outline offset, a ring a field's
 * wrapper draws around its input, ryanair.com's)… */
const PAD = 24
/** …and this far inside it (a border or a background that changes). */
const INSET = 2
/** Sides of the band that must change: a ring goes around, a menu opening below the element doesn't. */
const SIDES = 3

/** In the page: marks what Tab must reach, the visible header links and buttons and the form controls of the first two screens. */
function markTargets(max: number) {
  const shown = (el: DomField) =>
    !el.closest('[inert],[aria-hidden=true]') &&
    !el.disabled &&
    el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) &&
    el.getBoundingClientRect().width > 1
  // a form's spam honeypot sits out of the Tab order or off the page (left:-9999px) on purpose: not a control to reach.
  // A header link out of the Tab order stays a target: that is the failure.
  const honeypot = (el: DomElement) => {
    const box = el.getBoundingClientRect()
    return el.tabIndex < 0 || box.right <= 0 || box.left >= innerWidth || box.bottom + scrollY <= 0
  }
  // a control parked beside the page (a keyboard-shortcut helper at left:-2000px) is no header control a visitor sees
  const offPage = (el: DomElement) => {
    const box = el.getBoundingClientRect()
    return box.right <= 0 || box.left >= innerWidth
  }
  // an option of a composite widget (a radio group, tabs, a menu) with a roving tabindex: Tab stops once on the widget, on
  // the option that keeps tabindex 0, and the arrow keys move between the rest (WAI-ARIA APG)
  const OPTION = '[role=radio],[role=tab],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=treeitem],[role=gridcell]'
  const roving = (el: DomElement) => {
    if (el.tabIndex >= 0 || !el.matches(OPTION)) return false
    const widget =
      el.closest('[role=radiogroup],[role=tablist],[role=menu],[role=menubar],[role=listbox],[role=tree],[role=grid],[role=toolbar]') ?? el.parentElement
    return !!widget && [...widget.querySelectorAll(OPTION)].some(option => option !== el && option.tabIndex >= 0)
  }
  // the page's navigation is the one at the top: a footer's nav lies beyond any Tab budget and is not "the menu"
  const header = [...document.querySelectorAll('header a[href], nav a[href], header button, [role=banner] a[href], [role=banner] button')].filter(
    el => el.getBoundingClientRect().top + scrollY < innerHeight * 2 && !offPage(el) && !roving(el),
  )
  const forms = [
    ...document.querySelectorAll(
      'main input:not([type=hidden]), main select, main textarea, main button, form input:not([type=hidden]), form select, form textarea',
    ),
  ].filter(el => el.getBoundingClientRect().top + scrollY < innerHeight * 2 && !honeypot(el))
  // Tab stops once in a radio group: on its checked radio, or on the first when none is checked
  const radios = [...document.querySelectorAll('input[type=radio][name]')] as DomField[]
  const stopOf = (radio: DomField) => {
    const group = radios.filter(other => other.name === radio.name && other.closest('form') === radio.closest('form') && shown(other))
    return group.find(other => other.matches(':checked')) ?? group[0] ?? radio
  }
  // where each control sits in the Tab sequence's document order, to tell a skipped target from one past the Tab budget
  const order = new Map([...document.querySelectorAll('a[href], button, input, select, textarea, summary, iframe, [tabindex]')].map((el, i) => [el, i]))
  const seen = new Set()
  const targets: { id: string; tag: string; text: string; order: number }[] = []
  for (const control of [...header, ...forms] as DomField[]) {
    const el = control.matches('input[type=radio][name]') ? stopOf(control) : control
    if (seen.has(el) || targets.length >= max || !shown(el)) continue
    seen.add(el)
    const id = String(targets.length)
    el.setAttribute('data-std-target', id)
    const label =
      el.labels?.[0]?.innerText ||
      el.getAttribute('aria-label') ||
      el.innerText ||
      el.getAttribute('placeholder') ||
      el.getAttribute('name') ||
      el.getAttribute('title') ||
      ''
    targets.push({ id, tag: el.tagName.toLowerCase(), text: String(label).replace(/\s+/g, ' ').trim().slice(0, 40), order: order.get(el) ?? 0 })
  }
  const tabbable = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [tabindex], summary, iframe')].filter(
    el => el.tabIndex >= 0 && shown(el),
  ).length
  return { targets, tabbable }
}
/** How long, at most, to wait for the focused element to come to rest: a carousel slides it into view after focus. */
const SETTLE_MS = 1000
/** How often to measure where it is meanwhile. */
const SETTLE_STEP_MS = 50
/**
 * How long the probe looks for rings in all: the visit is cut off at 90 s, and the engine's own Tab run and the page's
 * load come on top. Stops past it aren't looked at: an error if nothing else shows their focus, never a pass.
 */
const LOOK_BUDGET_MS = 45_000
/** How long the blurred band must hold still: what changes by itself in it (a video, a GIF) says nothing about focus. */
const STILL_MS = 150

/**
 * In the page: Tab starts from the top, transitions don't blur what focus looks like, and focus scrolls its element into
 * view at once, as the engine's own Tab run does: a smooth scroll would leave the element off screen when its ring is looked at.
 */
function fromTheTop() {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(
    '*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;animation-duration:0s!important;scroll-behavior:auto!important}',
  )
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  document.activeElement?.blur?.()
  const start = document.createElement('span')
  start.tabIndex = -1
  start.id = '__std-look'
  document.body.prepend(start)
  start.focus()
  window.scrollTo(0, 0)
  window.__stdInvisible = []
  window.__stdLook = undefined
}

/**
 * In the page, after a Tab: compares the stop before with how it looks now that focus left it. A change that shows only in
 * transparent colours (`outline: 2px solid transparent`, a shadow with no alpha) is a focus style nobody sees.
 */
function look(last: boolean) {
  const clear = (value: string) => /^rgba\([^)]*,\s*0(\.0+)?\)$|^transparent$/.test(value.trim())
  const shadows = (value: string) =>
    value === 'none'
      ? 'none'
      : value
          .split(/,(?![^(]*\))/)
          .filter(shadow => !/rgba\([^)]*,\s*0(\.0+)?\)|transparent/.test(shadow))
          .join(',') || 'none'
  const snap = (el: DomElement) => {
    const s = getComputedStyle(el)
    const outline = `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor} ${s.outlineOffset}`
    const props = [s.boxShadow, s.borderTopColor, s.borderBottomColor, s.backgroundColor, s.color, s.textDecorationLine, s.opacity, s.transform]
    const raw = [outline, ...props].join('|')
    const drawn = s.outlineStyle === 'none' || s.outlineWidth === '0px' || clear(s.outlineColor) ? 'none' : outline
    const colours = [s.borderTopColor, s.borderBottomColor, s.backgroundColor].map(c => (clear(c) ? 'transparent' : c))
    const seen = [drawn, shadows(s.boxShadow), ...colours, s.color, s.textDecorationLine, s.opacity, s.transform].join('|')
    return { raw, seen }
  }
  // the same floor as the pixels' (VISIBLE_DELTA, 15): a style shows focus when a colour it draws differs visibly, an
  // outline or a shadow from what is behind it, a border, background or text colour from its own unfocused value
  const rgb = (value: string | undefined): Colour | null => {
    const match = /rgba?\(([^)]+)\)/.exec(value ?? '')
    if (!match) return null
    const [r = 0, g = 0, b = 0, a = 1] = (match[1] ?? '')
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number)
    return a < 0.1 ? null : [r, g, b]
  }
  // CIE L*a*b* of an sRGB colour (D65), for the distance between two colours as the eye sees it
  const lab = ([r, g, b]: Colour) => {
    const [lr, lg, lb] = [r, g, b].map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)) as Colour
    const xyz = [
      (0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047,
      0.2126 * lr + 0.7152 * lg + 0.0722 * lb,
      (0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883,
    ].map(t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)) as Colour
    return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])]
  }
  const apart = (one: Colour, two: Colour) => {
    const [a, b] = [lab(one), lab(two)]
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  }
  const backdrop = (el: DomElement | null): Colour => {
    for (let node = el; node; node = node.parentElement) {
      const colour = rgb(getComputedStyle(node).backgroundColor)
      if (colour) return colour
    }
    return [255, 255, 255]
  }
  const coloursOf = (el: DomElement | null): Colours => {
    if (!el) return { outline: null, shadows: [], borders: [], background: null, text: null, underline: false }
    const s = getComputedStyle(el)
    return {
      outline: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth ?? '0') >= 1 ? rgb(s.outlineColor) : null,
      shadows: (s.boxShadow === 'none' ? [] : ((s.boxShadow ?? '').match(/rgba?\([^)]+\)/g) ?? [])).map(rgb).filter((c): c is Colour => !!c),
      borders: [
        [s.borderTopColor, s.borderTopWidth],
        [s.borderBottomColor, s.borderBottomWidth],
      ].map(([colour, width]) => (parseFloat(width ?? '0') >= 1 ? rgb(colour) : null)),
      background: rgb(s.backgroundColor),
      text: rgb(s.color),
      underline: (s.textDecorationLine ?? '').includes('underline'),
    }
  }
  const family = (el: DomElement) => [el, el.parentElement, el.firstElementChild]
  const shows = (focused: Colours, now: Colours, behind: Colour) =>
    (!!focused.outline && apart(focused.outline, now.outline ?? behind) >= 15 && apart(focused.outline, behind) >= 15) ||
    focused.shadows.some(colour => apart(colour, behind) >= 15 && !now.shadows.some(other => apart(colour, other) < 2)) ||
    focused.borders.some((colour, i) => !!colour && apart(colour, now.borders[i] ?? behind) >= 15) ||
    (!!focused.background && apart(focused.background, now.background ?? behind) >= 15) ||
    (!!focused.text && !!now.text && apart(focused.text, now.text) >= 15) ||
    (focused.underline && !now.underline && !!focused.text && apart(focused.text, behind) >= 15)
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  const before = window.__stdLook
  if (before && before.el !== active) {
    const now = snap(before.el)
    if (now.raw !== before.raw && now.seen === before.seen) {
      window.__stdInvisible?.push(before.el)
    }
    const nodes = family(before.el)
    if (nodes.some((node, i) => node && shows(before.colours[i]!, coloursOf(node), backdrop(node.parentElement ?? node))))
      before.el.setAttribute('data-std-target', [before.el.getAttribute('data-std-target'), 'styled'].filter(Boolean).join(' '))
  }
  window.__stdLook =
    active && active !== document.body && active.id !== '__std-look' && !last
      ? { el: active, ...snap(active), colours: family(active).map(coloursOf) }
      : undefined
  if (!last) return { invisible: [], unlooked: [] }
  // a transparent outline beside a ring the pixels show (a wrapper's ring, the element coming into view) is fine; one
  // whose pixels weren't judged can't be called invisible
  const marks = (el: DomElement) => (el.getAttribute('data-std-target') ?? '').split(' ')
  const labelOf = (el: DomElement) =>
    `"${String(el.innerText || el.getAttribute('aria-label') || el.tagName)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40)}" (${el.tagName.toLowerCase()})`
  const plain = [...new Set(window.__stdInvisible ?? [])].filter(el => !marks(el).includes('ring') && !marks(el).includes('styled'))
  return { invisible: plain.filter(el => marks(el).includes('looked')).map(labelOf), unlooked: plain.filter(el => !marks(el).includes('looked')).map(labelOf) }
}

/** In the page: the box focus is drawn around, or null when none shows; a visually hidden input (a custom checkbox) is looked at on its label. */
function focusedBox() {
  let el = document.activeElement
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
  if (!el || el === document.body || el.id === '__std-look' || el.tagName === 'IFRAME') return null
  const field = el as DomField
  const visible = (box: { width: number; height: number; bottom: number; right: number; top: number; left: number }) =>
    box.width >= 2 && box.height >= 2 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth
  // a transparent or empty control (a custom radio, a stretched link) shows focus on its label or wrapper: the first of
  // them with a box on screen, else its own transparent box, where the visible circle or card is drawn
  const own = el.getBoundingClientRect()
  const candidates = visible(own) && Number(getComputedStyle(el).opacity) > 0.05 ? [el] : [field.labels?.[0], el.parentElement, el]
  const drawn = candidates.find(candidate => candidate && visible(candidate.getBoundingClientRect()))
  if (!drawn) return null
  const box = drawn.getBoundingClientRect()
  // its corners' rounding, which a ring follows: a pill's ends curve away from the straight run of its sides
  const style = getComputedStyle(drawn)
  const short = Math.min(box.width, box.height)
  const radius = Math.max(
    ...[style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius].map(value =>
      value.trim().endsWith('%') ? (parseFloat(value) / 100) * short : parseFloat(value) || 0,
    ),
  )
  return { x: box.left, y: box.top, width: box.width, height: box.height, radius: Math.min(radius, short / 2), vw: innerWidth, vh: innerHeight }
}

type Clip = { x: number; y: number; width: number; height: number }

/**
 * How far apart (CIE76 ΔE) a colour must change to show focus. WCAG 2.4.7 asks for a visible indicator and sets no
 * measure; a luminance contrast such as 2.4.13's 3:1 (AAA) misses changes of hue a visitor plainly sees (nhs.uk's pale
 * blue button turning yellow is 1.1:1), so the floor is a colour difference: 15, some six times what an eye can just tell
 * apart. A ring a shade off a white page (#f2f2f2, ΔE 4) shows nothing.
 */
const VISIBLE_DELTA = 15

/** CIE L*a*b* of an sRGB colour (D65). */
function lab(red: number, green: number, blue: number): [number, number, number] {
  const [r, g, b] = [red, green, blue].map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  const [x, y, z] = [
    (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047,
    0.2126 * r + 0.7152 * g + 0.0722 * b,
    (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883,
  ].map(t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)) as [number, number, number]
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

/** How many pixels change between two screenshots of one clip by at least VISIBLE_DELTA. */
function visiblyChanged(before: Buffer, after: Buffer) {
  if (before.equals(after)) return 0
  const [a, b] = [pngPixels(before), pngPixels(after)]
  let count = 0
  for (let i = 0; i < a.rgba.length; i += 4) {
    if (a.rgba[i] === b.rgba[i] && a.rgba[i + 1] === b.rgba[i + 1] && a.rgba[i + 2] === b.rgba[i + 2]) continue
    const [one, two] = [lab(a.rgba[i]!, a.rgba[i + 1]!, a.rgba[i + 2]!), lab(b.rgba[i]!, b.rgba[i + 1]!, b.rgba[i + 2]!)]
    if (Math.hypot(one[0] - two[0], one[1] - two[1], one[2] - two[2]) >= VISIBLE_DELTA) count++
  }
  return count
}

/** The box itself, inside the viewport. */
function insideOf(box: Clip & { vw: number; vh: number }): Clip {
  const left = Math.max(0, Math.floor(box.x))
  const top = Math.max(0, Math.floor(box.y))
  return { x: left, y: top, width: Math.min(box.vw, Math.ceil(box.x + box.width)) - left, height: Math.min(box.vh, Math.ceil(box.y + box.height)) - top }
}

/**
 * The four sides of the band around a box, inside the viewport, each with how many pixels must change visibly for it to
 * show a ring (a 1 px line as long as the straight, visible run of the element's side: its rounded corners and what lies
 * off screen left out), and whether the viewport cuts off its outside, where a ring drawn outside the element can't show.
 */
function bandOf(box: Clip & { radius: number; vw: number; vh: number }): (Clip & { need: number; cut: boolean })[] {
  const { x, y, width, height, radius, vw, vh } = box
  const across = Math.min(x + width, vw) - Math.max(x, 0) - 2 * radius
  const down = Math.min(y + height, vh) - Math.max(y, 0) - 2 * radius
  const sides = [
    { x: x - PAD, y: y - PAD, width: width + 2 * PAD, height: PAD + INSET, need: across, cut: y < INSET },
    { x: x - PAD, y: y + height - INSET, width: width + 2 * PAD, height: PAD + INSET, need: across, cut: y + height > vh - INSET },
    { x: x - PAD, y, width: PAD + INSET, height, need: down, cut: x < INSET },
    { x: x + width - INSET, y, width: PAD + INSET, height, need: down, cut: x + width > vw - INSET },
  ]
  return sides
    .map(side => {
      const left = Math.max(0, Math.floor(side.x))
      const top = Math.max(0, Math.floor(side.y))
      return {
        x: left,
        y: top,
        width: Math.min(box.vw, Math.ceil(side.x + side.width)) - left,
        height: Math.min(box.vh, Math.ceil(side.y + side.height)) - top,
        need: Math.max(1, Math.floor(side.need)),
        cut: side.cut,
      }
    })
    .filter(side => side.width >= 1 && side.height >= 1)
}

/** In the page: where the focused element is now. */
function placeOfFocus() {
  let el = document.activeElement
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
  const box = el?.getBoundingClientRect()
  return box ? `${box.left},${box.top},${box.width},${box.height}` : ''
}

/** Waits until the focused element stops moving (a script sliding a carousel to it), or SETTLE_MS have passed. */
async function settle(page: Page) {
  let place = await page.evaluate(placeOfFocus)
  for (let waited = 0; waited < SETTLE_MS; waited += SETTLE_STEP_MS) {
    await page.waitForTimeout(SETTLE_STEP_MS)
    const now = await page.evaluate(placeOfFocus)
    if (now === place) return true
    place = now
  }
  return false
}

/**
 * Whether focus on the element Tab just reached draws an indicator a visitor sees, once it has come to rest: the band
 * around its edge and its own box, focused, then blurred (the caret hidden) twice, then focused again so Tab goes on from
 * it. It counts when the change goes around the element, on at least three sides (a ring, not a menu opening below it),
 * or shows inside the element's own box (an icon or a word changing colour), and only when the blurred shots hold still
 * (no video or GIF in them). The element is then marked, so the verdict is its own.
 */
async function drawRing(page: Page) {
  // Tab coming round to an element again (a short page, a cycle): its ring was looked for the first time
  const again = await page.evaluate(() => {
    let el = document.activeElement
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
    if (!el) return true
    const looked = (window.__stdLooked ??= [])
    if (looked.includes(el)) return true
    looked.push(el)
    return false
  })
  if (again) return
  // still moving after SETTLE_MS (a ticker, an endless animation): its pixels can't be judged, so it isn't marked looked
  if (!(await settle(page))) return
  const box = await page.evaluate(focusedBox)
  const band = box ? bandOf(box) : []
  // at rest and out of sight: looked at, and nothing shows
  if (!box || band.length < 2) return await markFocused(page, { ring: false })
  // and the element's own box: an icon or a word inside it that changes colour shows focus on it too
  const inside = insideOf(box)
  const clips = [...band.map(({ need: _, cut: __, ...clip }) => clip), inside]
  // one screenshot pixel per CSS pixel, so the floors below are in CSS pixels
  const shoot = () => Promise.all(clips.map(clip => page.screenshot({ clip, animations: 'disabled', caret: 'hide', scale: 'css' })))
  const focused = await shoot()
  await page.evaluate(() => {
    // the element focus is on, inside a web component's shadow root too: the engine records that one, not its host
    let held = document.activeElement
    while (held?.shadowRoot?.activeElement) held = held.shadowRoot.activeElement
    window.__stdHeld = held ?? undefined
    held?.blur?.()
  })
  const blurred = await shoot()
  // a side shows a ring when a line of it as long as the side changes visibly; the inside, when a line across it does
  const shown = clips.map((clip, i) => visiblyChanged(focused[i] as Buffer, blurred[i] as Buffer) >= (band[i]?.need ?? Math.min(clip.width, clip.height)))
  const sides = shown.slice(0, band.length).filter(Boolean).length
  // three sides, or as many as the viewport leaves room outside for, and never fewer than two
  const room = band.filter(side => !side.cut).length
  const ring = sides >= Math.max(2, Math.min(SIDES, room)) || shown[band.length] === true
  // a change seen only while the blurred shots hold still is focus; one that doesn't hold still can't be judged
  const still = !ring || (await page.waitForTimeout(STILL_MS).then(shoot)).every((shot, i) => shot.equals(blurred[i] as Buffer))
  await page.evaluate(() => window.__stdHeld?.focus())
  if (still) await markFocused(page, { ring })
}

/** Marks the element focus is on as looked at, and as drawing a ring when it does: the verdict is that element's own. */
async function markFocused(page: Page, { ring }: { ring: boolean }) {
  await page.evaluate(ring => {
    let el = document.activeElement
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
    if (el) el.setAttribute('data-std-target', [el.getAttribute('data-std-target'), 'looked', ring ? 'ring' : ''].filter(Boolean).join(' '))
  }, ring)
}

/** Looks at as many Tab stops as the engine records, so every stop it judges has had its ring looked for. */
export async function probe(page: Page, _visit: Visit, { item }: Context): Promise<Probe> {
  const looks = item.check.kind === 'browser' ? item.check.keyboard?.tabs : undefined
  if (!looks) throw new Error(`${item.key} records no Tab stops (check.keyboard.tabs)`)
  const dismissed = await closeBanner(page)
  const marked = await page.evaluate(markTargets, TARGETS)
  await page.evaluate(fromTheTop)
  const started = Date.now()
  for (let i = 0; i < looks; i++) {
    await page.keyboard.press('Tab')
    await page.evaluate(look, false)
    // past the budget the visit must still finish: the stops left aren't looked at, and say so
    if (Date.now() - started < LOOK_BUDGET_MS) await drawRing(page)
  }
  await page.evaluate(() => document.activeElement?.blur?.())
  const { invisible, unlooked } = await page.evaluate(look, true)
  await page.evaluate(() => document.getElementById('__std-look')?.remove())
  await backToTheTop(page)
  return { ...dismissed, ...marked, invisible, unlooked }
}

/** How long the controls Tab must reach have to hold still at the top before the engine's own Tab run starts. */
const REST_MS = 300
/** How long, at most, to wait for them. */
const BACK_MS = 2000

/** In the page: where the controls Tab must reach are. */
function placeOfTargets() {
  return [...document.querySelectorAll('[data-std-target]')]
    .map(el => {
      const box = el.getBoundingClientRect()
      return `${box.left},${box.top},${box.width},${box.height}`
    })
    .join('|')
}

/**
 * Leaves the page as the probe found it, at the top with its header as it shows there: the probe's Tabs scrolled to the
 * bottom, where a header may fold its utility links away (`display: none`) until a scroll handler brings them back.
 */
async function backToTheTop(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0))
  let place = await page.evaluate(placeOfTargets)
  let still = 0
  for (let waited = 0; waited < BACK_MS && still < REST_MS; waited += SETTLE_STEP_MS) {
    await page.waitForTimeout(SETTLE_STEP_MS)
    const now = await page.evaluate(placeOfTargets)
    still = now === place ? still + SETTLE_STEP_MS : 0
    place = now
  }
}

const name = (stop: Focus) => `"${stop.text || stop.href || stop.tag}" (${stop.tag})`

/** The first element focus stays on: three Tabs in a row, or a cycle of a few elements outside a dialog. */
function trapOf(stops: Focus[], tabbable: number) {
  for (let i = 2; i < stops.length; i++) {
    const [a, b, c] = [stops[i - 2]!, stops[i - 1]!, stops[i]!]
    // focus moving inside a frame (a video player's controls) leaves the page's focus on the frame: not a trap
    if (a.none || a.frame || a.key !== b.key || b.key !== c.key) continue
    // A native date or time input takes a Tab per part (day, month, year): three in a row is normal there, four is a trap.
    if (a.tag === 'input' && stops[i + 1]?.key !== a.key) continue
    return `focus stays on ${name(a)}`
  }
  const tail = stops.slice(-20)
  const keys = new Set(tail.map(stop => stop.key))
  if (stops.length >= 30 && keys.size <= 4 && keys.size < tabbable && !tail.some(stop => stop.none) && !tail.every(stop => stop.dialog)) {
    return `focus cycles through ${[...new Map(tail.map(stop => [stop.key, stop])).values()].map(name).join(', ')} only`
  }
}

/** Tab reaches the header's links and buttons and the first forms' controls, every stop shows focus, and nothing traps it. */
export default async function keyboardNav([visit]: Visit[], _ctx: Context): Promise<Outcome> {
  const stops = visit?.keyboard ?? []
  const { targets, tabbable, dismissed, invisible = [], unlooked = [] } = (visit?.probe ?? { targets: [], tabbable: 0 }) as Probe
  const on = stops.filter(stop => !stop.none)
  if (on.length === 0) return { state: 'fail', evidence: `${stops.length} Tab presses focused nothing on the page` }
  // focus held inside a frame to the end (a consent message in an iframe the banner closer can't reach): what is beyond
  // it was never seen, so nothing can be said about it
  const held = stops.length - stops.findLastIndex(stop => !(stop.frame && stop.key === stops.at(-1)?.key)) - 1
  if (held >= FRAME_HELD)
    return {
      state: 'error',
      evidence: `focus stayed inside a frame for the last ${held} of ${stops.length} Tab presses; the check can't look into it or past it`,
    }

  const failures: string[] = []
  const reached = new Set(on.map(targetOf).filter(Boolean))
  // a target counts as missed only when Tab went past it to a later one: one beyond the Tab budget wasn't tried
  const last = Math.max(-1, ...targets.filter(target => reached.has(target.id)).map(target => target.order))
  const missed = targets.filter(target => !reached.has(target.id) && (target.order < last || reached.size === 0))
  const untried = targets.filter(target => !reached.has(target.id) && !missed.includes(target)).length
  if (missed.length) {
    failures.push(
      `${stops.length} Tab presses never reach ${missed
        .slice(0, SHOWN)
        .map(t => `"${t.text || t.tag}" (${t.tag})`)
        .join(', ')}${missed.length > SHOWN ? ` and ${missed.length - SHOWN} more` : ''}`,
    )
  }
  // focus shows when the pixels show a change of 3:1 (decision 8), whatever the styles say: a style that changes to a
  // shade nobody sees is no focus. A stop the pixels weren't judged on is unjudged, even when its styles changed
  const plain = [...new Map(on.filter(stop => !stop.frame && !ringed(stop)).map(stop => [stop.key, stop])).values()]
  const unseen = plain.filter(looked)
  const unjudged = plain.filter(stop => !looked(stop))
  if (unseen.length) {
    const why = (stop: Focus) => (stop.shown ? '' : ', hidden or off screen')
    failures.push(
      `no visible focus on ${unseen
        .slice(0, SHOWN)
        .map(stop => `${name(stop)}${why(stop)}`)
        .join(', ')}${unseen.length > SHOWN ? ` and ${unseen.length - SHOWN} more` : ''}`,
    )
  }
  if (invisible.length) {
    failures.push(
      `focus is drawn in a transparent colour, so nobody sees it, on ${invisible.slice(0, SHOWN).join(', ')}${invisible.length > SHOWN ? ` and ${invisible.length - SHOWN} more` : ''}`,
    )
  }
  const trap = trapOf(stops, tabbable)
  if (trap) failures.push(trap)

  const first = dismissed ? ` after closing the cookie banner ("${dismissed}")` : ''
  if (failures.length) return { state: 'fail', evidence: `${failures.join('; ')}${first}` }
  const unsure = [...new Set([...unjudged.map(name), ...unlooked])]
  if (unsure.length)
    return {
      state: 'error',
      evidence: `${unsure.length} Tab stops (${unsure.slice(0, SHOWN).join(', ')}) couldn't be judged by their pixels: the page put them in after the check looked (a block rendered again), they never held still, or the check ran out of time to look${first}`,
    }
  const distinct = new Set(on.map(stop => stop.key)).size
  const beyond = untried ? ` (${untried} more lie beyond ${stops.length} Tab presses, not tried)` : ''
  return {
    state: 'pass',
    evidence: `Tab reaches all ${targets.length - untried} header and form controls it tried${beyond}; ${distinct} stops, each with visible focus${first}`,
  }
}
