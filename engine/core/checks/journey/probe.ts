// What the program itself asks of the page when a run ends: whether a cover stays, what a press does, what the page holds.
// The model has no part in it, and every click is one the model's rules allow.
import type { Dialog, ElementHandle, Page } from 'playwright-core'
import { coverOf, type CoverButton } from './cover.ts'
import { act, press, type Session, settle, type Snapshot, visibleTextOf } from './page.ts'
import type { Control, Cover, LastPage, PressEffects, UsableField } from './run.ts'

/** More buttons than these in a cover, and it isn't said to stay. */
const MAX_PRESSES = 8
const MAX_FIELDS = 40

const handleOf = async (page: Page, ref: string) => (await page.getByRef(ref).elementHandles())[0]

/** A control's name and whether it is a form field. */
export async function controlOf(page: Page, element: ElementHandle): Promise<Control> {
  const { name, field } = await coverOf(page, element)
  return { name, field }
}

async function lookAt(page: Page, element: ElementHandle) {
  // gone or never shown: the hit test says it measured nothing
  await element.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {})
  return coverOf(page, element)
}

/** Whether the click was not let do what it does: by the tools' rules, the form fence or the gate. */
async function barredPress(session: Session, target: ElementHandle, button: CoverButton) {
  const fenced = session.refusedActions.length
  const hung = session.hung
  const acted = await press(session, target, { ref: '', role: 'button', name: button.name })
  if (!acted.refusal && !acted.failed) await settle(session.page)
  return { barred: !!acted.refusal || session.refusedActions.length > fenced || session.hung > hung, failed: !!acted.failed }
}

/**
 * Whether the control at `ref` stays covered once Escape and every button of the cover the rules allow were tried. `unsure`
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
  for (let presses = 0; ; presses++) {
    if (page.url() !== address) return unproven(control, barred)
    look = await lookAt(page, element)
    if (!look.measured) return unproven(control, barred)
    if (!look.covered) return { control, stillCovered: false, barred }
    unsure ||= look.unsure
    // one of two buttons alike is another one
    const seen = new Map<string, number>()
    const keys = look.buttons.map(({ name }) => {
      const n = seen.get(name) ?? 0
      seen.set(name, n + 1)
      return `${n} ${name}`
    })
    const next = keys.findIndex(key => !tried.has(key))
    if (next < 0) break
    const target = (await look.handles())[next]
    if (presses === MAX_PRESSES || !target) {
      unsure = true
      break
    }
    tried.add(keys[next]!)
    const button = look.buttons[next]!
    const done = await barredPress(session, target, button)
    if (done.barred) barred.push(button)
    else if (done.failed) unsure = true
  }
  return { control, stillCovered: true, barred, ...(unsure ? { unsure } : {}) }
}

/** The accessibility tree without the refs and the focus, which a press moves by itself. */
const treeOf = async (page: Page) => (await page.ariaSnapshot({ mode: 'ai' })).replace(/ \[(?:ref=\w+|active|cursor=pointer)\]/g, '')

/** What happens during one press of `ref`; undefined where the press didn't take place. */
export async function pressEffects(session: Session, seen: Snapshot, ref: string): Promise<PressEffects | undefined> {
  const { page, browser } = session
  const quiet = await settle(page)
  const before = { address: page.url(), text: await visibleTextOf(page), tree: await treeOf(page) }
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
  const refused = gated + session.refusedActions.length
  try {
    const acted = await act(session, seen, { tool: 'click', ref })
    if (acted.failed) return
    const idle = acted.refusal ? true : await settle(page)
    return {
      address: page.url() !== before.address,
      text: (await visibleTextOf(page)) !== before.text,
      tree: (await treeOf(page)) !== before.tree,
      ...happened,
      // a window the gate kept shut raises no `popup`
      popup: happened.popup || session.refused.slice(gated).some(request => request.rule === 'new-window'),
      refused: !!acted.refusal || session.refused.length + session.refusedActions.length > refused,
      loading: !quiet || !idle,
    }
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
        const look = await lookAt(page, element)
        if (!look.measured || look.covered) continue
        const type = selector === INPUT ? ((await element.getAttribute('type')) ?? 'text').toLowerCase() : selector
        fields.push({ type, name: (await element.getAttribute('name')) ?? look.name })
      }
  return fields
}

/** The page a run ended on. */
export async function lastPage({ page }: Session): Promise<LastPage> {
  const [heading] = await page.$$('h1:visible')
  return {
    url: page.url(),
    title: await page.title(),
    heading: heading ? (await heading.innerText()).replace(/\s+/g, ' ').trim() : '',
    text: await visibleTextOf(page),
    fields: await usableFields(page),
  }
}
