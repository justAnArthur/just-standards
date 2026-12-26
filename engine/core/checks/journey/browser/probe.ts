// What the program itself asks of the page when a run ends: whether a cover stays, what a press does, what the page holds.
// The model has no part in it, and every click is one the model's rules allow.
import type { Dialog, ElementHandle, Page } from 'playwright-core'
import { type DomElement, keyOf, rankedLegalLinks } from '../../web/index.ts'
import { coverOf, type CoverButton, type Look, scrollTo, unanswered } from './cover.ts'
import { act, type Acted, leads, press, type Session, settle, type Snapshot, visibleTextOf } from './page.ts'
import type { Control, Cover, LastPage, PressEffects, UsableField } from '../run.ts'

/** More buttons than these in a cover, and it isn't said to stay. */
const MAX_PRESSES = 8
const MAX_FIELDS = 40
const LOADING_MS = 3000
/** Pixels around a control that are left out with it. */
const EDGE = 4

const handleOf = async (page: Page, ref: string) => (await page.getByRef(ref).elementHandles())[0]

/**
 * What covers `element` wherever it is scrolled to. A sticky header or footer covers one place only, so it is covered just
 * where it is so at the top, the bottom and the middle of the viewport, and the library's own click would not land either.
 */
async function lookAt(page: Page, element: ElementHandle): Promise<Look> {
  let look: Look | undefined
  for (const block of ['start', 'end', 'center'] as const) {
    await scrollTo(element, block)
    look = await coverOf(page, element)
    if (!look.measured || !look.covered) return look
  }
  const lands = await element.click({ trial: true, timeout: 3000 }).then(
    () => true,
    () => false,
  )
  return lands ? { ...look!, covered: false } : look!
}

/** A link that only tells of the site's rules or of who runs it: no way past a cover. */
const POLICY =
  /privacy|cookie|gdpr|terms|conditions|datenschutz|\bagb\b|richtlinie|ochran|osobn|súkrom|soukrom|zásad|zasad|podmien|podmín|podmin|конфиденц|персональн|услови/i

function waysPast(page: Page, { links }: Look) {
  const legal = new Set(rankedLegalLinks(links, new URL(page.url()).hostname))
  return links.some(({ href, text }) => !legal.has(href) && !POLICY.test(text) && !POLICY.test(new URL(href).pathname))
}

/** All that was refused so far: by the gate, whatever it was, and by the form fence. */
const refusals = ({ refused, refusedActions }: Session) => refused.length + refusedActions.length

/** A click of the mouse at a point where no link or button is. False where the gate or the fence stopped something of it. */
async function clickAt(session: Session, { x, y }: { x: number; y: number }) {
  const before = refusals(session)
  await session.page.mouse.click(x, y)
  await settle(session.page)
  return refusals(session) === before
}

/** Whether the click was not let do what it does: by the tools' rules, the form fence or the gate. */
async function barredPress(session: Session, target: ElementHandle, button: CoverButton) {
  const before = refusals(session)
  const acted = await press(session, target, { ref: '', role: 'button', name: button.name })
  if (!acted.refusal && !acted.failed) await settle(session.page)
  return { barred: !!acted.refusal || refusals(session) > before, failed: !!acted.failed }
}

/** One hit test, for between the presses: a control found free needs no second opinion. */
async function glanceAt(page: Page, element: ElementHandle) {
  await scrollTo(element, 'center')
  return coverOf(page, element)
}

/**
 * Whether the control at `ref` stays covered once Escape, every button of the cover the rules allow, and a click beside its
 * dialog (through the cover at the control, and in a corner) were tried, and a moment more has passed. `unsure`
 * where that can't be proven: nothing measured, a cover whose way through can't be told, or the page went elsewhere.
 */
