import type { Page } from 'playwright-core'
import type { Context, Focus, Outcome, Visit } from 'just-standards/sdk'
import { closeBanner } from 'just-standards/sdk/probe'
import type { ComputedStyleOf, DomDocument, DomElement, DomField, StyleSheetConstructor } from 'just-standards/sdk/dom'

declare const document: DomDocument,
  innerHeight: number,
  innerWidth: number,
  scrollY: number,
  getComputedStyle: ComputedStyleOf,
  CSSStyleSheet: StyleSheetConstructor
declare const window: {
  __stdLook?: { el: DomElement; raw: string; seen: string }
  __stdInvisible?: DomElement[]
  __stdHeld?: DomElement
  scrollTo(x: number, y: number): void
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
  /** stops whose focus style changes only in ways nobody sees: a transparent outline or shadow */
  invisible?: string[]
}

/**
 * The probe marks each element it saw draw a focus ring with a `ring` token in its `data-std-target`, beside the target id
 * the element may have: the engine records that attribute on the element's own Tab stop, so a verdict belongs to that
 * element and never to another one with the same name.
 */
const RING = 'ring'
const marksOf = (stop: Focus) => (stop.target ?? '').split(' ').filter(Boolean)
const targetOf = (stop: Focus) => marksOf(stop).find(mark => mark !== RING)
const ringed = (stop: Focus) => marksOf(stop).includes(RING)
/** The band around the element's edge a focus ring is drawn in: this far outside it (an outline offset, a wrapper's ring)… */
const PAD = 8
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
  // the page's navigation is the one at the top: a footer's nav lies beyond any Tab budget and is not "the menu"
  const header = [...document.querySelectorAll('header a[href], nav a[href], header button, [role=banner] a[href], [role=banner] button')].filter(
    el => el.getBoundingClientRect().top + scrollY < innerHeight * 2,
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
/** Tab presses the probe makes to look at each stop's focus style closely. */
const LOOKS = 40
/** How long the blurred band must hold still: what changes by itself in it (a video, a GIF) says nothing about focus. */
const STILL_MS = 150

/** In the page: Tab starts from the top, and transitions don't blur what focus looks like. */
function fromTheTop() {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync('*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;animation-duration:0s!important}')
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
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  const before = window.__stdLook
  if (before && before.el !== active) {
    const now = snap(before.el)
    if (now.raw !== before.raw && now.seen === before.seen) {
      window.__stdInvisible?.push(before.el)
    }
  }
  window.__stdLook = active && active !== document.body && active.id !== '__std-look' && !last ? { el: active, ...snap(active) } : undefined
  if (!last) return []
  // a transparent outline beside a ring the pixels show (a wrapper's ring, the element coming into view) is fine
  const shown = (el: DomElement) => (el.getAttribute('data-std-target') ?? '').split(' ').includes('ring')
  const labelOf = (el: DomElement) =>
    `"${String(el.innerText || el.getAttribute('aria-label') || el.tagName)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40)}" (${el.tagName.toLowerCase()})`
  return [...new Set(window.__stdInvisible ?? [])].filter(el => !shown(el)).map(labelOf)
}

/** In the page: the box focus is drawn around, or null when none shows; a visually hidden input (a custom checkbox) is looked at on its label. */
function focusedBox() {
  let el = document.activeElement
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
  if (!el || el === document.body || el.id === '__std-look' || el.tagName === 'IFRAME') return null
  const field = el as DomField
  const visible = (box: { width: number; height: number; bottom: number; right: number; top: number; left: number }) =>
    box.width >= 2 && box.height >= 2 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth
  let box = el.getBoundingClientRect()
  if (!visible(box) || Number(getComputedStyle(el).opacity) <= 0.05) box = (field.labels?.[0] ?? el.parentElement ?? el).getBoundingClientRect()
  if (!visible(box)) return null
  return { x: box.left, y: box.top, width: box.width, height: box.height, vw: innerWidth, vh: innerHeight }
}

type Clip = { x: number; y: number; width: number; height: number }

/** The four sides of the band around a box, inside the viewport. */
function bandOf(box: Clip & { vw: number; vh: number }): Clip[] {
  const { x, y, width, height } = box
  const sides = [
    { x: x - PAD, y: y - PAD, width: width + 2 * PAD, height: PAD + INSET },
    { x: x - PAD, y: y + height - INSET, width: width + 2 * PAD, height: PAD + INSET },
    { x: x - PAD, y, width: PAD + INSET, height },
    { x: x + width - INSET, y, width: PAD + INSET, height },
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
      }
    })
    .filter(side => side.width >= 1 && side.height >= 1)
}

/**
 * Whether focus on the element Tab just reached draws a ring a visitor sees: the band around its edge focused, then
 * blurred (the caret hidden) twice, then focused again so Tab goes on from it. It counts only when the blurred band holds
 * still (no video or GIF beside it) and the change goes around the element, on at least three sides. The element is
 * then marked, so the verdict is its own.
 */
async function drawRing(page: Page) {
  const box = await page.evaluate(focusedBox)
  if (!box) return
  const band = bandOf(box)
  if (band.length < 2) return
  const shoot = () => Promise.all(band.map(clip => page.screenshot({ clip, animations: 'disabled', caret: 'hide' })))
  const focused = await shoot()
  await page.evaluate(() => {
    const held = document.activeElement
    window.__stdHeld = held ?? undefined
    held?.blur?.()
  })
  const blurred = await shoot()
  await page.waitForTimeout(STILL_MS)
  const again = await shoot()
  const still = blurred.every((shot, i) => shot.equals(again[i] as Buffer))
  const changed = blurred.filter((shot, i) => !shot.equals(focused[i] as Buffer)).length
  const ring = still && changed >= Math.min(SIDES, band.length)
  await page.evaluate(mark => {
    const held = window.__stdHeld
    if (mark && held) held.setAttribute('data-std-target', [held.getAttribute('data-std-target'), 'ring'].filter(Boolean).join(' '))
    held?.focus()
  }, ring)
}

export async function probe(page: Page): Promise<Probe> {
  const dismissed = await closeBanner(page)
  const marked = await page.evaluate(markTargets, TARGETS)
  await page.evaluate(fromTheTop)
  for (let i = 0; i < LOOKS; i++) {
    await page.keyboard.press('Tab')
    await page.evaluate(look, false)
    await drawRing(page)
  }
  await page.evaluate(() => document.activeElement?.blur?.())
  const invisible = await page.evaluate(look, true)
  await page.evaluate(() => document.getElementById('__std-look')?.remove())
  return { ...dismissed, ...marked, invisible }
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
  const { targets, tabbable, dismissed, invisible = [] } = (visit?.probe ?? { targets: [], tabbable: 0 }) as Probe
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
  const unseen = [...new Map(on.filter(stop => !stop.frame && (!stop.shown || stop.changes === false) && !ringed(stop)).map(stop => [stop.key, stop])).values()]
  if (unseen.length) {
    const why = (stop: Focus) => (stop.shown ? '' : ', off screen')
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
  const distinct = new Set(on.map(stop => stop.key)).size
  const beyond = untried ? ` (${untried} more lie beyond ${stops.length} Tab presses, not tried)` : ''
  return {
    state: 'pass',
    evidence: `Tab reaches all ${targets.length - untried} header and form controls it tried${beyond}; ${distinct} stops, each with visible focus${first}`,
  }
}
