// The browser side of a run: the gate every request of the page passes, what the model sees of the page, and what an
// action does to it.
import type { BrowserContext, CDPSession, ElementHandle, Frame, Locator, Page, Request } from 'playwright-core'
import { assertPublic, PrivateAddressError } from '../../../guard/index.ts'
import { challengedBy } from '../../expect.ts'
import { type DomDocument, type DomElement, trackerOf } from '../../web/index.ts'
import { coverOf, registerCover } from './cover.ts'
import { type RefusedAction, stopForms, wouldPost } from './forms.ts'
import { mayOpen, type Rule, rulesOf } from './robots.ts'
import { type Action, forbiddenAddress, forbiddenButton, forbiddenLink, words } from '../tools.ts'

/** Why something isn't done: a code for the record, and words for the model and the reader. */
export interface Barred {
  rule: string
  why: string
}

/** A request the gate didn't let out. */
export interface Refused extends Barred {
  method: string
  url: string
  /** it was to replace the page */
  document: boolean
}

/** A document the page loaded. */
export interface Load {
  url: string
  status: number
  redirected: boolean
  /** a firewall's challenge, not the site's own answer */
  challenged: boolean
}

export interface Session {
  page: Page
  /** the page's own CDP session */
  browser: CDPSession
  /** the task's start address: the pages a run may go to are its host's */
  site: URL
  /** what the site's robots.txt says to the checker, kept for every page opened */
  robots: Rule[]
  /** it barred a page the run asked for */
  barredByRobots: boolean
  goal: string
  refused: Refused[]
  /** form submissions the page was stopped from making */
  refusedActions: RefusedAction[]
  /** every document the page loaded, in order */
  loads: Load[]
  /** requests of its main frame, or whose frame can't be told, that the page's own content may hang on and that were refused: a run that gives up after one says nothing of the site */
  hung: number
  /** the page's frames where one was, and the frames that hold them */
  hungFrames: Set<Frame>
}

export interface Element {
  ref: string
  role: string
  name: string
  /** a link's address as the page gives it */
  url?: string
  /** the texts of a drop-down list's options */
  options?: string[]
}

export interface Snapshot {
  refs: Map<string, Element>
  /** what the model reads: the elements, then the page's text */
  text: string
  /** the page's own text in it, without the checker's headings, refs and arrows */
  shown: string
}

const SENT = new Set(['GET', 'HEAD'])
export const hostKey = (url: URL) => `${url.hostname.replace(/^www\./, '')}:${url.port}`

/** Why the guard won't have `url` reached, or undefined. */
async function guarded(url: string): Promise<Barred | undefined> {
  try {
    await assertPublic(url)
  } catch (error) {
    // no host and no address: this is said to the model
    return { rule: 'private-address', why: error instanceof PrivateAddressError ? 'a private or reserved address' : "couldn't be looked up" }
  }
}

/**
 * Why the page may not go to `url`, or undefined: the guard, then the task's host (`www.` or not), then the words of what
 * no run does, then robots.txt.
 */
async function barred(session: Session, url: URL): Promise<Barred | undefined> {
  const { site, robots } = session
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { rule: 'not-a-page', why: 'not a web page' }
  const unsafe = await guarded(url.href)
  if (unsafe) return unsafe
  if (hostKey(url) !== hostKey(site)) return { rule: 'other-host', why: 'a page of another host' }
  const word = forbiddenAddress(url)
  if (word) return { rule: 'address', why: `its address says "${word}"` }
  if (!mayOpen(robots, url)) {
    session.barredByRobots = true
    return { rule: 'robots', why: 'robots.txt keeps automated visitors off it' }
  }
}

const unsent: Barred = { rule: 'method', why: 'only GET and HEAD are sent' }

/**
 * Why a request isn't sent, or undefined. Only GET and HEAD are. A document of the page itself goes to the task's host
 * alone; what a page loads besides (a script, a picture, a frame) may come from any public host, as a visitor's would.
 */