export async function uncover(session: Session, ref: string): Promise<Omit<Cover, 'step'>> {
  const { page } = session
  const element = await handleOf(page, ref)
  const unproven = (control: Control, barred: CoverButton[] = []) => ({ control, stillCovered: false, barred, unsure: true })
  if (!element) return unproven({ name: '', field: false })
  let look = await lookAt(page, element)
  const control = { name: look.name, field: look.field }
  if (!look.measured) return unproven(control)
  if (!look.covered) return { control, stillCovered: false, barred: [] }

  const address = page.url()
  await page.keyboard.press('Escape')
  await settle(page)
  const tried = new Set<string>()
  const barred: CoverButton[] = []
  let unsure = false
  const beside = new Set<'control' | 'corner'>()
  for (let presses = 0; ;) {
    if (page.url() !== address) return unproven(control, barred)
    look = await glanceAt(page, element)
    if (!look.measured) return unproven(control, barred)
    if (!look.covered) return { control, stillCovered: false, barred }
    unsure ||= look.unsure || waysPast(page, look)
    // one of two buttons alike is another one
    const seen = new Map<string, number>()
    const keys = look.buttons.map(({ name }) => {
      const n = seen.get(name) ?? 0
      seen.set(name, n + 1)
      return `${n} ${name}`
    })
    const next = keys.findIndex(key => !tried.has(key))
    if (next < 0) {
      // a backdrop that closes on a click: where the control is, then away from the dialog
      const box = await element.boundingBox()
      const points = { control: look.clickable || !box ? undefined : { x: box.x + box.width / 2, y: box.y + box.height / 2 }, corner: look.corner }
      const spot = (['control', 'corner'] as const).find(key => points[key] && !beside.has(key))
      if (!spot) break
      beside.add(spot)
      if (!(await clickAt(session, points[spot]!))) unsure = true
      continue
    }
    const target = (await look.handles())[next]
    if (presses === MAX_PRESSES || !target) {
      unsure = true
      break
    }
    presses++
    tried.add(keys[next]!)
    const button = look.buttons[next]!
    const done = await barredPress(session, target, button)
    if (done.barred) barred.push(button)
    else if (done.failed) unsure = true
  }
  // a loading overlay goes by itself
  await page.waitForTimeout(LOADING_MS)
  look = await lookAt(page, element)
  if (!look.measured || page.url() !== address) return unproven(control, barred)
  // a cover that asks something its buttons didn't send may open once it is answered
  if (look.covered && !barred.length && (await look.fields()).length) unsure = true
  return { control, stillCovered: look.covered, barred, ...(unsure ? { unsure } : {}) }
}

/** The accessibility tree without the refs and the focus, which a press moves by itself. */
const treeOf = async (page: Page) => (await page.ariaSnapshot({ mode: 'ai' })).replace(/ \[(?:ref=\w+|active|cursor=pointer)\]/g, '')

type Box = NonNullable<Awaited<ReturnType<ElementHandle['boundingBox']>>>

/** The viewport around `box`: a control's own look changes under the pointer, and at a reduced scale that bleeds over its edge. */
function around(page: Page, box: Box | null) {
  const { width, height } = page.viewportSize()!
  if (!box) return [{ x: 0, y: 0, width, height }]
  const left = Math.max(0, Math.floor(box.x) - EDGE)
  const top = Math.max(0, Math.floor(box.y) - EDGE)
  const right = Math.min(width, Math.ceil(box.x + box.width) + EDGE)
  const bottom = Math.min(height, Math.ceil(box.y + box.height) + EDGE)
  return [
    { x: 0, y: 0, width, height: top },
    { x: 0, y: bottom, width, height: height - bottom },
    { x: 0, y: top, width: left, height: bottom - top },
    { x: right, y: top, width: width - right, height: bottom - top },
  ].filter(part => part.width > 0 && part.height > 0)
}

/** What `parts` of the viewport look like, without the rings and shadows a pointer or the focus brings. */
async function pictureOf(page: Page, parts: Box[]) {
  const pictures: string[] = []
  for (const clip of parts)
    pictures.push(
      (
        await page.screenshot({ clip, animations: 'disabled', style: '*, ::before, ::after { outline: none !important; box-shadow: none !important }' })
      ).toString('base64'),
    )
  return pictures.join()
}

/** Whether the focus went to something else than the pressed element or what holds it. */
const focusLeft = (node: unknown) => {
  const { activeElement } = (node as { ownerDocument: { activeElement: DomElement | null } }).ownerDocument
  const pressed = node as DomElement & { contains(other: unknown): boolean }
  return !!activeElement && !pressed.contains(activeElement) && !(activeElement as typeof pressed).contains(node)
}

