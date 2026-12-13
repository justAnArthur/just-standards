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
  __stdLook?: { el: DomElement; raw: string; seen: string; colours: (Colours | null)[] }
  __stdInvisible?: DomElement[]
  __stdHeld?: DomElement
  __stdLooked?: DomElement[]
  scrollTo(x: number, y: number): void
}

/** The colours a focus style is drawn in, parsed from the computed style: null where nothing is drawn. */
type Colour = [number, number, number]
interface Colours {
  /** what is painted behind the element, the white canvas under its ancestors' backgrounds */
  behind: Colour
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
 * ring with a `ring` token, and each whose styles changed a colour's lightness by VISIBLE_LIGHTNESS on focus with a `styled` token, beside the target id the element may have: the engine records that attribute on the element's
 * own Tab stop, so a verdict belongs to that element and never to another one with the same name.
 */
const RING = 'ring'
const LOOKED = 'looked'
const marksOf = (stop: Focus) => (stop.target ?? '').split(' ').filter(Boolean)
const STYLED = 'styled'
const targetOf = (stop: Focus) => marksOf(stop).find(mark => mark !== RING && mark !== LOOKED && mark !== STYLED && !mark.includes('='))
/** A change an eye can tell but short of every floor: `short=<largest lightness change>/<largest colour difference>`. */
const shortOf = (stop: Focus) =>
  marksOf(stop)
    .find(mark => mark.startsWith('short='))
    ?.slice('short='.length)
    .split('/')
    .map(Number)
/** Focus shows on the element: its pixels drew a ring, or, while it is in view, its styles changed a colour's lightness by VISIBLE_LIGHTNESS. */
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
/** The shortest run of changed pixels along a side that counts as a line of a ring. */
const MIN_RUN = 4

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
  // the same floor as the pixels' (VISIBLE_LIGHTNESS, 15): a style shows focus when a colour it draws differs in
  // lightness by that much, an outline or a shadow from what is behind it, a border, background or text colour from its
  // own unfocused value. Colours are composited over what is behind them; behind a background image nothing is trusted.
  const rgba = (value: string | undefined) => {
    const match = /rgba?\(([^)]+)\)/.exec(value ?? '')
    if (!match) return null
    const [r = 0, g = 0, b = 0, a = 1] = (match[1] ?? '')
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number)
    return a <= 0 ? null : { colour: [r, g, b] as Colour, alpha: Math.min(1, a) }
  }
  const over = (value: string | undefined, behind: Colour): Colour | null => {
    const paint = rgba(value)
    return paint ? (paint.colour.map((c, i) => paint.alpha * c + (1 - paint.alpha) * behind[i]!) as Colour) : null
  }
  // CIE L*, the lightness the eye sees
  const lightness = ([r, g, b]: Colour) => {
    const y = [r, g, b]
      .map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0)
    return 116 * (y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116) - 16
  }
  const apart = (one: Colour, two: Colour) => Math.abs(lightness(one) - lightness(two))
  /** What is painted behind an element, its ancestors' backgrounds composited over the white canvas; null over an image. */
  const backdrop = (el: DomElement | null): Colour | null => {
    const layers: string[] = []
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.backgroundImage && style.backgroundImage !== 'none') return null
      layers.push(style.backgroundColor ?? '')
    }
    return layers.reduceRight<Colour>((behind, layer) => over(layer, behind) ?? behind, [255, 255, 255])
  }
  const coloursOf = (el: DomElement | null): Colours | null => {
    if (!el) return null
    const s = getComputedStyle(el)
    const behind = backdrop(el.parentElement)
    if (!behind || (s.backgroundImage && s.backgroundImage !== 'none')) return null
    const own = over(s.backgroundColor, behind)
    return {
      behind,
      outline: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth ?? '0') >= 1 ? over(s.outlineColor, behind) : null,
      shadows: (s.boxShadow === 'none' ? [] : ((s.boxShadow ?? '').match(/rgba?\([^)]+\)/g) ?? []))
        .map(shadow => over(shadow, behind))
        .filter((c): c is Colour => !!c),
      borders: [
        [s.borderTopColor, s.borderTopWidth],
        [s.borderBottomColor, s.borderBottomWidth],
      ].map(([colour, width]) => (parseFloat(width ?? '0') >= 1 ? over(colour, behind) : null)),
      background: own,
      text: over(s.color, own ?? behind),
      underline: (s.textDecorationLine ?? '').includes('underline'),
    }
  }
  const family = (el: DomElement) => [el, el.parentElement, el.firstElementChild]
  const shows = (focused: Colours | null, now: Colours | null) => {
    if (!focused || !now) return false
    const behind = now.behind
    return (
      (!!focused.outline && apart(focused.outline, now.outline ?? behind) >= 15 && apart(focused.outline, behind) >= 15) ||
      focused.shadows.some(colour => apart(colour, behind) >= 15 && !now.shadows.some(other => apart(colour, other) < 2)) ||
      focused.borders.some((colour, i) => !!colour && apart(colour, now.borders[i] ?? behind) >= 15) ||
      (!!focused.background && apart(focused.background, now.background ?? behind) >= 15) ||
      (!!focused.text && !!now.text && apart(focused.text, now.text) >= 15) ||
      (focused.underline && !now.underline && !!focused.text && apart(focused.text, now.background ?? behind) >= 15)
    )
  }
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  const before = window.__stdLook
  if (before && before.el !== active) {
    const now = snap(before.el)
    if (now.raw !== before.raw && now.seen === before.seen) {
      window.__stdInvisible?.push(before.el)
    }
    const nodes = family(before.el)
    if (nodes.some((node, i) => node && shows(before.colours[i] ?? null, coloursOf(node))))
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
  return {
    invisible: plain.filter(el => marks(el).includes('looked') && !marks(el).some(mark => mark.startsWith('short='))).map(labelOf),
    unlooked: plain.filter(el => !marks(el).includes('looked')).map(labelOf),
  }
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
 * How far a colour's lightness (CIE L*, 0 to 100) must move to show focus. WCAG 2.4.7 asks for a visible indicator and
 * sets no measure, so the floor is practice (the item's basis says so): lightness, which is what luminance contrast
 * measures, at a lower bar than 2.4.13's 3:1 (AAA). 15 lets through the focus styles a visitor plainly sees (nhs.uk's
 * dark bar and text, 23.5; GOV.UK's black bar, 96.7) and stops the ones nearly nobody does: a yellow ring on white
 * (#ffff00, 2.9; #ffeb3b, 7.9), a ring a shade off the page (#f2f2f2, 4.5).
 */
const VISIBLE_LIGHTNESS = 15

/**
 * The colour difference (CIEDE2000) a change over most of the control must reach: a whole-control fill shows focus by its
 * colour, at a lightness close to the page's (GOV.UK's grey turning yellow, ΔL* about 10), as a thin ring can't.
 */
const FILL_DIFFERENCE = 10
/** The share of the control's inside a fill must cover. */
const FILL_SHARE = 0.5
/** The smallest colour difference (CIEDE2000) an eye can tell, and the fewest pixels: below both, nothing changed. */
const NOTICEABLE = 1
const NOTICEABLE_PIXELS = 4

type Lab = [number, number, number]

/** CIE L*a*b* of an sRGB colour (D65). */
function labOf(red: number, green: number, blue: number): Lab {
  const linear = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = [linear(red), linear(green), linear(blue)]
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const [x, y, z] = [
    f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047),
    f(0.2126 * r + 0.7152 * g + 0.0722 * b),
    f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883),
  ]
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

/** CIEDE2000, the colour difference as an eye judges it. */
function difference([l1, a1, b1]: Lab, [l2, a2, b2]: Lab) {
  const rad = Math.PI / 180
  const c1 = Math.hypot(a1, b1)
  const c2 = Math.hypot(a2, b2)
  const cMean7 = ((c1 + c2) / 2) ** 7
  const g = 0.5 * (1 - Math.sqrt(cMean7 / (cMean7 + 25 ** 7)))
  const [ap1, ap2] = [a1 * (1 + g), a2 * (1 + g)]
  const [cp1, cp2] = [Math.hypot(ap1, b1), Math.hypot(ap2, b2)]
  const hue = (b: number, a: number) => (b === 0 && a === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360)
  const [hp1, hp2] = [hue(b1, ap1), hue(b2, ap2)]
  const dL = l2 - l1
  const dC = cp2 - cp1
  let dh = cp1 * cp2 === 0 ? 0 : hp2 - hp1
  if (dh > 180) dh -= 360
  else if (dh < -180) dh += 360
  const dH = 2 * Math.sqrt(cp1 * cp2) * Math.sin((dh / 2) * rad)
  const lMean = (l1 + l2) / 2
  const cMean = (cp1 + cp2) / 2
  let hMean = hp1 + hp2
  if (cp1 * cp2 !== 0) hMean = Math.abs(hp1 - hp2) > 180 ? (hp1 + hp2 + (hp1 + hp2 < 360 ? 360 : -360)) / 2 : (hp1 + hp2) / 2
  const t =
    1 - 0.17 * Math.cos((hMean - 30) * rad) + 0.24 * Math.cos(2 * hMean * rad) + 0.32 * Math.cos((3 * hMean + 6) * rad) - 0.2 * Math.cos((4 * hMean - 63) * rad)
  const sl = 1 + (0.015 * (lMean - 50) ** 2) / Math.sqrt(20 + (lMean - 50) ** 2)
  const sc = 1 + 0.045 * cMean
  const sh = 1 + 0.015 * cMean * t
  const rt = -2 * Math.sqrt(cMean ** 7 / (cMean ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hMean - 275) / 25) ** 2)) * rad)
  return Math.sqrt((dL / sl) ** 2 + (dC / sc) ** 2 + (dH / sh) ** 2 + rt * (dC / sc) * (dH / sh))
}

