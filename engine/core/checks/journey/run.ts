// One run of a journey: the loop of looking and acting and its limits, what the program itself asks of the page when the
// model gives up, and what the run leaves to be judged.
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ElementHandle, Page } from 'playwright-core'
import { REFUSED_HEADER } from '../../guard/index.ts'
import { JOURNEY_QUOTE_MAX } from '../../workspace/index.ts'
import { blankedAll, splitDetector } from '../bypass.ts'
import { answerOf, challengedBy } from '../expect.ts'
import { pageFence } from '../kinds/index.ts'
import { browsing, type DomElement, keyOf, robotsRead } from '../web/index.ts'
import { coverOf, type Look, scrollTo } from './browser/cover.ts'
import { type Errand, speaksOf, type Task } from './errand.ts'
import { type EvidenceStep, type RunRecord, writeEvidence } from './evidence.ts'
import type { RefusedAction } from './browser/forms.ts'
import { Halt, type Model, type Step, type Usage } from './model.ts'
import {
  act,
  type Acted,
  aim,
  type Element,
  framesOf,
  openSession,
  type Refused,
  hostKey,
  scrollOf,
  type Session,
  settle,
  snapshot,
  type Snapshot,
  visibleTextOf,
} from './browser/page.ts'
import { lastPage, pressEffects, uncover, whereabouts } from './browser/probe.ts'
import { ofTask } from './proof.ts'
import { Action, NOTE_CHARS, TOOLS, words } from './tools.ts'

/** A control the run acted on or was stopped at. */
export interface Control {
  name: string
  /** a form field */
  field: boolean
}

/** A form field of a page that is enabled and uncovered. */
export interface UsableField {
  /** an input's type, `textarea` or `select` */
  type: string
  name: string
}

/** The page the run ended on. */
export interface LastPage {
  url: string
  title: string
  /** the first one */
  heading: string
  text: string
  fields: UsableField[]
}

/** A main document that answered an error, asked for once more at the end. */
export interface ErrorPage {
  /** the record's step that got it */
  step: number
  again: number
  /** a firewall's challenge or a login wall, at either ask */
  wall: boolean
}

/** A cover on a control, after the program pressed Escape and every button in the cover the fence doesn't bar. */
export interface Cover {
  step: number
  control: Control
  stillCovered: boolean
  /** whether it stays can't be proven: nothing measured, or a way through that can't be told */
  unsure?: boolean
  /** the cover's buttons the fence bars; `asksData`: it belongs with an e-mail, phone, text or password field of the same cover */
  barred: { name: string; asksData: boolean }[]
  /** our gate refused something that a frame holding the control may hang on: what it does is no fault of the site's */
  frameRefused: boolean
}

/** What happened during a press of a control. */
export interface PressEffects {
  address: boolean
  text: boolean
  tree: boolean
  /** the viewport looks different: it scrolled, or something slid in */
  picture: boolean
  /** the focus went to another element */
  focus: boolean
  /** nothing was to happen: a form not filled in, or a link to the page shown */
  idle: boolean
  request: boolean
  dialog: boolean
  popup: boolean
  download: boolean
  /** a mailto: or tel: */
  away: boolean
  /** our gate, guard or fence refused something */
  refused: boolean
  /** the page was still loading */
  loading: boolean
}

export interface Press {
  step: number
  control: Control
  first: PressEffects
  /** the program's own press at the end */
  again: PressEffects
  /** as a cover's */
  frameRefused: boolean
}

export interface Run {
  record: RunRecord
  last: LastPage
  errorPage?: ErrorPage
  cover?: Cover
  press?: Press
  /** the page reloaded, redirected or changed with nobody touching it */
  moved: boolean
  /** robots.txt barred a page the run needed */
  robots: boolean
  /** our gate refused something the page's content may hang on */
  gated: boolean
  /** controls of the task the run saw and never tried: while one is left the site may have another way */
  untried: string[]
  /** why the run ended where the model didn't end it */
  ended?: 'time' | 'budget' | 'prerequisite' | 'refused' | 'unavailable' | 'error' | 'moves'
}