/** Whether a press that shows nothing is as it should be: with something left to fill in or choose, or of a link to the page shown. */
async function idles(page: Page, element: ElementHandle, url?: string) {
  if (await element.evaluate(node => (node as unknown as DomElement).matches('form:invalid *, [form]'))) return true
  if (await unanswered(element)) return true
  const to = url && URL.canParse(url, page.url()) ? new URL(url, page.url()).href : undefined
  return !!to && /^https?:/.test(to) && leads(to, page.url()) && keyOf(to) === keyOf(page.url())
}

/** One click on `ref`, and what happened during it; no `effects` where the press didn't take place. */
export async function pressEffects(session: Session, seen: Snapshot, ref: string): Promise<{ acted: Acted; effects?: PressEffects }> {
  const { page, browser } = session
  const quiet = await settle(page)
  const element = await handleOf(page, ref)
  // the click would scroll it into view; one that can't be is the click's to report
  await element?.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {})
  const idle = !!element && (await idles(page, element, seen.refs.get(ref)?.url))
  const parts = around(page, (await element?.boundingBox()) ?? null)
  const before = { address: page.url(), text: await visibleTextOf(page), tree: await treeOf(page), picture: await pictureOf(page, parts) }
  const happened = { request: false, dialog: false, popup: false, download: false, away: false }
  const on = {
    request: () => void (happened.request = true),
    dialog: (dialog: Dialog) => {
      happened.dialog = true
      void dialog.dismiss().catch(() => {})
    },
    popup: () => void (happened.popup = true),
    download: () => void (happened.download = true),
  }
  const away = ({ url }: { url: string }) => void (happened.away ||= /^(mailto|tel):/i.test(url))
  for (const [event, listener] of Object.entries(on)) page.on(event as 'popup', listener as () => void)
  await browser.send('Page.enable')
  browser.on('Page.frameRequestedNavigation', away)
  const gated = session.refused.length
  const refused = refusals(session)
  try {
    const acted = await act(session, seen, { tool: 'click', ref })
    if (acted.failed) return { acted }
    const settled = acted.refusal ? true : await settle(page)
    const effects = {
      address: page.url() !== before.address,
      text: (await visibleTextOf(page)) !== before.text,
      tree: (await treeOf(page)) !== before.tree,
      picture: (await pictureOf(page, parts)) !== before.picture,
      // an element gone with its page has no focus to tell of, and that shows above
      focus: !!element && (await element.evaluate(focusLeft).catch(() => true)),
      idle,
      ...happened,
      // a window the gate kept shut raises no `popup`
      popup: happened.popup || session.refused.slice(gated).some(request => request.rule === 'new-window'),
      refused: !!acted.refusal || refusals(session) > refused,
      loading: !quiet || !settled,
    }
    return { acted, effects }
  } finally {
    for (const [event, listener] of Object.entries(on)) page.off(event as 'popup', listener as () => void)
    browser.off('Page.frameRequestedNavigation', away)
  }
}

const INPUT = 'input:not([type=hidden i]):not([type=button i]):not([type=submit i]):not([type=reset i]):not([type=image i])'

/** The form fields of the page and its frames that are shown, enabled and uncovered. */
export async function usableFields(page: Page) {
  const fields: UsableField[] = []
  for (const frame of page.frames())
    for (const selector of [INPUT, 'textarea', 'select'])
      for (const element of (await frame.$$(selector)).slice(0, MAX_FIELDS)) {
        if (!(await element.isVisible()) || !(await element.isEnabled())) continue
        await scrollTo(element, 'center')
        const look = await coverOf(page, element)
        if (!look.measured || look.covered) continue
        const type = selector === INPUT ? ((await element.getAttribute('type')) ?? 'text').toLowerCase() : selector
        fields.push({ type, name: (await element.getAttribute('name')) ?? look.name })
      }
  return fields
}

/** What the page shown is called. */
export async function whereabouts(page: Page) {
  const [heading] = await page.$$('h1:visible')
  return { url: page.url(), title: await page.title(), heading: heading ? (await heading.innerText()).replace(/\s+/g, ' ').trim() : '' }
}

/** The page a run ended on. */
export async function lastPage({ page }: Session): Promise<LastPage> {
  return {
    ...(await whereabouts(page)),
    text: await visibleTextOf(page),
    fields: await usableFields(page),
  }
}
