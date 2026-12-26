// What a click on a control would reach now, asked of the browser in a world of its own (Playwright's utility world, where a
// selector engine with `contentScript` runs): the page can replace no function or property this hears. A form or a document
// answers a name with the element so named, so every property is read from the prototype.
import { type ElementHandle, type Frame, type Page, selectors } from 'playwright-core'
import type { ComputedStyleOf, DomDocument, DomElement } from '../../web/index.ts'

const ENGINE = 'journey-cover'

export interface CoverButton {
  name: string
  /** it belongs with an e-mail, phone, text or password field of the same cover */
  asksData: boolean
}

export interface Facts {
  /** false: out of view or too small to be hit, so nothing was tried */
  measured: boolean
  covered: boolean
  /** the control's own words, and whether it is a form field */
  name: string
  field: boolean
  /** the covering element's words, cut short */
  by: string
  /** what would get past the cover can't be told: a frame, a closed part, a choice to make, or something clickable that is no button */
  unsure: boolean
  buttons: CoverButton[]
  /** the cover's links to pages of the same site */
  links: { href: string; text: string }[]
  /** what the point in the middle of the control hits is something a click is meant for */
  clickable: boolean
  /** a corner of the viewport where the cover lies with nothing a click is meant for, in the covering frame's pixels */
  corner?: { x: number; y: number }
}