export interface WalkOptions {
  /** which of the two runs this is */
  run: 1 | 2
  /** where the evidence goes, in `<task>/<run>/` */
  dir: string
  maxMs?: number
  /** aborts when whoever asked is out of time */
  signal?: AbortSignal
}

const MAX_STEPS = 15
const MAX_MS = 120_000
/** This many actions refused one after another is a model going round. */
const MAX_REFUSED_IN_A_ROW = 5
/** This many loads of one page is a page that goes on reloading, or a model going round. */
const SAME_PAGE = 3
/** A shorter quote is found on almost any page: it needs this many words, or this many characters. */
const QUOTE_WORDS = 3
const SHORT_QUOTE_CHARS = 15
/** The viewport of the engine's desktop visit is 1366 wide: pictured at this scale, 960. */
export const PICTURE_SCALE = 960 / 1366
/** How long a run that is over has to hand back what it was doing: less than a scan's own wind-down. */
const GRACE_MS = 1500

type Outcome = RunRecord['result']['outcome']
type StepOutcome = EvidenceStep['outcome']

interface End {
  outcome: Outcome
  ended?: Run['ended']
  answer?: string
}

const spaced = (text: string) => text.replace(/\s+/g, ' ').trim()
/** A note as it is given back: no marker of a fence in it, and no longer than it may be, by whole characters. */
const kept = (note = '') => [...note.replace(/<{3,}|>{3,}/g, '')].slice(0, NOTE_CHARS).join('').trim() || undefined
const fence = (url: string, text: string) => pageFence(url, [text], crypto.randomUUID().slice(0, 8))

const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b)
const total = (usages: Usage[]) =>
  usages.reduce<Usage & { uncountedUsd: number }>(
    (all, usage) => ({
      inputTokens: sum(all.inputTokens, usage.inputTokens),
      outputTokens: sum(all.outputTokens, usage.outputTokens),
      usd: all.usd + usage.usd,
      uncountedUsd: all.uncountedUsd + (usage.uncountedUsd ?? 0),
    }),
    { inputTokens: 0, outputTokens: 0, usd: 0, uncountedUsd: 0 },
  )

/** A field takes the focus when clicked, which shows as nothing. */
const FIELDS = new Set(['textbox', 'searchbox', 'combobox', 'listbox', 'spinbutton', 'checkbox', 'radio', 'switch'])
const controlOf = ({ role, name }: Element): Control => ({ name, field: FIELDS.has(role) })
const keyOfControl = ({ role, name, url }: Element) => `${role} ${name} ${url ?? ''}`

/** What an attempt has gathered so far: read once it is over, however it ends. */
interface Gathered {
  record: EvidenceStep[]
  pictures: Map<string, Uint8Array>
  refusedRequests: RunRecord['refusedRequests']
  usages: Usage[]
  quote?: RunRecord['result']['quote']
  quoteRefused?: RunRecord['result']['quoteRefused']
  errorPage?: ErrorPage
  cover?: Cover
  press?: Press
  /** the model's presses of the task's controls that did nothing anyone saw */
  deadEnds: { step: number; element: Element; address: string; effects: PressEffects }[]
  /** the usable controls of the task seen, and the keys of those opened or pressed */
  controls: Map<string, { name: string; to?: string }>
  tried: Set<string>
  moved: boolean
  gated: boolean
  /** how many of the page's loads are accounted for by the run's own acts */
  own: number
}