async function gate(session: Session, method: string, url: string, document: boolean) {
  if (!SENT.has(method)) return unsent
  return document ? barred(session, new URL(url)) : guarded(url)
}

const CONTENT = new Set(['document', 'script', 'stylesheet', 'fetch', 'xhr'])

/**
 * Whether the content of a frame may hang on a refused request of it, whichever host it goes to: a shop's data
 * and its booking come from other hosts too. A beacon or a ping waits for nothing, nor does what a known tracker sends.
 */
const hangsOn = (url: string, type: string) => CONTENT.has(type) && (type === 'document' || !trackerOf(url))

/** `frame` and the frames that hold it, without the page itself. */
function framesUp(frame: Frame) {
  const frames: Frame[] = []
  for (let at = frame, parent = at.parentFrame(); parent; at = parent, parent = at.parentFrame()) frames.push(at)
  return frames
}

/** The frames that hold `element`, the page itself not among them; every one of the page where its own can't be told. */
export async function framesOf(page: Page, element: ElementHandle) {
  if (page.frames().length === 1) return []
  const frame = await element.ownerFrame()
  return frame ? framesUp(frame) : page.frames().filter(one => one !== page.mainFrame())
}

/** Whether a shared worker is the site's own: a page starts one of its own origin only. */
function ofSite(site: URL, worker: string) {
  const { origin } = new URL(worker)
  return URL.canParse(origin) && hostKey(new URL(origin)) === hostKey(site)
}

/** Whether the request is for the page's own document: not a frame's, a script's or a picture's. */
const isDocument = (request: Request, main: Frame) => request.isNavigationRequest() && request.frame() === main

/**
 * No route sees what a shared worker sends, so none runs: each is held as it starts, through the browser's own session, and
 * closed. One of another context is let go.
 */
async function closeSharedWorkers(context: BrowserContext, page: Page, refuse: (url: string) => void) {
  const own = await context.newCDPSession(page)
  const contextId = (await own.send('Target.getTargetInfo')).targetInfo.browserContextId
  const browser = await context.browser()!.newBrowserCDPSession()
  browser.on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
    const ours = targetInfo.browserContextId === contextId
    if (ours) refuse(targetInfo.url)
    void (ours ? browser.send('Target.closeTarget', { targetId: targetInfo.targetId }) : browser.send('Target.detachFromTarget', { sessionId })).catch(() => {
      // gone by itself: one left held sends nothing
    })
  })
  await browser.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'shared_worker' }] })
  context.on('close', () => void browser.detach().catch(() => {}))
}

/**
 * A page in `context` behind the gate. The context must block service workers, whose requests no route sees, and accept
 * no downloads.
 */