/** How two screenshots of one clip differ, pixel by pixel. */
interface Change {
  /** pixels whose lightness moves by VISIBLE_LIGHTNESS, and the columns and rows they span (a line, not a blob) */
  pixels: number
  columns: number
  rows: number
  /** pixels whose colour moves by FILL_DIFFERENCE, out of all of the clip's */
  filled: number
  area: number
  /** pixels that change noticeably at all, and the largest lightness and colour change seen */
  noticed: number
  lightness: number
  colour: number
}

function visiblyChanged(before: Buffer, after: Buffer): Change {
  const [a, b] = [pngPixels(before), pngPixels(after)]
  const change: Change = { pixels: 0, columns: 0, rows: 0, filled: 0, area: a.width * a.height, noticed: 0, lightness: 0, colour: 0 }
  if (before.equals(after)) return change
  const [columns, rows] = [new Set<number>(), new Set<number>()]
  for (let i = 0; i < a.rgba.length; i += 4) {
    if (a.rgba[i] === b.rgba[i] && a.rgba[i + 1] === b.rgba[i + 1] && a.rgba[i + 2] === b.rgba[i + 2]) continue
    const [one, two] = [labOf(a.rgba[i]!, a.rgba[i + 1]!, a.rgba[i + 2]!), labOf(b.rgba[i]!, b.rgba[i + 1]!, b.rgba[i + 2]!)]
    const light = Math.abs(one[0] - two[0])
    const colour = difference(one, two)
    change.lightness = Math.max(change.lightness, light)
    change.colour = Math.max(change.colour, colour)
    if (colour >= NOTICEABLE) change.noticed++
    if (colour >= FILL_DIFFERENCE) change.filled++
    if (light < VISIBLE_LIGHTNESS) continue
    change.pixels++
    columns.add((i / 4) % a.width)
    rows.add(Math.floor(i / 4 / a.width))
  }
  return { ...change, columns: columns.size, rows: rows.size }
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
function bandOf(box: Clip & { radius: number; vw: number; vh: number }): (Clip & { need: number; along: 'columns' | 'rows'; cut: boolean })[] {
  const { x, y, width, height, radius, vw, vh } = box
  // the straight run of each side in view, and never less than half of what of it is in view, nor MIN_RUN: a round
  // control has no straight run, and a few stray pixels (a badge) are no ring
  const [wide, tall] = [Math.min(x + width, vw) - Math.max(x, 0), Math.min(y + height, vh) - Math.max(y, 0)]
  const across = Math.max(wide - 2 * radius, wide / 2, MIN_RUN)
  const down = Math.max(tall - 2 * radius, tall / 2, MIN_RUN)
  const sides = [
    { x: x - PAD, y: y - PAD, width: width + 2 * PAD, height: PAD + INSET, need: across, along: 'columns' as const, cut: y < INSET },
    { x: x - PAD, y: y + height - INSET, width: width + 2 * PAD, height: PAD + INSET, need: across, along: 'columns' as const, cut: y + height > vh - INSET },
    { x: x - PAD, y, width: PAD + INSET, height, need: down, along: 'rows' as const, cut: x < INSET },
    { x: x + width - INSET, y, width: PAD + INSET, height, need: down, along: 'rows' as const, cut: x + width > vw - INSET },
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
        need: Math.floor(side.need),
        along: side.along,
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
  const clips = [...band.map(({ need: _, along: __, cut: ___, ...clip }) => clip), inside]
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
  const changes = clips.map((_, i) => visiblyChanged(focused[i] as Buffer, blurred[i] as Buffer))
  const within = changes[band.length] as Change
  const line = Math.min(inside.width, inside.height)
  // a side shows a ring when its change runs along it, over as many columns (top, bottom) or rows (left, right) as it needs
  const sides = band.filter((side, i) => (changes[i] as Change)[side.along] >= side.need).length
  // three sides, or as many as the viewport leaves room outside for, and never fewer than two
  const room = band.filter(side => !side.cut).length
  const ring =
    sides >= Math.max(2, Math.min(SIDES, room)) ||
    // inside the control: a line across its shorter side changes in lightness (an icon, a word)…
    within.pixels >= line ||
    // …or most of it changes colour (a whole-control fill: grey turning yellow)…
    within.filled >= FILL_SHARE * within.area ||
    // …or one side changes along its whole length (a bar) with a fill inside
    (sides >= 1 && within.filled >= line)
  // something an eye can tell changed, but short of every floor above: a person judges it
  const short = !ring && changes.reduce((sum, change) => sum + change.noticed, 0) >= NOTICEABLE_PIXELS
  // a change seen only while the blurred shots hold still is focus; one that doesn't hold still can't be judged
  const still = !(ring || short) || (await page.waitForTimeout(STILL_MS).then(shoot)).every((shot, i) => shot.equals(blurred[i] as Buffer))
  await page.evaluate(() => window.__stdHeld?.focus())
  if (!still) return
  const most = (key: 'lightness' | 'colour') => Math.round(Math.max(...changes.map(change => change[key])))
  await markFocused(page, { ring, short: short ? `short=${most('lightness')}/${most('colour')}` : undefined })
}

/** Marks the element focus is on as looked at, and as drawing a ring when it does: the verdict is that element's own. */
async function markFocused(page: Page, { ring, short }: { ring: boolean; short?: string }) {
  await page.evaluate(
    ([ring, short]) => {
      let el = document.activeElement
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
      if (el) el.setAttribute('data-std-target', [el.getAttribute('data-std-target'), 'looked', ring ? 'ring' : '', short ?? ''].filter(Boolean).join(' '))
    },
    [ring, short] as const,
  )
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
  // focus shows where the pixels or the styles change a colour's lightness by VISIBLE_LIGHTNESS (decision 8); a stop
  // neither shows is unseen if the probe looked at its pixels, and unjudged if it didn't
  const plain = [...new Map(on.filter(stop => !stop.frame && !ringed(stop)).map(stop => [stop.key, stop])).values()]
  const unseen = plain.filter(stop => looked(stop) && !shortOf(stop))
  const borderline = plain.filter(stop => looked(stop) && shortOf(stop))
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
  if (borderline.length) {
    const what = (stop: Focus) => {
      const [light = 0, colour = 0] = shortOf(stop) ?? []
      return `${name(stop)} (largest lightness change ${light}, colour difference ${colour})`
    }
    return {
      state: 'manual',
      evidence: `the change focus makes on ${borderline.slice(0, SHOWN).map(what).join(', ')}${borderline.length > SHOWN ? ` and ${borderline.length - SHOWN} more` : ''} falls short of what counts as visible focus here (a ring or a line whose lightness moves by ${VISIBLE_LIGHTNESS}, or a fill over most of the control whose colour moves by ${FILL_DIFFERENCE}), so a person decides whether it shows${first}`,
    }
  }
  const distinct = new Set(on.map(stop => stop.key)).size
  const beyond = untried ? ` (${untried} more lie beyond ${stops.length} Tab presses, not tried)` : ''
  return {
    state: 'pass',
    evidence: `Tab reaches all ${targets.length - untried} header and form controls it tried${beyond}; ${distinct} stops, each with visible focus${first}`,
  }
}