/** Writes down a session's steps: what is new since the last one is this one's. */
function recorder(session: Session, gathered: Gathered) {
  const { page } = session
  let loads = 0
  let requests = 0
  let actions = 0
  /** the step that brought up the page shown */
  let from: number | null = null
  let shot: EvidenceStep['shot'] | undefined
  let address = page.url()

  const shows = splitDetector()
  const picture = async (path: string) => {
    // a page that shows the bypass secret is pictured painted over
    const mask = shows(await visibleTextOf(page)) ? [page.locator('body')] : []
    gathered.pictures.set(path, await page.screenshot({ type: 'jpeg', quality: 50, mask }))
    return (shot = { path, scroll: await scrollOf(page) })
  }
  const name = (n: number, suffix = '') => `step-${String(n).padStart(2, '0')}${suffix}.jpg`

  return {
    next: () => gathered.record.length + 1,
    from: () => (from === null ? undefined : gathered.record[from - 1]),
    /** The element about to be acted on, and the picture its box holds in: a new one where showing it scrolled the page. */
    async target(seen: Snapshot, action: Parameters<typeof aim>[2]): Promise<EvidenceStep['target']> {
      const aimed = await aim(session, seen, action)
      if (!aimed || !shot) return
      const { element, box } = aimed
      const viewport = page.viewportSize()!
      const x = Math.max(0, box.x)
      const y = Math.max(0, box.y)
      const w = Math.min(viewport.width, box.x + box.width) - x
      const h = Math.min(viewport.height, box.y + box.height) - y
      if (w <= 0 || h <= 0) return
      // a frame scrolls by itself, unseen in the page's own offset
      const moved = element.ref.startsWith('f') || (await scrollOf(page)).y !== shot.scroll.y
      const shown = moved ? await picture(name(this.next(), '-target')) : shot
      return { role: element.role, name: element.name, box: { x, y, w, h }, shot: shown.path }
    },
    async add(
      step: Pick<EvidenceStep, 'kind' | 'via' | 'query' | 'target' | 'modelMs'> & { began: number; at: string },
      outcome: (made: { fenced: RefusedAction[]; stopped?: Refused; status?: number }) => StepOutcome,
    ) {
      const n = this.next()
      const refused = session.refused.slice(requests)
      requests = session.refused.length
      const fenced = session.refusedActions.slice(actions)
      actions = session.refusedActions.length
      const loaded = session.loads.slice(loads).at(-1)
      loads = session.loads.length
      const { kind, query, target, began, at, modelMs } = step
      // no line leads from a click or a link that loaded nothing
      const via = step.via === 'typed' ? step.via : loaded && step.via && (loaded.redirected ? 'redirect' : step.via)
      const taken = await picture(name(n))
      gathered.refusedRequests.push(...refused.map(({ method, url }) => ({ method, url, atStep: n })))
      gathered.record.push({
        n,
        from,
        kind,
        ...(via ? { via } : {}),
        ...(query ? { query } : {}),
        url: page.url(),
        ...(loaded ? { status: loaded.status } : {}),
        title: await page.title(),
        outcome: outcome({ fenced, stopped: refused.find(request => request.document || request.rule === 'new-window'), status: loaded?.status }),
        at,
        ms: Math.round(performance.now() - began),
        ...(modelMs === undefined ? {} : { modelMs }),
        shot: taken,
        ...(target ? { target } : {}),
      })
      if (from === null || loaded || page.url() !== address) from = n
      address = page.url()
    },
  }
}

type Recorder = ReturnType<typeof recorder>

const stamp = () => ({ began: performance.now(), at: new Date().toISOString() })

/** Ours before the site's: what the checker didn't do says nothing of the page. */
function outcomeOf(acted: Acted, changed: () => boolean) {
  return ({ fenced, stopped, status }: { fenced: RefusedAction[]; stopped?: Refused; status?: number }): StepOutcome => {
    if (acted.refusal) return { kind: 'refused', ...acted.refusal }
    if (fenced[0]) return { kind: 'refused', by: fenced[0].by, rule: fenced[0].rule }
    if (stopped) return { kind: 'refused', by: 'network', rule: stopped.rule }
    if (status !== undefined && status >= 400) return { kind: 'error', status }
    if (acted.failed === 'load') return { kind: 'error', status: 0 }
    return acted.failed || !changed() ? { kind: 'dead-end' } : { kind: 'worked' }
  }
}