export async function openSession(context: BrowserContext, site: URL, goal: string, robots: string): Promise<Session> {
  await registerCover()
  const refused: Refused[] = []
  const refusedActions: RefusedAction[] = []
  await stopForms(context, action => refusedActions.push(action))
  const page = await context.newPage()
  const browser = await context.newCDPSession(page)
  const opened: Session = {
    page,
    browser,
    site,
    robots: rulesOf(robots),
    barredByRobots: false,
    goal,
    refused,
    refusedActions,
    loads: [],
    hung: 0,
    hungFrames: new Set(),
  }
  const refuseRequest = (method: string, url: string, document: boolean, barred: Barred) => refused.push({ method, url, document, ...barred })
  const own = (request: Request) => {
    try {
      return request.frame().page() === page
    } catch {
      // a new window's first request comes before it has a frame
      return false
    }
  }
  await context.route('**/*', async route => {
    const request = route.request()
    const ours = own(request)
    const document = ours && isDocument(request, page.mainFrame())
    const why = ours ? await gate(opened, request.method(), request.url(), document) : { rule: 'new-window', why: 'it would open a new window' }
    if (!why) return route.continue()
    if (ours && hangsOn(request.url(), request.resourceType())) {
      if (request.frame() === page.mainFrame()) opened.hung++
      else for (const frame of framesUp(request.frame())) opened.hungFrames.add(frame)
    }
    refuseRequest(request.method(), request.url(), document, why)
    return route.abort('aborted')
  })
  // a socket carries messages no gate reads: none is connected; which frame opened it isn't said, so it counts for the page
  await context.routeWebSocket(/.*/, socket => {
    if (!trackerOf(socket.url().replace(/^ws/, 'http'))) opened.hung++
    refuseRequest('WEBSOCKET', socket.url(), false, unsent)
  })
  await closeSharedWorkers(context, page, url => {
    // what the page would have loaded through it stays unread
    if (ofSite(site, url)) opened.hung++
    refuseRequest('SHARED_WORKER', url, false, { rule: 'shared-worker', why: 'a shared worker sends past the gate' })
  })
  // A route sees the first address of a redirect chain only: each further hop of the page's document is held here.
  const main = (await browser.send('Page.getFrameTree')).frameTree.frame.id
  browser.on('Fetch.requestPaused', ({ requestId, request, frameId, redirectedRequestId }) => {
    void (async () => {
      const why = redirectedRequestId && frameId === main ? await gate(opened, request.method, request.url, true) : undefined
      if (why) {
        opened.hung++
        refuseRequest(request.method, request.url, true, why)
      }
      await (why ? browser.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }) : browser.send('Fetch.continueRequest', { requestId }))
    })().catch(() => {
      // a request gone with its page has nothing to continue; one left paused ends at the run's time limit
    })
  })
  await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document' }] })
  page.on('response', response => {
    const status = response.status()
    const request = response.request()
    if ((status < 300 || status >= 400) && isDocument(request, page.mainFrame()))
      opened.loads.push({
        url: response.url(),
        status,
        redirected: request.redirectedFrom() !== null,
        challenged: challengedBy({ get: name => response.headers()[name] ?? null }) !== undefined,
      })
  })
  return opened
}

const SETTLE_MS = 300
const IDLE_TIMEOUT_MS = 3000

/** Waits until the page an action may have led to is there. A page that never goes quiet is read as it is: false. */
export async function settle(page: Page) {
  await page.waitForTimeout(SETTLE_MS)
  await page.waitForLoadState('load')
  return page.waitForLoadState('networkidle', { timeout: IDLE_TIMEOUT_MS }).then(
    () => true,
    () => false,
  )
}

interface AriaNode {
  role: string
  name?: string
  text?: string
  ref?: string
  url?: string
  children?: (AriaNode | string)[]
}

