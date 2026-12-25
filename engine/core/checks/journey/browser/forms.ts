// Nothing is sent from the page: every form submission is cancelled before the page's own scripts hear of it, and counted.
// A search is the exception, and only the one its Enter asks for. The network gate is the second layer.
import type { BrowserContext, CDPSession } from 'playwright-core'

/** A submission the page was stopped from making. */
export interface RefusedAction {
  by: 'fence'
  rule: 'form-submit'
  /** the page, or the frame, the form is on */
  url: string
}

// what the in-page code touches: the project's lib has no DOM
interface PageElement {
  form?: PageForm | null
  matches(selector: string): boolean
  getAttribute(name: string): string | null
}
type PageForm = PageElement
interface PageEvent {
  isTrusted: boolean
  key?: string
  submitter?: PageElement | null
  preventDefault(): void
  composedPath(): PageElement[]
}
interface PageTarget {
  addEventListener(type: string, listener: (event: PageEvent) => void, capture: true): void
}
interface PageWindow extends PageTarget {
  HTMLFormElement: { prototype: { submit(this: PageForm): void; requestSubmit(this: PageForm, submitter?: PageElement | null): void } }
  Element: { prototype: { attachShadow(this: PageElement, init: unknown): PageTarget } }
}

const BINDING = 'journeyRefusedSubmit'
/** How long a search's Enter lets its form be sent: a page's script may take a moment before it sends it. */
const SEARCH_MS = 1000

function fenceForms({ binding, searchMs }: { binding: string; searchMs: number }) {
  const window = globalThis as unknown as PageWindow & Record<string, () => void>
  // taken before any script of the page can replace it
  const report = window[binding]!
  let search: PageForm | undefined
  const methodOf = (form: PageForm, submitter?: PageElement | null) =>
    (submitter?.getAttribute('formmethod') ?? form.getAttribute('method') ?? 'get').toLowerCase()
  /** Whether `form` may go: a dialog's, which only closes it, or the search just asked for, once. */
  const passes = (form: PageForm, submitter?: PageElement | null) => {
    const method = methodOf(form, submitter)
    if (method === 'dialog') return true
    if (form === search && method !== 'post') {
      search = undefined
      return true
    }
    report()
    return false
  }
  const listen = (target: PageTarget) => {
    target.addEventListener(
      'submit',
      event => {
        if (!passes(event.composedPath()[0]!, event.submitter)) event.preventDefault()
      },
      true,
    )
    // trusted: only a real key press, which here is the run's own, never one a script makes up
    target.addEventListener(
      'keydown',
      event => {
        const field = event.composedPath()[0]!
        if (!event.isTrusted || event.key !== 'Enter' || !field.form || !field.matches('input[type="search" i], [role="searchbox"]')) return
        search = field.form
        setTimeout(() => (search = undefined), searchMs)
      },
      true,
    )
  }
  listen(window)
  // a submit event stays inside its shadow tree
  const { attachShadow } = window.Element.prototype
  window.Element.prototype.attachShadow = function (init) {
    const root = attachShadow.call(this, init)
    listen(root)
    return root
  }
  const form = window.HTMLFormElement.prototype
  const { submit, requestSubmit } = form
  form.submit = function () {
    if (passes(this)) submit.call(this)
  }
  form.requestSubmit = function (submitter) {
    // a search let through here would be asked for again by its submit event
    const searched = search
    if (!passes(this, submitter)) return
    search = searched
    requestSubmit.call(this, submitter)
  }
}

/** Fences the forms of every page of `context`, to be called before its first page. */
export async function stopForms(context: BrowserContext, refused: (action: RefusedAction) => void) {
  // a page can call this itself, so nothing it says is taken, and a run's outcome never rests on it
  await context.exposeBinding(BINDING, ({ frame }) => refused({ by: 'fence', rule: 'form-submit', url: frame.url() }))
  await context.addInitScript(fenceForms, { binding: BINDING, searchMs: SEARCH_MS })
}

/**
 * On the node the run is about to click, or the field it is about to press Enter in: the method of the form that would be
 * sent. The attributes are read by the prototype's own functions, which no field's name can hide.
 */
const METHOD = `function (enter) {
  const element = this.nodeType === 1 ? this : this.parentElement
  const hit = element.closest('button, input, label')
  const control = hit && hit.localName === 'label' ? hit.control : hit
  const form = control && control.form
  if (!form) return ''
  const submits = node => node.matches('input[type="submit" i], input[type="image" i], button:not([type="button" i]):not([type="reset" i])')
  const fields = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get.call(form)
  const button = enter ? Array.from(fields).find(submits) : submits(control) ? control : undefined
  if (!enter && !button) return ''
  const read = (node, name) => Element.prototype.getAttribute.call(node, name)
  return ((button && read(button, 'formmethod')) || read(form, 'method') || 'get').toLowerCase()
}`

/**
 * Whether clicking at `point` of the viewport, or pressing Enter in the field there, would post a form. Asked of the
 * browser, in a world of its own: nothing the page's scripts say or replace is heard.
 */
export async function wouldPost(browser: CDPSession, point: { x: number; y: number }, key: 'click' | 'enter') {
  await browser.send('DOM.getDocument', { depth: 0 })
  // the node is looked up in the document's coordinates, not the viewport's
  const { cssVisualViewport: view } = await browser.send('Page.getLayoutMetrics')
  const at = { x: Math.round(point.x + view.pageX), y: Math.round(point.y + view.pageY) }
  const node = await browser.send('DOM.getNodeForLocation', at).catch((error: Error) => {
    // nothing is there to hit: the click that follows says the same
    if (!error.message.includes('No node found')) throw error
  })
  if (!node) return false
  const { backendNodeId, frameId } = node
  const { executionContextId } = await browser.send('Page.createIsolatedWorld', { frameId })
  const { object } = await browser.send('DOM.resolveNode', { backendNodeId, executionContextId })
  const { result } = await browser.send('Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration: METHOD,
    arguments: [{ value: key === 'enter' }],
    returnByValue: true,
  })
  return result.value === 'post'
}