/** Loads the start page: how the run ends where it can't begin, and the step's outcome. */
async function start(session: Session): Promise<{ end?: End; outcome: StepOutcome }> {
  const failed = (ended: Run['ended'], status = 0) => ({ end: { outcome: 'not-measured', ended }, outcome: { kind: 'error', status } }) as const
  let response
  try {
    response = await session.page.goto(session.site.href)
  } catch {
    const stopped = session.refused.findLast(request => request.document)
    if (!stopped) return failed('unavailable')
    return {
      // what robots.txt bars is said by the run's `robots`, not by how it ended
      end: { outcome: 'not-measured', ...(stopped.rule === 'robots' ? {} : { ended: 'error' }) },
      outcome: { kind: 'refused', by: 'network', rule: stopped.rule },
    }
  }
  const headers = response?.headers() ?? {}
  const status = response?.status() ?? 0
  if (headers[REFUSED_HEADER]) return { end: { outcome: 'not-measured', ended: 'error' }, outcome: { kind: 'refused', by: 'guard', rule: 'private-address' } }
  const read = { get: (name: string) => headers[name] ?? null }
  if (challengedBy(read) || answerOf(status, read, { wide: true }) === 'refused') return failed('refused', status)
  if (status >= 400) return failed('unavailable', status)
  await settle(session.page)
  return { outcome: { kind: 'worked' } }
}

/** What the page reads as, to tell whether it changed. */
const stateOf = async (page: Page) => `${page.url()}\n${await visibleTextOf(page)}`

/** A load no act of the run's asked for: the page moves by itself. */
function watch(session: Session, gathered: Gathered) {
  if (session.loads.length <= gathered.own) return
  gathered.moved = true
  gathered.own = session.loads.length
}

const reloading = ({ loads }: Session) => loads.length >= SAME_PAGE && new Set(loads.slice(-SAME_PAGE).map(load => load.url)).size === 1

/** What covers a control wherever it is scrolled to: a sticky header or footer covers one place only. */
async function coveredEverywhere(page: Page, element: ElementHandle): Promise<Look | undefined> {
  let look: Look | undefined
  for (const block of ['start', 'end', 'center'] as const) {
    await scrollTo(element, block)
    look = await coverOf(page, element)
    if (!look.covered) return
  }
  return look
}

const handleOf = async (page: Page, ref: string) => (await page.getByRef(ref).elementHandles())[0]

/** The page's links to pages of the site that speak of the task, those in a closed menu too: more than the model is shown. */
async function linksOfTask(page: Page, task: Task) {
  const links = await page.locator('a[href]').evaluateAll(nodes =>
    (nodes as unknown as (DomElement & { href: unknown })[]).map(node => ({
      to: String(node.href),
      name: [node.getAttribute('aria-label'), node.textContent, node.getAttribute('title'), node.querySelector('img[alt]')?.getAttribute('alt')]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    })),
  )
  const here = hostKey(new URL(page.url()))
  return links.filter(({ to, name }) => /^https?:/.test(to) && URL.canParse(to) && hostKey(new URL(to)) === here && speaksOf(task, name))
}

/** The controls of the task the page shows, apart from those something covers; the first of those is `covered`. */
async function controlsOfTask(page: Page, task: Task, seen: Snapshot) {
  const here = await whereabouts(page)
  const scrolled = await page.evaluate(() => [scrollX, scrollY] as const)
  const free: { element: Element; handle: ElementHandle }[] = []
  const behind: ElementHandle[] = []
  let covered: Element | undefined
  for (const element of seen.refs.values()) {
    if (!ofTask(task, controlOf(element), here)) continue
    const handle = await handleOf(page, element.ref)
    if (!handle || !(await handle.isEnabled())) continue
    const cover = await coveredEverywhere(page, handle)
    if (!cover) free.push({ element, handle })
    else {
      covered ??= element
      behind.push(...(await cover.fields()))
    }
  }
  await page.evaluate(([x, y]) => (globalThis as unknown as Window).scrollTo(x!, y!), scrolled)
  const usable: Element[] = []
  const hidden = await linksOfTask(page, task)
  // a field of what covers the task's controls is the cover's own, not a way to the task
  for (const { element, handle } of free) if (!(await handle.evaluate((node, others) => (others as unknown[]).includes(node), behind))) usable.push(element)
  // the same way as one the model was shown is that one
  const listed = new Set([...seen.refs.values()].flatMap(({ url }) => (url && URL.canParse(url, page.url()) ? [keyOf(new URL(url, page.url()).href)] : [])))
  return { usable, covered, beyond: hidden.filter(({ to }) => !listed.has(keyOf(to))) }
}