/** Runs in the isolated world, so it holds all it uses. */
function engine() {
  const global = globalThis as unknown as {
    document: DomDocument
    innerWidth: number
    innerHeight: number
    getComputedStyle: ComputedStyleOf
    location: { hostname: string }
  }
  const read = <T>(node: object, name: string): T => {
    for (let proto = Object.getPrototypeOf(node) as object | null; proto; proto = Object.getPrototypeOf(proto) as object | null) {
      const own = Object.getOwnPropertyDescriptor(proto, name)
      if (own) return (own.get ? own.get.call(node) : (own.value as (...args: unknown[]) => unknown).bind(node)) as T
    }
    return undefined as T
  }
  const tagOf = (node: object) => read<string>(node, 'localName')
  const attribute = (node: object, name: string) => read<(name: string) => string | null>(node, 'getAttribute')(name)
  const rectsOf = (node: object) => read<() => ArrayLike<{ left: number; top: number; width: number; height: number }>>(node, 'getClientRects')()
  const boundsOf = (node: object) => read<() => { left: number; top: number; right: number; bottom: number }>(node, 'getBoundingClientRect')()
  const styleOf = (node: DomElement, pseudo?: string) =>
    (global.getComputedStyle as unknown as (node: DomElement, pseudo?: string) => Record<string, string>)(node, pseudo)
  const shadowOf = (node: object) => read<object | null>(node, 'shadowRoot')
  const hitAt = (root: object, x: number, y: number) => read<(x: number, y: number) => DomElement | null>(root, 'elementFromPoint')(x, y)

  /** An element and what holds it, as they are drawn: through slots and out of shadow roots. */
  const drawnIn = (from: DomElement) => {
    const chain = [from]
    for (let at = from; ;) {
      const next =
        read<DomElement | null>(at, 'assignedSlot') ??
        read<DomElement | null>(at, 'parentElement') ??
        read<DomElement | undefined>(read<() => object>(at, 'getRootNode')(), 'host')
      if (!next) return chain
      chain.push(next)
      at = next
    }
  }
  /** An element and all it holds, open shadow roots included. */
  const all = (node: DomElement): DomElement[] => {
    const shadow = shadowOf(node)
    const children = [
      ...Array.from(read<ArrayLike<DomElement>>(node, 'children')),
      ...(shadow ? Array.from(read<ArrayLike<DomElement>>(shadow, 'children')) : []),
    ]
    return [node, ...children.flatMap(all)]
  }

  const collapsed = (text: string) => text.replace(/\s+/g, ' ').trim()
  const textOf = (node: DomElement) => read<string | undefined>(node, 'innerText') ?? read<string>(node, 'textContent') ?? ''
  const nameOf = (node: DomElement) => {
    const labels = Array.from(read<ArrayLike<DomElement> | null>(node, 'labels') ?? [])
    const labelled = (attribute(node, 'aria-labelledby') ?? '')
      .split(/\s+/)
      .flatMap(id => (id ? [read<(id: string) => DomElement | null>(global.document, 'getElementById')(id) ?? []] : []))
      .flat()
    const images = all(node)
      .filter(at => tagOf(at) === 'img')
      .map(at => attribute(at, 'alt'))
    const value = tagOf(node) === 'input' && /^(button|submit|reset)$/i.test(attribute(node, 'type') ?? '') ? attribute(node, 'value') : ''
    const own = tagOf(node) === 'select' || tagOf(node) === 'textarea' ? '' : textOf(node)
    return collapsed(
      [
        attribute(node, 'aria-label'),
        ...labelled.map(textOf),
        ...labels.map(textOf),
        own,
        value,
        attribute(node, 'placeholder'),
        attribute(node, 'title'),
        ...images,
      ]
        .filter(Boolean)
        .join(' '),
    )
  }

  const isField = (node: DomElement) =>
    tagOf(node) === 'select' ||
    tagOf(node) === 'textarea' ||
    (tagOf(node) === 'input' && !/^(button|submit|reset|image|hidden)$/i.test(attribute(node, 'type') ?? ''))
  /** A link that leads nowhere acts on the spot, as a button does. */
  const stays = (node: DomElement) => /^\s*(#|javascript:|$)/i.test(attribute(node, 'href') ?? '')
  const isButton = (node: DomElement) => {
    const tag = tagOf(node)
    if (tag === 'button' || tag === 'summary' || attribute(node, 'role') === 'button') return true
    if (tag === 'input') return /^(button|submit|reset|image)$/i.test(attribute(node, 'type') ?? '')
    return tag === 'a' && stays(node)
  }
  /** inside something a click is meant for, or it itself is */
  const inControl = (node: DomElement) => drawnIn(node).some(at => isButton(at) || /^(a|label|select|textarea|input)$/.test(tagOf(at)))
  /** an element that is nothing but a closing sign */
  const closes = (node: DomElement) => !read<number>(node, 'childElementCount') && /^\s*[×✕✖xX]\s*$/.test(read<string | null>(node, 'textContent') ?? '')
  const bare = (host: string) => host.toLowerCase().replace(/^www\./, '')
  const ownLinks = (inside: DomElement[]) =>
    inside.flatMap(node => {
      if (tagOf(node) !== 'a' || stays(node)) return []
      const href = attribute(node, 'href') ?? ''
      const base = read<string>(node, 'baseURI')
      if (!URL.canParse(href, base)) return []
      const url = new URL(href, base)
      return /^https?:$/.test(url.protocol) && bare(url.hostname) === bare(global.location.hostname)
        ? [{ href: url.href, text: collapsed(textOf(node)).toLowerCase() }]
        : []
    })
  /** whether a click on `hit`, which lies on `cover`, would be a press of something and not of the backdrop */
  const pressable = (hit: DomElement, cover: DomElement) => inControl(hit) || (hit !== cover && (closes(hit) || styleOf(hit).cursor === 'pointer'))
  /** A corner of the viewport the cover lies on, clear of anything a click is meant for. */
  const cornerOf = (cover: DomElement) => {
    const [right, bottom] = [global.innerWidth - 6, global.innerHeight - 6]
    for (const [x, y] of [
      [5, 5],
      [right, 5],
      [5, bottom],
      [right, bottom],
    ] as const) {
      const hit = deepest(x, y)
      if (hit && drawnIn(hit).includes(cover) && !pressable(hit, cover)) return { x, y }
    }
  }
  const drawn = (node: DomElement) => rectsOf(node).length > 0 && styleOf(node).visibility !== 'hidden'
  /** a field that is answered by choosing, not by typing */
  const isChoice = (node: DomElement) =>
    tagOf(node) === 'select' ||
    (tagOf(node) === 'input' && /^(checkbox|radio|date|datetime-local|month|week|time|number|range)$/i.test(attribute(node, 'type') ?? '')) ||
    /^(checkbox|radio|switch|option|listbox|combobox|slider|spinbutton)$/i.test(attribute(node, 'role') ?? '')
  /** What the page asks to have chosen and nobody has yet, apart from its header, its footer and its menus. */
  const unanswered = () => {
    const nodes = all(read<DomElement>(global.document, 'documentElement'))
    const shown = (node: DomElement) => drawn(node) || Array.from(read<ArrayLike<DomElement> | null>(node, 'labels') ?? []).some(drawn)
    const roleOf = (node: DomElement) => (attribute(node, 'role') ?? '').toLowerCase()
    const typeOf = (node: DomElement) => (tagOf(node) === 'input' ? (attribute(node, 'type') ?? 'text').toLowerCase() : '')
    const set = (node: DomElement) => ['aria-checked', 'aria-selected', 'aria-pressed'].some(name => attribute(node, name) === 'true')
    const open = (node: DomElement) => {
      const type = typeOf(node)
      if (tagOf(node) === 'select') return read<number>(node, 'selectedIndex') <= 0
      if (type === 'checkbox') return !read<boolean>(node, 'checked')
      if (type === 'radio')
        return !nodes.some(other => typeOf(other) === 'radio' && attribute(other, 'name') === attribute(node, 'name') && read<boolean>(other, 'checked'))
      // a field a script fills in: a day picked in a calendar
      if (type && type !== 'range' && (isChoice(node) || attribute(node, 'readonly') !== null || attribute(node, 'aria-haspopup') !== null))
        return !read<string>(node, 'value')
      const role = roleOf(node)
      const toggles = attribute(node, 'aria-pressed') !== null
      if (!type && (toggles || role === 'gridcell' || isChoice(node)))
        return !nodes.some(other => (toggles ? attribute(other, 'aria-pressed') !== null : roleOf(other) === role) && set(other))
      return false
    }
    const inContent = nodes.filter(node => shown(node) && !drawnIn(node).some(at => /^(header|footer|nav)$/.test(tagOf(at))))
    const found = inContent.filter(open)
    if (found.length) return found
    // choices that say nothing of themselves: the days of a month, or times to press
    const leaves = inContent.filter(node => !read<number>(node, 'childElementCount'))
    const wordsOf = new Map(leaves.map(node => [node, (read<string | null>(node, 'textContent') ?? '').trim()]))
    const days = leaves.filter(node => /^([1-9]|1\d|2[0-8])$/.test(wordsOf.get(node)!))
    if (new Set(days.map(node => wordsOf.get(node))).size === 28) return days
    return leaves.filter(node => /^\d{1,2}[:.]\d{2}$/.test(wordsOf.get(node)!) && (inControl(node) || styleOf(node).cursor === 'pointer'))
  }
  const hasPseudo = (node: DomElement) => ['::before', '::after'].some(pseudo => !['none', 'normal', undefined].includes(styleOf(node, pseudo).content))

  const asksData = (button: DomElement, cover: DomElement) => {
    const form = read<DomElement | null | undefined>(button, 'form') ?? drawnIn(button).find(at => tagOf(at) === 'form')
    return all(form ?? cover).some(at => tagOf(at) === 'input' && /^(email|tel|text|password)$/i.test(attribute(at, 'type') || 'text'))
  }

  /** The element drawn at the point, inside open shadow roots. */
  const deepest = (x: number, y: number) => {
    let hit = hitAt(global.document, x, y)
    const seen = new Set<DomElement>()
    while (hit && !seen.has(hit)) {
      seen.add(hit)
      const shadow = shadowOf(hit)
      const deeper = shadow ? hitAt(shadow, x, y) : null
      if (!deeper || seen.has(deeper)) break
      hit = deeper
    }
    return hit
  }

  /** The point to try: the middle of the first line box, or one given from the corner of the box (a frame's). */
  const pointOf = (element: DomElement, at: string | undefined) => {
    // a link broken over two lines is clicked on the first, not between them
    const box = rectsOf(element)[0]
    // a control kept out of sight is a pixel or two: nobody's click lands there
    if (!box || box.width <= 2 || box.height <= 2) return
    const [dx, dy] = at ? at.split(',').map(Number) : [box.width / 2, box.height / 2]
    const from = at ? boundsOf(element) : box
    const x = from.left + dx!
    const y = from.top + dy!
    if (x < 0 || y < 0 || x >= global.innerWidth || y >= global.innerHeight) return
    // scrolled out of a box that scrolls or cuts is out of view too
    const page = [read<DomElement | null>(global.document, 'body'), read<DomElement>(global.document, 'documentElement')]
    for (const holder of drawnIn(element).slice(1)) {
      if (page.includes(holder)) continue
      const { overflowX, overflowY, display } = styleOf(holder)
      if (display === 'contents' || (overflowX === 'visible' && overflowY === 'visible')) continue
      const cut = boundsOf(holder)
      if (x < cut.left || x >= cut.right || y < cut.top || y >= cut.bottom) return
    }
    return { x, y }
  }

  function look(element: DomElement, at: string | undefined) {
    const facts = {
      measured: false,
      covered: false,
      name: nameOf(element).slice(0, 200),
      field: isField(element),
      by: '',
      unsure: false,
      buttons: [] as DomElement[],
      links: [] as { href: string; text: string }[],
      clickable: false,
      corner: undefined as { x: number; y: number } | undefined,
      cover: undefined as DomElement | undefined,
    }
    const point = pointOf(element, at)
    if (!point || styleOf(element).visibility === 'hidden') return facts
    const hit = deepest(point.x, point.y)
    if (!hit) return facts
    facts.measured = true
    const chain = drawnIn(element)
    const hitChain = drawnIn(hit)
    const label = read<(selector: string) => DomElement | null>(element, 'closest')('label')
    const own = [element, ...Array.from(read<ArrayLike<DomElement> | null>(element, 'labels') ?? []), label]
    if (own.some(mine => mine && hitChain.includes(mine)) || styleOf(element).pointerEvents === 'none') return facts
    // what holds the control is over it only with a box it draws: else the control just isn't painted at this point
    const held = chain.includes(hit)
    if (held && !hasPseudo(hit)) return facts
    // a control drawn see-through (a slide or a menu not shown yet) is nobody's to press, so nothing keeps anyone from it
    if (chain.some(at => Number(styleOf(at).opacity) < 0.05)) return { ...facts, measured: false }
    // the outermost element that is over the control and does not hold it: the banner, not the paragraph in it
    const cover = held ? hit : (hitChain.filter(at => !chain.includes(at)).at(-1) ?? hit)
    const inside = all(cover).filter(drawn)
    const buttons = inside.filter(node => isButton(node) && !chain.includes(node) && !drawnIn(node).includes(element))
    // a holder's own buttons are the page's, not the cover's
    const unsure = held
      ? buttons.length > 0
      : inside.some(
          node =>
            /^(iframe|frame|object|embed)$/.test(tagOf(node)) ||
            (tagOf(node).includes('-') && !shadowOf(node) && !read<number>(node, 'childElementCount')) ||
            (!inControl(node) && (styleOf(node).cursor === 'pointer' || closes(node))),
        ) ||
        // what opens once something is chosen; a choice beside a field for a person's data belongs to that form
        all(cover).some(node => isChoice(node) && !asksData(node, cover))
    const words = held ? (attribute(cover, 'aria-label') ?? '') : textOf(cover) || (attribute(cover, 'aria-label') ?? '')
    return {
      ...facts,
      covered: true,
      by: Array.from(collapsed(words)).slice(0, 60).join(''),
      unsure,
      buttons: held ? [] : buttons,
      links: held ? [] : ownLinks(inside),
      clickable: pressable(hit, cover),
      corner: cornerOf(cover),
      cover,
    }
  }

  const queryAll = (root: DomElement, body: string) => {
    const [mode, at] = body.split(':')
    if (mode === 'scroll') {
      read<(options: object) => void>(root, 'scrollIntoView')({ block: at, inline: 'center', behavior: 'instant' })
      return [root]
    }
    if (mode === 'unanswered') return unanswered()
    const { buttons, cover, ...facts } = look(root, at)
    if (mode === 'buttons') return buttons
    if (mode === 'fields') return cover ? all(cover).filter(node => isField(node) && drawn(node)) : []
    const carrier = read<(tag: string) => DomElement>(global.document, 'createElement')('div')
    ;(carrier as unknown as { textContent: string }).textContent = JSON.stringify({
      ...facts,
      buttons: cover ? buttons.map(button => ({ name: nameOf(button), asksData: asksData(button, cover) })) : [],
    })
    return [carrier]
  }
  return { queryAll, query: (root: DomElement, body: string) => queryAll(root, body)[0] ?? null }
}

let registered: Promise<void> | undefined
/** Once in a process, and before the page that is asked is made. */
export const registerCover = () => (registered ??= selectors.register(ENGINE, engine, { contentScript: true }))

async function ask(element: ElementHandle, at: string): Promise<Facts> {
  const carrier = await element.$(`${ENGINE}=facts${at}`)
  return JSON.parse((await carrier!.textContent())!) as Facts
}

export const scrollTo = async (element: ElementHandle, block: 'start' | 'center' | 'end') => void (await element.$(`${ENGINE}=scroll:${block}`))

/** Whether the page or frame `element` is in shows a choice nobody has made: what can be told of one, that is. */
export const unanswered = async (element: ElementHandle) => (await element.$(`${ENGINE}=unanswered`)) !== null

export interface Look extends Facts {
  /** the cover's buttons, in the order of `buttons` */
  handles: () => Promise<ElementHandle[]>
  /** the cover's form fields */
  fields: () => Promise<ElementHandle[]>
}

/**
 * What a click on `element` would reach now instead of it, through the frames it is in. Where the point can't be tried at
 * some level (out of view, gone), `measured` is false and nothing is said to cover it.
 */
export async function coverOf(page: Page, element: ElementHandle): Promise<Look> {
  const none = () => Promise.resolve([])
  const nothing: Look = {
    measured: false,
    covered: false,
    name: '',
    field: false,
    by: '',
    unsure: false,
    buttons: [],
    links: [],
    clickable: false,
    handles: none,
    fields: none,
  }
  // the library asks the page's own world for an element's frame, which the page can break: only where there is more than one
  let frame = page.frames().length > 1 ? await element.ownerFrame() : page.mainFrame()
  const box = await element.boundingBox()
  if (!frame) return nothing
  let target = element
  let at = ''
  let self: Facts | undefined
  let found: Look | undefined
  for (;;) {
    const facts = await ask(target, at)
    self ??= facts
    if (!facts.measured) return { ...nothing, name: self.name, field: self.field }
    if (facts.covered && !found) {
      const [holder, offset] = [target, at]
      // a corner is the covering frame's own: only the page's can be clicked from here
      const corner = frame.parentFrame() ? undefined : facts.corner
      const handles = () => holder.$$(`${ENGINE}=buttons${offset}`)
      const fields = () => holder.$$(`${ENGINE}=fields${offset}`)
      found = { ...facts, corner, name: self.name, field: self.field, handles, fields }
    }
    const parent: Frame | null = frame.parentFrame()
    if (!parent) return found ?? { ...facts, name: self.name, field: self.field, handles: none, fields: none }
    target = await frame.frameElement()
    const outer = await target.boundingBox()
    if (!box || !outer) return { ...nothing, name: self.name, field: self.field }
    at = `:${box.x + box.width / 2 - outer.x},${box.y + box.height / 2 - outer.y}`
    frame = parent
  }
}