const ACTIONABLE = new Set(['link', 'button', 'textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'spinbutton'])
/** About 6,000 tokens, at 4 characters each: the elements, then the text in what they leave. */
const MAX_CHARS = 24_000
const MAX_ELEMENT_CHARS = 10_000
const ACTION_TIMEOUT_MS = 3000

const textIn = (node: AriaNode | string): string =>
  typeof node === 'string' ? node : [node.name ?? node.text, ...(node.name ? [] : (node.children ?? []).map(textIn))].filter(Boolean).join(' ')

const optionsOf = (node: AriaNode): string[] =>
  (node.children ?? []).flatMap(child => (typeof child === 'string' ? [] : child.role === 'option' ? [textIn(child)] : optionsOf(child)))

function elementsOf(nodes: (AriaNode | string)[], into: Element[] = []) {
  for (const node of nodes) {
    if (typeof node === 'string') continue
    if (node.ref && ACTIONABLE.has(node.role)) {
      const options = optionsOf(node)
      const name = options.length ? (node.name ?? '') : textIn(node)
      into.push({ ref: node.ref, role: node.role, name, ...(node.url ? { url: node.url } : {}), ...(options.length ? { options } : {}) })
    }
    elementsOf(node.children ?? [], into)
  }
  return into
}

/** The text of the page and of the frames it shows. */
export async function visibleTextOf(page: Page) {
  const texts: string[] = []
  for (const frame of page.frames()) {
    // a frame gone while it is read shows nothing
    const shown =
      frame === page.mainFrame() ||
      (await frame.frameElement().then(
        element => element.isVisible(),
        () => false,
      ))
    // unlike `innerText`, waits for nothing: a document may have no body
    if (shown) texts.push(...(await frame.locator('body').allInnerTexts()))
  }
  return texts.join('\n')
}

/** A link's address as the browser resolves it, by its document's `<base>` and frame. */
const hrefOf = (node: unknown) => {
  const link = (node as DomElement).closest('a[href]') as unknown as { href: string | { baseVal: string }; baseURI: string } | null
  if (!link) return
  // an SVG link's `href` is what was written
  if (typeof link.href === 'string') return link.href
  const { baseVal } = link.href
  return URL.canParse(baseVal, link.baseURI) ? new URL(baseVal, link.baseURI).href : baseVal
}

/** The elements with each link's address as the browser goes to it: from the root where it stays on the page's origin. */
function withAddresses(page: Page, elements: Element[]) {
  const { origin } = new URL(page.url())
  return Promise.all(
    elements.map(async element => {
      if (!element.url) return element
      // gone since the tree was read: no address, so it can't be opened
      const href = await page
        .getByRef(element.ref)
        .evaluate(hrefOf, undefined, { timeout: ACTION_TIMEOUT_MS })
        .catch(() => undefined)
      // one the browser can't make an address of leads nowhere
      if (href === undefined || !URL.canParse(href)) return { ...element, url: undefined }
      const url = href.startsWith(`${origin}/`) ? href.slice(origin.length) : href
      return { ...element, url }
    }),
  )
}

/** The mark of a control something is over, or ''. */
async function coverMark(page: Page, ref: string) {
  // waits for nothing: a ref the page took away has no element
  const [element] = await page.getByRef(ref).elementHandles()
  if (!element) return ''
  const { covered, by } = await coverOf(page, element)
  return covered ? ` (covered now${by ? ` by ${JSON.stringify(by)}` : ''})` : ''
}

/** What the model sees: the accessibility tree's links, buttons and fields with their refs, then the visible text. */
export async function snapshot(page: Page): Promise<Snapshot> {
  const tree = (await page.ariaSnapshotJSON({ mode: 'ai' })) as AriaNode[]
  const refs = new Map<string, Element>()
  const offers: string[] = []
  let length = 0
  for (const element of await withAddresses(page, elementsOf(tree))) {
    const offered = element.options ? ` options: ${element.options.map(option => JSON.stringify(option)).join(', ')}` : ''
    const line = `[${element.ref}] ${element.role} ${JSON.stringify(element.name)}${element.url ? ` -> ${element.url}` : ''}${offered}`
    length += line.length + 1
    if (length > MAX_ELEMENT_CHARS) break
    refs.set(element.ref, element)
    offers.push(line)
  }
  // added past the cut above: a covered page offers the same elements as a free one, the close button last among them
  const lines = await Promise.all([...refs.keys()].map(async (ref, index) => `${offers[index]}${await coverMark(page, ref)}`))
  const elements = `ELEMENTS:\n${lines.join('\n')}\nTEXT:\n`
  const text = (await visibleTextOf(page)).replace(/\n\s*\n+/g, '\n')
  const shown = text.slice(0, Math.max(0, MAX_CHARS - elements.length))
  return { refs, text: `${elements}${shown}`, shown }
}

/** What an action did: `result` is said to the model, so in the checker's words alone. */
export interface Acted {
  result: string
  element?: Element
  /** what the run clicked or pressed Enter in would send a form by POST */
  posts?: boolean
  /** what was typed into a search field */
  typed?: string
  /** the checker didn't do it */
  refusal?: { by: 'guard' | 'network'; rule: string }
  /** the element couldn't be used, or what it led to didn't load */
  failed?: 'element' | 'load'
}

const refuse = ({ rule, why }: Barred, element?: Element, by: 'guard' | 'network' = 'guard'): Acted => ({
  result: `refused: ${why}`,
  element,
  refusal: { by, rule },
})
const noRef: Barred = { rule: 'no-such-ref', why: 'there is no such ref on this page' }
const named = (word: string): Barred => ({ rule: 'name', why: `its name says "${word}"` })

const resolved = (address: string, base: string) => (URL.canParse(address, base) ? new URL(address, base) : undefined)

const withoutHash = (url: string) => url.split('#')[0]

/** Whether a link goes somewhere: not where `javascript:` or a `#…` of its own page make it a button. */
export const leads = (address: string, page: string) =>
  !address.startsWith('javascript:') && (!address.includes('#') || withoutHash(address) !== withoutHash(page))

/** The link of the page that `address` names. */
function linkOf(page: Page, seen: Snapshot, address: string) {
  const target = resolved(address, page.url())
  const element = target && [...seen.refs.values()].find(entry => entry.url && resolved(entry.url, page.url())?.href === target.href)
  return target && element ? { target, element } : undefined
}

/** `goto`, where a navigation the gate stopped, or one that gives no page (a file, a dead link), is an answer. */
async function go(session: Session, url: string): Promise<Acted> {
  const before = session.refused.length
  try {
    await session.page.goto(url)
  } catch {
    const stopped = session.refused.slice(before).findLast(request => request.document)
    if (stopped) return refuse(stopped, undefined, 'network')
    return { result: 'the page did not load', failed: 'load' }
  }
  return { result: 'opened' }
}

async function open(session: Session, seen: Snapshot, link: string): Promise<Acted> {
  const { page } = session
  const found = linkOf(page, seen, link)
  if (!found) return refuse({ rule: 'no-such-link', why: 'there is no such link on this page' })
  const { target, element } = found
  const why = await barred(session, target)
  if (why) return refuse(why, element)
  const word = (leads(target.href, page.url()) ? forbiddenLink : forbiddenButton)(element.name)
  if (word) return refuse(named(word), element)
  return { ...(await go(session, target.href)), element }
}

/** `wouldPost`, at the middle of the element. */
async function posts({ browser }: Session, locator: Locator | ElementHandle, key: 'click' | 'enter') {
  await locator.scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT_MS })
  const box = await locator.boundingBox({ timeout: ACTION_TIMEOUT_MS })
  return box ? wouldPost(browser, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, key) : false
}