declare const scrollX: number, scrollY: number
/** The page's own `scrollTo`, which the engine's import of that name hides. */
type Window = { scrollTo(x: number, y: number): void }

async function noteControls(page: Page, task: Task, seen: Snapshot, gathered: Gathered) {
  const { usable, covered, beyond } = await controlsOfTask(page, task, seen)
  for (const { name, to } of beyond) gathered.controls.set(`link ${to}`, { name, to })
  for (const element of usable)
    gathered.controls.set(keyOfControl(element), { name: element.name, ...(element.url ? { to: new URL(element.url, page.url()).href } : {}) })
  return covered
}

interface Loop {
  session: Session
  errand: Errand
  model: Model
  gathered: Gathered
  /** aborts when the run is over */
  signal: AbortSignal
}

/** The error page asked for once more; undefined where the page shown answered none. */
async function askAgain(session: Session, steps: Recorder, gathered: Gathered) {
  const { page } = session
  const brought = steps.from()
  const first = session.loads.findLast(load => load.url === page.url())
  if (!brought?.status || brought.status < 400 || !first) return false
  const login = async () => !!(await page.$('input[type="password" i]'))
  const wall = first.challenged || (await login())
  const began = stamp()
  const response = await page.goto(page.url()).catch(() => null)
  await settle(page).catch(() => {})
  gathered.own = session.loads.length
  const again = response?.status() ?? 0
  await steps.add({ kind: 'open', via: 'typed', ...began }, () => (again >= 400 || !again ? { kind: 'error', status: again } : { kind: 'worked' }))
  gathered.errorPage = { step: brought.n, again, wall: wall || (session.loads.at(-1)?.challenged ?? false) || (await login()) }
  return true
}

/** The program's own facts about the page the model gave up on: an error, else a cover, else a press that did nothing. */
async function examine({ session, errand, gathered }: Loop, steps: Recorder) {
  const { page } = session
  if (await askAgain(session, steps, gathered)) return
  const seen = await snapshot(page)
  const covered = await noteControls(page, errand.task, seen, gathered)
  /** Asked before the control is acted on, which may take it away, and answered after, when the act's own requests are known. */
  const holding = async (ref: string) => {
    const handle = await handleOf(page, ref)
    const frames = handle ? await framesOf(page, handle) : []
    return () => frames.some(frame => session.hungFrames.has(frame))
  }
  if (covered) {
    const began = stamp()
    const target = await steps.target(seen, { tool: 'click', ref: covered.ref })
    const frameRefused = await holding(covered.ref)
    const found = await uncover(session, covered.ref)
    gathered.own = session.loads.length
    gathered.cover = { step: steps.next(), ...found, frameRefused: frameRefused() }
    await steps.add({ kind: 'read', target, ...began }, () => ({ kind: found.stillCovered ? 'dead-end' : 'worked' }))
    return
  }
  const last = gathered.deadEnds.at(-1)
  if (!last || keyOf(last.address) !== keyOf(page.url())) return
  const element = [...seen.refs.values()].find(entry => keyOfControl(entry) === keyOfControl(last.element))
  if (!element) return
  const began = stamp()
  const target = await steps.target(seen, { tool: 'click', ref: element.ref })
  const frameRefused = await holding(element.ref)
  const { acted, effects } = await pressEffects(session, seen, element.ref)
  gathered.own = session.loads.length
  await steps.add(
    { kind: 'click', target, ...began },
    outcomeOf(acted, () => !effects || Object.values(effects).some(Boolean)),
  )
  if (effects) gathered.press = { step: last.step, control: controlOf(element), first: last.effects, again: effects, frameRefused: frameRefused() }
}