async function click(session: Session, seen: Snapshot, ref: string): Promise<Acted> {
  const element = seen.refs.get(ref)
  if (!element) return refuse(noRef)
  return pressed(session, await session.page.getByRef(ref).elementHandle({ timeout: ACTION_TIMEOUT_MS }), element)
}

/** A click on `target` by the rules of a click: what its name or its address says is not done. */
async function pressed(session: Session, target: ElementHandle, element: Element): Promise<Acted> {
  const href = await target.evaluate(hrefOf)
  const newWindow = await target.evaluate(node => (node as unknown as DomElement).closest('a[href]')?.getAttribute('target') === '_blank')
  // the frame's own address: a `#…` of it stays on the page
  const own = await target.evaluate(node => (node as unknown as { ownerDocument: { URL: string } }).ownerDocument.URL)
  const link = href !== undefined && leads(href, own)
  if (link && !URL.canParse(href)) return refuse({ rule: 'not-a-page', why: 'not a web page' }, element)
  const word = (link ? forbiddenLink : forbiddenButton)(element.name)
  if (word) return refuse(named(word), element)
  const to = link ? new URL(href) : undefined
  if (to) {
    const why = await barred(session, to)
    if (why) return refuse(why, element)
    // a new window is never let out, so its page opens here
    if (newWindow) return { ...(await go(session, to.href)), element }
  }
  const sends = await posts(session, target, 'click')
  await target.click({ timeout: ACTION_TIMEOUT_MS })
  return { result: 'clicked', element, posts: sends }
}

async function choose(session: Session, seen: Snapshot, ref: string, option: string): Promise<Acted> {
  const element = seen.refs.get(ref)
  if (!element) return refuse(noRef)
  const locator = session.page.getByRef(ref)
  const native = await locator.evaluate(node => (node as unknown as DomElement).matches('select'), undefined, { timeout: ACTION_TIMEOUT_MS })
  if (!native) return refuse({ rule: 'not-a-list', why: 'only a drop-down list has options to choose' }, element)
  if (!element.options?.includes(option)) return refuse({ rule: 'no-such-option', why: 'the list has no such option' }, element)
  await locator.selectOption({ label: option }, { timeout: ACTION_TIMEOUT_MS })
  return { result: 'chosen', element }
}