async function loop(run: Loop): Promise<End> {
  const { session, errand, model, gathered, signal } = run
  const { page } = session
  const steps = recorder(session, gathered)

  const opened = stamp()
  const { end, outcome } = await start(session)
  await steps.add({ kind: 'open', via: 'typed', ...opened }, () => outcome)
  if (end) return end
  gathered.own = session.loads.length
  // one redirect to the page itself is a site's answer; the same page again is a page that goes on by itself
  if (new Set(session.loads.map(load => load.url)).size < session.loads.length) gathered.moved = true

  const visited: { n: number; text: string }[] = []
  const history: Step['history'] = []
  let refusedInARow = 0
  /** the page as the last act left it */
  let left: string | undefined
  // the model's steps: the record has the start page before them
  for (let number = 1; number <= MAX_STEPS && !signal.aborted; number++) {
    const began = stamp()
    watch(session, gathered)
    if (gathered.moved && reloading(session)) return { outcome: 'not-measured', ended: 'moves' }
    const seen = await snapshot(page)
    await noteControls(page, errand.task, seen, gathered)
    visited.push({ n: steps.next() - 1, text: spaced(seen.shown) })
    const input: Step = { goal: errand.goal, lastSafeStep: errand.lastSafeStep, number, page: fence(page.url(), seen.text), history, tools: TOOLS }
    const shown = await stateOf(page)
    if (left !== undefined && left !== shown) gathered.moved = true
    const asked = performance.now()
    const next = await model.next(input, signal).catch((error: Error) => {
      if (error instanceof Halt) gathered.usages.push({ inputTokens: null, outputTokens: null, usd: error.usd, uncountedUsd: error.uncountedUsd })
      throw error
    })
    const modelMs = Math.round(performance.now() - asked)
    gathered.usages.push(next.usage)
    if (signal.aborted) break
    // nobody touched the page while the model thought
    if ((await stateOf(page)) !== shown) gathered.moved = true
    watch(session, gathered)
    const stamped = { ...began, modelMs }
    const parsed = Action.safeParse(next.action)
    if (!parsed.success) {
      await steps.add({ kind: 'read', ...stamped }, () => ({ kind: 'refused', by: 'guard', rule: 'not-an-action' }))
      // said, so the next request isn't this one again; the answer itself is not
      history.push({ result: 'refused: no valid single tool call came' })
      if (++refusedInARow >= MAX_REFUSED_IN_A_ROW) return { outcome: 'our-fault' }
      continue
    }
    // the note goes back to the model and nowhere else: what is recorded never holds it
    const { note: said, ...action } = parsed.data
    const note = kept(said)
    if (action.tool === 'done') {
      const quote = spaced(action.quote)
      const enough = quote.split(' ').length >= QUOTE_WORDS || quote.length >= SHORT_QUOTE_CHARS
      const goal = new Set(words(errand.goal))
      // the goal said back is no finding
      const adds = words(quote).some(word => !goal.has(word))
      const found = enough && adds ? visited.findLast(visit => visit.text.includes(quote)) : undefined
      if (found) gathered.quote = { text: quote.slice(0, JOURNEY_QUOTE_MAX), atStep: found.n }
      else gathered.quoteRefused = !enough ? 'short' : adds ? 'not_on_page' : 'repeats_goal'
      await steps.add({ kind: 'stop', ...stamped }, () => ({ kind: 'worked' }))
      return { outcome: found ? 'reached' : 'our-fault', answer: action.answer }
    }
    if (action.tool === 'stuck') {
      await steps.add({ kind: 'stop', ...stamped }, () => ({ kind: 'dead-end' }))
      // what a refused request would have shown is unread: the site isn't said to lack it
      if (gathered.gated || session.hung || session.barredByRobots) return { outcome: 'not-measured' }
      await examine(run, steps)
      return { outcome: 'not-reachable' }
    }
    const element = 'ref' in action ? seen.refs.get(action.ref) : undefined
    const target = await steps.target(seen, action)
    const address = page.url()
    const before = await stateOf(page)
    const pressing = action.tool === 'click' && !!element && ofTask(errand.task, controlOf(element), await whereabouts(page))
    const { acted, effects } =
      pressing && action.tool === 'click' ? await pressEffects(session, seen, action.ref) : { acted: await act(session, seen, action), effects: undefined }
    if (!acted.refusal) await settle(page)
    gathered.own = session.loads.length
    left = await stateOf(page)
    const changed = () => action.tool === 'scroll' || action.tool === 'choose' || FIELDS.has(acted.element?.role ?? '') || before !== left || !!effects?.picture
    const kind = action.tool === 'open' ? 'open' : action.tool === 'type' ? 'search' : action.tool === 'scroll' ? 'read' : 'click'
    const n = steps.next()
    await steps.add(
      {
        kind,
        ...(kind === 'open' || kind === 'click' ? { via: 'link' as const } : {}),
        ...(acted.typed ? { query: acted.typed } : {}),
        ...(kind === 'read' ? {} : { target }),
        ...stamped,
      },
      outcomeOf(acted, changed),
    )
    if (acted.element && !acted.refusal && !acted.failed) gathered.tried.add(keyOfControl(acted.element))
    if (effects && element && gathered.record.at(-1)!.outcome.kind === 'dead-end') gathered.deadEnds.push({ step: n, element, address, effects })
    // what the fence stopped was done by the page: the action itself counts as taken
    const last = gathered.record.at(-1)!.outcome
    const unsent = last.kind === 'refused' && last.by === 'fence' ? '; the form was not sent' : ''
    // the browser says the run's own act posts a form, and the fence that one was stopped: its answer stays unread
    if (acted.posts && unsent) gathered.gated = true
    history.push({ action, result: `${acted.result}${unsent}`, ...(note ? { note } : {}) })
    // the tool's rules alone: what the gate or the fence stops says nothing of a model going round
    refusedInARow = acted.refusal?.by === 'guard' ? refusedInARow + 1 : 0
    if (refusedInARow >= MAX_REFUSED_IN_A_ROW) return { outcome: 'our-fault' }
    if (reloading(session)) return gathered.moved ? { outcome: 'not-measured', ended: 'moves' } : { outcome: 'our-fault' }
  }
  return { outcome: 'not-measured' }
}