async function type(session: Session, seen: Snapshot, ref: string, text: string): Promise<Acted> {
  const element = seen.refs.get(ref)
  if (!element) return refuse(noRef)
  const locator = session.page.getByRef(ref)
  const search =
    element.role === 'searchbox' ||
    (await locator.evaluate(node => (node as unknown as DomElement).matches('input[type="search" i]'), undefined, { timeout: ACTION_TIMEOUT_MS }))
  if (!search) return refuse({ rule: 'not-search', why: 'only a search field is typed into' }, element)
  // what is typed is the goal's own spelling of the words asked for, and nothing else of what was asked
  const goal = new Map(
    (
      session.goal
        .normalize('NFKC')
        .toLowerCase()
        .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
    ).map(word => [words(word).join(' '), word]),
  )
  const asked = words(text)
  if (!asked.length || !asked.every(word => goal.has(word))) return refuse({ rule: 'not-goal-words', why: 'only words of the goal are typed' }, element)
  const typed = asked.map(word => goal.get(word)).join(' ')
  await locator.fill(typed, { timeout: ACTION_TIMEOUT_MS })
  const sends = await posts(session, locator, 'enter')
  await locator.press('Enter', { timeout: ACTION_TIMEOUT_MS })
  return { result: 'typed', element, typed, posts: sends }
}

type Doing = Exclude<Action, { tool: 'done' | 'stuck' }>

async function perform(session: Session, seen: Snapshot, action: Doing): Promise<Acted> {
  if (action.tool === 'open') return open(session, seen, action.link)
  if (action.tool === 'click') return click(session, seen, action.ref)
  if (action.tool === 'type') return type(session, seen, action.ref, action.text)
  if (action.tool === 'choose') return choose(session, seen, action.ref, action.option)
  await session.page.mouse.wheel(0, action.direction === 'down' ? 700 : -700)
  return { result: 'scrolled' }
}

async function attempted(doing: () => Promise<Acted>, element?: Element): Promise<Acted> {
  try {
    return await doing()
  } catch (error) {
    // the site's page, not a fault of ours: an element under a banner, or one the page took away
    const { name, message } = error as Error
    if (name !== 'TimeoutError' && !message.includes('not attached')) throw error
    return { result: 'the action failed: something covers the element, or it is gone', element, failed: 'element' }
  }
}

/** Does what `action` asks, or refuses it. `done` and `stuck` end a run and do nothing to the page. */
export const act = (session: Session, seen: Snapshot, action: Doing) =>
  attempted(() => perform(session, seen, action), 'ref' in action ? seen.refs.get(action.ref) : undefined)

/** `act`'s click, on an element the program found itself. */
export const press = (session: Session, target: ElementHandle, element: Element) => attempted(() => pressed(session, target, element), element)

/** Where the element an action is aimed at is, brought into the viewport first; undefined with none to be seen. */
export async function aim({ page }: Session, seen: Snapshot, action: Doing) {
  const element = action.tool === 'open' ? linkOf(page, seen, action.link)?.element : 'ref' in action ? seen.refs.get(action.ref) : undefined
  if (!element) return
  const locator = page.getByRef(element.ref)
  try {
    await locator.scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT_MS })
    const box = await locator.boundingBox({ timeout: ACTION_TIMEOUT_MS })
    return box ? { element, box } : undefined
  } catch (error) {
    // gone or never shown: the action says so
    if ((error as Error).name !== 'TimeoutError') throw error
  }
}

declare const scrollY: number, document: DomDocument

/** Where the page is scrolled to, and how high it is. */
export const scrollOf = (page: Page) => page.evaluate(() => ({ y: Math.round(scrollY), height: document.documentElement.scrollHeight }))