interface Asked {
  site: URL
  errand: Errand
  model: Model
  run: 1 | 2
  robots: string
  signal: AbortSignal
}

async function attempt({ site, errand, model, run, robots, signal }: Asked) {
  const startedAt = new Date().toISOString()
  const began = performance.now()
  const gathered: Gathered = {
    record: [],
    pictures: new Map(),
    refusedRequests: [],
    usages: [],
    deadEnds: [],
    controls: new Map(),
    tried: new Set(),
    moved: false,
    gated: false,
    own: 0,
  }
  // a fresh context: no state, no cookies; a service worker's requests would pass no route
  const done = await browsing(
    async context => {
      const session = await openSession(context, site, errand.goal, robots)
      const viewport = session.page.viewportSize()!
      const over = new AbortController()
      const stop = () => over.abort()
      signal.addEventListener('abort', stop, { once: true })
      if (signal.aborted) stop()
      const late = new Promise<End>(resolve => {
        // unref: a run that ended is waited for by nobody
        over.signal.addEventListener('abort', () => void sleep(GRACE_MS, undefined, { ref: false }).then(() => resolve({ outcome: 'not-measured' })))
      })
      const looped = loop({ session, errand, model, gathered, signal: over.signal }).catch((error: unknown): End => {
        if (error instanceof Halt) return { outcome: 'not-measured', ended: error.kind }
        // a page that loads again under the run's hands breaks what was being asked of it
        watch(session, gathered)
        return gathered.moved ? { outcome: 'not-measured', ended: 'moves' } : { outcome: 'our-fault' }
      })
      try {
        let end = await (over.signal.aborted ? Promise.resolve<End>({ outcome: 'not-measured' }) : Promise.race([looped, late]))
        if (signal.aborted) end = { outcome: 'not-measured', ended: gathered.moved ? 'moves' : 'time' }
        const nowhere: LastPage = { url: site.href, title: '', heading: '', text: '', fields: [] }
        // nothing is proven by a run that was cut off
        const last = signal.aborted ? nowhere : await Promise.race([lastPage(session).catch(() => nowhere), sleep(GRACE_MS, nowhere, { ref: false })])
        return { end, last, viewport, robots: session.barredByRobots, gated: gathered.gated || session.hung > 0 }
      } finally {
        // the context closes once this returns, which ends whatever the loop still waits for
        signal.removeEventListener('abort', stop)
      }
    },
    { serviceWorkers: 'block', acceptDownloads: false, deviceScaleFactor: PICTURE_SCALE },
    () => void (gathered.gated = true),
  )
  const { end, last, viewport, gated } = done
  const visited = new Set(gathered.record.map(step => keyOf(step.url)))
  for (const [key, { to }] of gathered.controls) if (to && gathered.tried.has(key)) visited.add(keyOf(to))
  const untried = [...gathered.controls].filter(([key, { to }]) => !gathered.tried.has(key) && !(to && visited.has(keyOf(to)))).map(([, { name }]) => name)
  const usage = total(gathered.usages)
  const ms = Math.round(performance.now() - began)
  const steps = [...gathered.record]
  const record: RunRecord = {
    task: errand.task,
    run,
    model: model.name,
    startedAt,
    ms,
    viewport: { w: viewport.width, h: viewport.height },
    result: {
      outcome: end.outcome,
      atStep: steps.length,
      ...(gathered.quote ? { quote: gathered.quote } : {}),
      ...(gathered.quoteRefused ? { quoteRefused: gathered.quoteRefused } : {}),
    },
    ...(end.answer === undefined ? {} : { answer: end.answer }),
    cost: { tokensIn: usage.inputTokens, tokensOut: usage.outputTokens, usd: usage.usd, uncountedUsd: usage.uncountedUsd },
    refusedRequests: [...gathered.refusedRequests],
    steps,
  }
  const { errorPage, cover, press, moved } = gathered
  const result: Run = {
    record,
    last,
    ...(errorPage ? { errorPage } : {}),
    ...(cover ? { cover } : {}),
    ...(press ? { press } : {}),
    moved,
    robots: done.robots,
    gated,
    untried,
    ...(end.ended ? { ended: end.ended } : {}),
  }
  return { result, pictures: new Map(gathered.pictures) }
}

/** The first attempt's money is spent whatever became of it. */
function withCostOf(run: Run, spent: RunRecord['cost'], ms: number): Run {
  const { cost } = run.record
  return {
    ...run,
    record: {
      ...run.record,
      ms: run.record.ms + ms,
      cost: {
        tokensIn: sum(cost.tokensIn, spent.tokensIn),
        tokensOut: sum(cost.tokensOut, spent.tokensOut),
        usd: cost.usd + spent.usd,
        uncountedUsd: cost.uncountedUsd + spent.uncountedUsd,
      },
    },
  }
}

/** RFC 9309, 2.3.1.4: a robots.txt that can't be asked for keeps everyone off everything. */
const UNREACHABLE = 'User-agent: *\nDisallow: /'

/**
 * One run of `errand` on `site`. A run ended by our own fault is tried once more, on what is left of its time, and the
 * second stands; nothing else is tried again. What it leaves is written into `dir`.
 */
export async function walk(site: URL, errand: Errand, model: Model, { run, dir, maxMs = MAX_MS, signal }: WalkOptions): Promise<Run> {
  const deadline = AbortSignal.any([AbortSignal.timeout(maxMs), ...(signal ? [signal] : [])])
  const asked = { site, errand, model, run, robots: (await robotsRead(site.origin)) ?? UNREACHABLE, signal: deadline }
  const folder = join(dir, errand.task, String(run))
  const first = await attempt(asked)
  await writeEvidence(folder, blankedAll(first.result.record), first.pictures)
  if (first.result.record.result.outcome !== 'our-fault' || deadline.aborted) return first.result
  const second = await attempt(asked)
  const result = withCostOf(second.result, first.result.record.cost, first.result.record.ms)
  // the first is kept apart: it doesn't count, and says what went wrong
  const aside = `${folder}-discarded`
  await rm(aside, { recursive: true, force: true })
  await rename(folder, aside)
  await writeEvidence(folder, blankedAll(result.record), second.pictures)
  await rename(aside, join(folder, 'discarded'))
  return result
}
