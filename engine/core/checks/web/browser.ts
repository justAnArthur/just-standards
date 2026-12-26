// One headless Chromium per process, shared by every `browser` check: launched on first use, closed when no check has
// used it for a moment (so a CLI run exits) or by `closeBrowser`.
import { rm } from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import axe from 'axe-core'
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type LaunchOptions,
  type Page,
  type Request as PlaywrightRequest,
  type Route,
} from 'playwright-core'
import { CHECK_HEADER, challengedBy, headersFor, local, pageTurn, rewriting, staysWith, withChecker } from '../expect.ts'
import { siteOf, trackerOf, trackingCookie } from './privacy/index.ts'
import { assertPublic, excluding, guarding, guardProxy, isExcluded, LEFT_ALONE, REFUSED_HEADER, refusedByGuard, watchedProxy } from '../../guard/index.ts'
import { browserEnv, env } from '../../env/index.ts'
import { blanker, bypassNow, carrier, detector, splitDetector } from '../bypass.ts'
import { noteExcluded, ASKS, scanRun } from '../scan-run.ts'
import type { ComputedStyleOf, DomDocument, DomElement, DomField, StyleSheetConstructor } from './dom.ts'

// The functions handed to `page.evaluate` run in the page. The project's lib has no DOM (it would clash with Bun's
// types), so what they touch is declared here, loosely, for this module only.
declare const window: { scrollTo(x: number, y: number): void }, document: DomDocument, getComputedStyle: ComputedStyleOf
declare const innerHeight: number, innerWidth: number, CSSStyleSheet: StyleSheetConstructor
type Element = DomElement
type HTMLElement = DomElement
type HTMLInputElement = DomField

export const VIEWPORTS = {
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
} as const
export type Viewport = keyof typeof VIEWPORTS

const IDLE_MS = 1500
const MAX_CONTEXTS = 4
const GOTO_TIMEOUT_MS = 30_000
const IDLE_TIMEOUT_MS = 8000
/** After the network is quiet: consent banners and tags that start on a timer. */
const SETTLE_MS = 1000
/** A visit that takes longer (a page that never stops, a probe that hangs) is cut off: its context is closed. */
const VISIT_TIMEOUT_MS = 90_000
const CUT = 'cut off after'
/** Chromium's words for a page load whose connection the site closed, reset or refused, or that came back empty. */
const DROPPED_LOAD = /net::ERR_(CONNECTION_(CLOSED|RESET|REFUSED|ABORTED)|EMPTY_RESPONSE|SOCKET_NOT_CONNECTED)\b/
const CLOSE_TIMEOUT_MS = 5000
/** Of a request's body, what a visit keeps. */
const MAX_BODY_CHARS = 4096
/** What a hosting platform adds to its previews only (Vercel's toolbar): not the site's, left out of what a visit collects. */
const PREVIEW_ONLY = /^https:\/\/vercel\.live\//

// --- finding a Chromium -------------------------------------------------------------------------------------------

/** playwright-core's browser registry: `PLAYWRIGHT_BROWSERS_PATH`, else the platform's cache folder. */
function registry() {
  const set = env().PLAYWRIGHT_BROWSERS_PATH
  if (set && set !== '0') return set
  if (process.platform === 'darwin') return join(homedir(), 'Library/Caches/ms-playwright')
  if (process.platform === 'win32') return join(env().LOCALAPPDATA ?? homedir(), 'ms-playwright')
  return join(env().XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'ms-playwright')
}

const EXECUTABLES = [
  'chrome-headless-shell-mac-arm64/chrome-headless-shell',
  'chrome-headless-shell-mac-x64/chrome-headless-shell',
  'chrome-headless-shell-linux64/chrome-headless-shell',
  'chrome-headless-shell-win64/chrome-headless-shell.exe',
  'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  'chrome-linux64/chrome',
  'chrome-linux/chrome',
  'chrome-win64/chrome.exe',
  'chrome-win/chrome.exe',
]

/** Chromium builds other Playwright versions left in the registry, newest first, the headless shell before the full browser. */
function installed() {
  let dirs: string[]
  try {
    dirs = readdirSync(registry())
  } catch {
    return []
  }
  const revision = (dir: string) => Number(dir.match(/-(\d+)$/)?.[1] ?? 0)
  return dirs
    .filter(dir => /^chromium(_headless_shell)?-\d+$/.test(dir))
    .sort((a, b) => revision(b) - revision(a) || Number(b.includes('headless')) - Number(a.includes('headless')))
    .flatMap(dir => EXECUTABLES.map(exe => join(registry(), dir, exe)))
    .filter(path => existsSync(path))
}

/**
 * How to start Chromium, in order:
 * 1. `STANDARDS_CHROMIUM`, an executable path, when set;
 * 2. the build this playwright-core version expects (`bunx playwright-core install chromium-headless-shell`);
 * 3. the newest Chromium another Playwright version installed in the same registry: playwright-core drives builds a
 *    few revisions apart fine, and `chromium.launch()` alone would refuse them;
 * 4. Google Chrome itself (`channel: 'chrome'`).
 */
function candidates(): LaunchOptions[] {
  const chromium = env().STANDARDS_CHROMIUM
  return [...(chromium ? [{ executablePath: chromium }] : []), {}, ...installed().map(executablePath => ({ executablePath })), { channel: 'chrome' }]
}

/**
 * Why a Chromium didn't start, without the files and folders of this machine: where a launch error names one (`doesn't exist
 * at …`, `is not found at …`, `spawn … ENOENT`), all of it after that, which may hold spaces; and where something else still
 * starts like a path of a machine, the whole message. Other text, an address included, stays as it is.
 */
export function withoutPaths(text: string) {
  const named = text
    .replace(/\b(doesn't exist at|is not found at|does not exist at)\s.*$/i, '$1 a path here')
    .replace(/\bspawn\s.*?\s(E[A-Z]+)\b.*$/, 'spawn a path here $1')
  return /(^|[\s'"(=])(~?\/(?!\/)|[A-Za-z]:\\|\\\\)/.test(named) ? 'it could not be started' : named
}

let launched: Promise<Browser> | undefined
let working: LaunchOptions | undefined

/**
 * With the private-address guard on (R7), Chromium sends every request through the guard's proxy, loopback included
 * (Playwright adds `<-loopback>` to the bypass list): redirect hops, subresources, frames and workers each have their
 * host checked, which request routing alone can't do (a route sees only the first URL of a redirect chain). WebRTC may
 * not send UDP around the proxy.
 */
async function guardOptions(): Promise<LaunchOptions> {
  if (!guarding()) return {}
  return { proxy: { server: await guardProxy() }, args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] }
}

/**
 * A page's frames of other sites stay in its process, as in the headless shell: in a full Chromium they would be targets of
 * their own, whose requests `carryBypass` couldn't see. Every context here is fresh and holds no one's session.
 */
const ONE_PROCESS = '--disable-site-isolation-trials'

/**
 * What says Chromium's own sandbox couldn't start (no user namespaces, no working setuid helper: Docker, some CI):
 * Playwright's own text, which replaces Chromium's log when it knows it, and Chromium's.
 */
const NO_SANDBOX =
  /Chromium sandboxing failed|No usable sandbox|SUID sandbox helper binary|crbug\.com\/(357670|638180)|Failed to move to new namespace|sandbox_host_linux/i

/**
 * What every Chromium is started with: its own sandbox, unless STANDARDS_CHROMIUM_NO_SANDBOX says the container is the
 * boundary; `browserEnv`, so no token, key or bypass secret (the routes add a site's own); the guard's proxy.
 */
export async function launchOptions(): Promise<LaunchOptions> {
  const guarded = await guardOptions()
  return {
    ...guarded,
    args: [...(guarded.args ?? []), ONE_PROCESS],
    chromiumSandbox: env().STANDARDS_CHROMIUM_NO_SANDBOX !== '1',
    env: browserEnv(),
    headless: true,
  }
}

async function launch() {
  // once, before any candidate: a guard that can't start is said as itself, not as "no Chromium"
  const shared = await launchOptions()
  const tried: string[] = []
  let sandboxless = false
  // what each is, by name: the paths of this machine go into no result
  const named = (options: LaunchOptions) =>
    options === working
      ? 'the one that worked before'
      : options.executablePath === env().STANDARDS_CHROMIUM && options.executablePath
        ? 'STANDARDS_CHROMIUM'
        : options.executablePath
          ? 'a build another Playwright left'
          : options.channel
            ? 'Google Chrome'
            : "playwright-core's own build"
  // the one that worked before first; should it fail now, the others
  const same = (a: LaunchOptions, b: LaunchOptions) => a.executablePath === b.executablePath && a.channel === b.channel
  for (const options of working ? [working, ...candidates().filter(options => !same(options, working!))] : candidates()) {
    try {
      const browser = await chromium.launch({ ...options, ...shared })
      working = options
      return browser
    } catch (error) {
      const message = (error as Error).message
      // said whatever the others say after it: no Chromium is started without its sandbox unasked
      if (NO_SANDBOX.test(message)) sandboxless = true
      tried.push(`${named(options)}: ${withoutPaths(message.split('\n')[0]!)}`)
    }
  }
  if (sandboxless)
    throw new Error(
      `Chromium's own sandbox couldn't start here (no user namespaces?), and no Chromium is started without it. Where the container is itself the boundary, set STANDARDS_CHROMIUM_NO_SANDBOX=1. Tried ${tried.join('; ')}`,
    )
  throw new Error(
    `no Chromium could be launched (run \`bunx playwright-core install chromium-headless-shell\`, or set STANDARDS_CHROMIUM). Tried ${tried.join('; ')}`,
  )
}

function browser() {
  if (!launched) {
    launched = launch()
    launched.catch(() => (launched = undefined))
  }
  return launched
}

/**
 * The process's Chromium, started the way `browser` items start it: for scripts that drive it themselves, and close it
 * themselves (`closeBrowser`): the idle wait an earlier visit started doesn't close it under them.
 */
export const sharedBrowser = () => {
  clearTimeout(idle)
  return browser()
}

/** Whether a Chromium can be launched here; tests skip without one. */
export async function canLaunch() {
  try {
    await browser()
    return true
  } catch {
    return false
  }
}

let open = 0
/** The visits each started browser has under way: one closed early may still have some when the next has ended its own. */
const users = new WeakMap<Promise<Browser>, number>()
let idle: ReturnType<typeof setTimeout> | undefined
const waiting: (() => void)[] = []

/** What a page loads once it is seen, or a chat it starts on a timer, has this long to begin, and this long in all. */
const SEEN_QUIET_MS = 5000
const SEEN_MAX_MS = 15_000
/** The highest window: a page as high as its window and more would grow with it for ever. Lighthouse stops at 16383. */
const SEEN_MAX_PX = 50_000

/**
 * Has the page load what waits to be seen (lazy pictures and frames): the window is made as high as the page, again while the
 * page grows with it, until it asks for nothing more. Whether it came to that: one that never does may ask for anything yet.
 */
async function seeWhole(page: Page, lastAsked: () => number) {
  const until = Date.now() + SEEN_MAX_MS
  let resized = Date.now()
  while (Date.now() < until) {
    const { width, height } = page.viewportSize() ?? VIEWPORTS.desktop.viewport
    const whole = Math.min(SEEN_MAX_PX, await page.evaluate(() => document.documentElement.scrollHeight))
    if (whole > height) {
      await page.setViewportSize({ width, height: whole })
      resized = Date.now()
    } else if (Date.now() - Math.max(resized, lastAsked()) >= SEEN_QUIET_MS) return true
    await Bun.sleep(100)
  }
  return false
}

/** Closes the shared browser now; the next check launches another. */
export async function closeBrowser() {
  clearTimeout(idle)
  const closing = launched
  launched = undefined
  // one that doesn't close in time, or hangs while it starts, is killed by playwright-core's exit handler
  if (closing) await Promise.race([closing.then(browser => browser.close()).catch(() => {}), Bun.sleep(CLOSE_TIMEOUT_MS)])
}

/**
 * Runs `fn` in a fresh incognito context (no cookies, no cache) of the shared browser, at most MAX_CONTEXTS at once. With hosts to leave
 * alone, the context has a proxy of its own: `onExcluded` is called for each request it refused to one, and `fn` gets when it was last asked.
 */
async function withContext<T>(
  options: (browser: Browser) => Parameters<Browser['newContext']>[0],
  fn: (context: BrowserContext, lastAsked?: () => number) => Promise<T>,
  onExcluded: () => void,
) {
  // a closed context hands its place to the next waiting one
  if (open >= MAX_CONTEXTS) await new Promise<void>(go => waiting.push(go))
  else open++
  clearTimeout(idle)
  const own = browser()
  users.set(own, (users.get(own) ?? 0) + 1)
  let proxy: Awaited<ReturnType<typeof watchedProxy>> | undefined
  try {
    const shared = await own
    if (excluding()) proxy = await watchedProxy(onExcluded)
    const context = await shared.newContext({ ...options(shared), ...(proxy ? { proxy: { server: proxy.url } } : {}) })
    try {
      return await fn(context, proxy?.lastAsked)
    } finally {
      await context.close().catch(() => {})
    }
  } finally {
    proxy?.close()
    const left = (users.get(own) as number) - 1
    users.set(own, left)
    const next = waiting.shift()
    if (next) next()
    else open--
    // the browser in use now closes when its own last visit ends, whatever an earlier one still has open
    if (left === 0 && launched === own) {
      clearTimeout(idle)
      idle = setTimeout(() => void closeBrowser(), IDLE_MS)
      // the browser's pipes keep the process alive until it closes; the timer itself must not
      idle.unref?.()
    }
  }
}

// --- what a visit collects ----------------------------------------------------------------------------------------

export interface Request {
  url: string
  /** Playwright's resource type: document, script, stylesheet, image, font, fetch, xhr… */
  type: string
  /** 0 when it failed */
  status: number
  /** bytes over the wire: compressed body and headers */
  bytes: number
  /** the response's content type, without parameters */
  mime: string
  thirdParty: boolean
  /** the tracker it goes to, from `trackers.ts` */
  tracker?: string
  /** sent after the visit's first interaction (a click in a probe, a Tab) */
  interacted: boolean
  failure?: string
  /** the body a POST sent, its first 4 KB: an analytics tool batches its hits there (GA4's `en=page_view`) */
  body?: string
}

export interface Cookie {
  name: string
  domain: string
  /** why it is non-essential: a tracker's name or a third-party domain */
  tracking?: string
}

export interface Focus {
  /** a stable number per element in the visit, to tell the same element apart from another */
  key: number
  tag: string
  text: string
  href?: string
  role?: string
  /** `data-std-target` on the element: a probe's mark for "must be reachable" */
  target?: string
  /** inside a dialog (`role=dialog`, `aria-modal`, `<dialog>`) */
  dialog: boolean
  /** the body, or nothing: focus left the page */
  none: boolean
  /** an iframe: what is focused inside isn't looked at */
  frame: boolean
  /** a box of some size inside the viewport while focused */
  shown: boolean
  /** the element, its pseudo elements, parent or first child look different focused than not; unknown for the last stop */
  changes?: boolean
  /** for `href="#id"`: whether the page has that id */
  anchorTarget?: boolean
}

export interface AxeViolation {
  id: string
  impact: 'minor' | 'moderate' | 'serious' | 'critical' | null
  help: string
  nodes: number
  /** up to three CSS selectors of failing nodes */
  targets: string[]
  /** axe's tags for the rule: the WCAG level and success criterion (`wcag2aa`, `wcag143`), `EN-301-549`, … */
  tags: string[]
}

export interface Visit {
  /** asked for */
  url: string
  /** after redirects */
  final: string
  status: number
  error?: string
  /** the bot protection that answered instead of the site: a challenge page says nothing about the site */
  challenged?: string
  /** a scan didn't ask for the page, which the site had refused: there is no answer of the site's here */
  withheld?: true
  /** the checker's own private-address guard refused the page (its proxy's 403, or a tunnel it refused): not the site's answer */
  guarded?: true
  /**
   * the page leads to a host the checker was told to leave alone, or asked one for anything at all: what it is without that isn't what
   * visitors get, so nothing of it is told, and `error` says so without naming the host
   */
  excluded?: true
  /**
   * a request of the page that goes through the checker wasn't passed on (`error` says which and how), so what the page lacks
   * says nothing of the site: the mistake is `ours`, or its cause `unknown`
   */
  lost?: 'ours' | 'unknown'
  viewport: Viewport
  dpr: number
  /** every request until the visit ended, in order */
  requests: Request[]
  /** set before any interaction */
  cookies: Cookie[]
  /** `console.error` messages and uncaught exceptions */
  console: string[]
  axe?: AxeViolation[]
  /** one entry per Tab press */
  keyboard?: Focus[]
  /** what the item's `probe` returned */
  probe?: unknown
  /** with `whole`: whether it came to ask for nothing more */
  whole?: boolean
}

export interface VisitOptions {
  viewport: Viewport
  reducedMotion?: boolean
  axe?: boolean
  /** Tab presses to record */
  tabs?: number
  /** Runs once the page has settled, after cookies are read and axe ran, before the keyboard; may click. */
  probe?: (page: Page, visit: Visit) => Promise<unknown>
  /** Sees the page to its end and waits until it asks for nothing more; only with hosts to leave alone. */
  whole?: boolean
  /** Stops the visit when it fires; the scan's time limit when the visit is one of a scan's. */
  signal?: AbortSignal
}

const userAgent = (version: string, viewport: Viewport) => {
  const major = version.split('.')[0]
  return withChecker(
    viewport === 'mobile'
      ? `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`
      : `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
  )
}

/**
 * A fresh context for code that drives a page itself, with what a visit has: the shared browser (its sandbox, the guard's
 * proxy), the checker's user agent and, in a scan with one, the site's bypass secret on the requests to its own origins.
 * `options` adds to the context's. `lost` is told of a request that couldn't be passed on: what the page then lacks says
 * nothing of the site.
 */
export const browsing = <T>(fn: (context: BrowserContext) => Promise<T>, options: Parameters<Browser['newContext']>[0] = {}, lost: () => void = () => {}) =>
  withContext(
    shared => ({ ...VIEWPORTS.desktop, userAgent: userAgent(shared.version(), 'desktop'), ...options }),
    async context => {
      await carryBypass(context, () => {}, lost)
      return fn(context)
    },
    lost,
  )

const hostOf = (url: string) => {
  try {
    return new URL(local(url)).hostname
  } catch {
    return ''
  }
}

const loading = new Map<string, { open: number; waiting: (() => void)[] }>()

/**
 * Runs `fn` with at most STANDARDS_PER_SITE pages of the same site loading at once: firewalls (Vercel's, Cloudflare's)
 * challenge bursts from one address.
 */
async function politely<T>(url: string, fn: () => Promise<T>) {
  const key = siteOf(hostOf(url))
  const slot = loading.get(key) ?? { open: 0, waiting: [] }
  loading.set(key, slot)
  // a finished visit hands its place to the next waiting one, so the count never drops between them
  if (slot.open >= env().STANDARDS_PER_SITE) await new Promise<void>(go => slot.waiting.push(go))
  else slot.open++
  try {
    return await fn()
  } finally {
    const next = slot.waiting.shift()
    if (next) next()
    else if (--slot.open === 0) loading.delete(key)
  }
}

/**
 * Visits of a scan the site answered 429 in, so what they read is incomplete: `refusal` when it was the page itself, and
 * whether it is worth asking `again` once the scan has waited.
 */
const limited = new WeakMap<Visit, { refusal?: Headers; again: boolean }>()

/** Whether the browser is still refused the scanned page, asked once more. */
const stillRefused = async (url: string) =>
  limited.get(await politely(url, () => visitNow(url, { viewport: 'desktop' }, { anyway: true })))?.refusal !== undefined

/**
 * A visit; in a scan, again when the site's wait is over if it answered 429: for the page up to ASKS times in all, as a
 * request is, for a file of it once more. A refusal that outlasts that is the visit's answer.
 */
async function visitPatiently(url: string, options: VisitOptions) {
  const ask = (asked = 0) => politely(url, () => visitNow(url, options, { asked }))
  const backoff = scanRun()?.backoff
  if (!backoff) return ask()
  for (let asked = 1; ; asked++) {
    const seen = await ask(asked - 1)
    // one that met a host to leave alone is not made again: a second may miss it
    if (seen.excluded) return seen
    const hit = limited.get(seen)
    if (hit?.again && asked < (hit.refusal ? ASKS : 2)) continue
    if (hit?.refusal) {
      const refusal = { url, headers: hit.refusal, page: true, asked }
      if (backoff.refuse('browser', url, refusal)) await backoff.confirm('browser', () => stillRefused(backoff.url))
    } else if (seen.status && backoff.covers(seen.final)) backoff.answered('browser')
    return seen
  }
}

/** Loads `url` in a fresh context and collects what `options` asks for. Never throws: a page that fails to load has `error`. */
export async function visit(url: string, options: VisitOptions): Promise<Visit> {
  const seen = await visitTwice(url, options)
  if (!seen.excluded) return seen
  noteExcluded()
  const { viewport, dpr } = seen
  return { url, final: url, status: 0, viewport, dpr, requests: [], cookies: [], console: [], error: LEFT_ALONE, excluded: true }
}

async function visitTwice(url: string, options: VisitOptions): Promise<Visit> {
  const first = await visitPatiently(url, options)
  if (first.excluded || !first.error?.startsWith(CUT)) return first
  // A visit cut off by the deadline is tried once more: a page or a shared browser busy for a moment says nothing about
  // the page. A second cut stands, and says it was the second.
  const again = await politely(url, () => visitNow(url, options))
  return again.error?.startsWith(CUT) ? { ...again, error: `${again.error}, twice` } : again
}

/** Resolves when `signal` fires. */
const fired = (signal: AbortSignal) =>
  new Promise<undefined>(resolve => {
    if (signal.aborted) resolve(undefined)
    signal.addEventListener('abort', () => resolve(undefined), { once: true })
  })

/** A screenshot taken, or why there is none. */
export type Capture = { written: true; path: string } | { written: false; reason: string }

/**
 * What the page looks like above the fold in `viewport`: a JPEG of the viewport, written to `path`. Nothing is written
 * when the page couldn't be loaded, answered an error status or a firewall's challenge: a picture of an error or a
 * challenge page is not the site, so the reason comes back instead. Never throws for the page; a file that can't be
 * written throws. `signal` stops it.
 */
export async function capture(url: string, viewport: Viewport, path: string, signal?: AbortSignal): Promise<Capture> {
  // an earlier picture at `path` would pass for this one when nothing is written
  await rm(path, { force: true })
  // no Chromium to take it with is no picture, said as such: what the scan reads goes on without one
  const visiting = visit(url, { viewport, signal, probe: page => page.screenshot({ type: 'jpeg', quality: 70 }) }).catch((error: Error) => ({
    launch: withoutPaths(error.message),
  }))
  // a browser that hangs while it starts has no page to close: the visit isn't waited for then
  const seen = await (signal ? Promise.race([visiting, fired(signal)]) : visiting)
  if (seen && 'launch' in seen) return { written: false, reason: seen.launch }
  if (!seen) return { written: false, reason: STOPPED }
  if (seen.challenged) return { written: false, reason: `${seen.challenged} answered with a challenge instead of the page` }
  if (seen.error) return { written: false, reason: seen.error }
  if (seen.status === 0) return { written: false, reason: 'the page did not respond' }
  if (seen.status >= 400) return { written: false, reason: `the page answered ${seen.status}` }
  if (!(seen.probe instanceof Uint8Array)) return { written: false, reason: 'the browser returned no image' }
  await Bun.write(path, seen.probe)
  return { written: true, path }
}

/** What a visit stopped by its signal says it was. */
const STOPPED = 'stopped: its time ran out'

/**
 * Has the pages of `context` carry a scan's bypass secret to the site's own origins: each request there is paused by
 * Chromium and sent with it. Not by Playwright's routing, which carries a request's headers on to wherever it is redirected:
 * by Chromium's Fetch domain, whose headers are of one request and no hop after it. Every request is paused, for what a site
 * that echoes its request headers may do with the secret: one with it in its address isn't sent, the site's own included (an
 * address is a Referer next), nor one to another host with it in its headers or its body, or with a body that can't be read. A page a check opens itself
 * (`context.newPage`) is covered too; one the site opens carries nothing, and is at worst turned away.
 */
async function carryBypass(context: BrowserContext, carries: () => void, lose: (url: string, error: Error) => void) {
  const bypass = bypassNow()
  if (!bypass) return
  const { origins } = bypass
  const shows = detector()
  const headersOf = new Map(origins.map(origin => [origin, Object.entries(headersFor(origin) ?? {}).map(([name, value]) => ({ name, value }))]))
  // Chromium asks for a service worker's script outside the page, so without the secret, and the firewall's refusal would
  // read as the site's own error. In a fresh context a worker serves nothing of the first load: here it stays on its way.
  await context.addInitScript(() => {
    const workers = (globalThis as { ServiceWorkerContainer?: { prototype: { register: () => Promise<never> } } }).ServiceWorkerContainer
    if (workers) workers.prototype.register = () => new Promise<never>(() => {})
  })
  // Nor can a WebSocket's handshake be given it: the site's own stay open and silent, so no refusal reads as the site's error.
  // One to anywhere with the secret in its address is kept here as well.
  const sockets = new Set(origins.map(origin => origin.replace(/^https/, 'wss')))
  await context.routeWebSocket(
    address => sockets.has(address.origin) || shows(address.href),
    () => {},
  )
  const open = context.newPage.bind(context)
  context.newPage = async () => {
    const page = await open()
    const chromium = await context.newCDPSession(page)
    const main = (await chromium.send('Page.getFrameTree')).frameTree.frame.id
    chromium.on('Fetch.requestPaused', ({ requestId, request, resourceType, frameId }) => {
      const own = headersOf.get(new URL(request.url).origin)
      const body = own ? '' : bodyOf(request)
      const told = shows(request.url) || (!own && (body === undefined || shows(`${JSON.stringify(request.headers)} ${body}`)))
      if (own && !told && resourceType === 'Document' && frameId === main) carries()
      const answered = told
        ? chromium.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
        : chromium.send('Fetch.continueRequest', { requestId, ...(own ? { headers: [...sentAlong(request.headers), ...own] } : {}) })
      answered.catch((error: Error) => {
        // a request gone with its page, or cancelled by it, has nothing to continue
        if (/InterceptionId|closed|detached/i.test(error.message)) return
        lose(request.url, error)
        // left paused, it would hold the page until the visit is cut off
        chromium.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {})
      })
    })
    await chromium.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
    return page
  }
}

/** What a paused request sends in its body; undefined when Chromium doesn't hand all of it over (a file, a long one). */
export function bodyOf(request: { hasPostData?: boolean; postData?: string; postDataEntries?: { bytes?: string }[] }) {
  if (!request.hasPostData) return request.postData ?? ''
  const entries = request.postDataEntries
  if (!entries?.length) return request.postData
  const parts = entries.map(({ bytes }) => bytes)
  return parts.every(part => part !== undefined) ? Buffer.concat(parts.map(part => Buffer.from(part, 'base64'))).toString('latin1') : undefined
}

/** A paused request's own headers, without its Referer: Chromium keeps that one itself, and cuts it down when a redirect leaves the site. */
const sentAlong = (headers: Record<string, string>) => Object.entries(headers).flatMap(([name, value]) => (/^referer$/i.test(name) ? [] : [{ name, value }]))

const SHOWS_BYPASS = "the page shows its visitors their request headers, the scan's check-bypass secret among them, so it wasn't read"

const HIDES_BYPASS = "a part of the page couldn't be read, so whether it shows the scan's check-bypass secret isn't known, and nothing of it was kept"

/**
 * In the page: what it holds that its HTML doesn't say, open shadow roots, the values of its fields and the documents of its
 * own frames, and its text as it reads, whatever markup it is in.
 */
function unserialized() {
  type Root = Pick<DomDocument, 'querySelectorAll'> & { innerHTML?: string; textContent?: string | null }
  type Inner = Root & { body?: { innerHTML?: string; innerText?: string; textContent?: string | null } | null }
  const markup: string[] = []
  const texts: string[] = [document.body?.innerText ?? '', document.body?.textContent ?? '']
  const walk = (root: Root) => {
    for (const element of root.querySelectorAll('*')) {
      // a custom element may throw on any of these, or answer with something else
      try {
        const { value } = element as HTMLInputElement
        if (typeof value === 'string') texts.push(value)
      } catch {
        // no value to read: its HTML has been
      }
      try {
        const shadow = element.shadowRoot as Root | null | undefined
        const inner = (element as { contentDocument?: Inner | null }).contentDocument
        for (const part of [shadow, inner]) {
          if (!part) continue
          const { innerHTML, textContent } = part === inner ? (inner.body ?? {}) : part
          markup.push(innerHTML ?? '')
          texts.push(textContent ?? '')
          walk(part)
        }
      } catch {
        // not a root of its own
      }
    }
  }
  walk(document)
  return { markup, texts }
}

/** How long a frame has to say what it shows, and how often it is asked: one that is navigating loses the question. */
const FRAME_MS = 5000
const FRAME_ASKS = 3

/** Whether one frame shows the secret, in its markup or split over its text, as a reason; undefined when it doesn't. */
async function frameShows(frame: Frame, shows: (text: string) => boolean, showsSplit: (text: string) => boolean): Promise<string | undefined> {
  // not loaded yet, a lazy one further down the page: it never answers, and the page it is in has read what it holds
  if (frame.url() === '') return undefined
  for (let ask = 1; !frame.isDetached(); ask++) {
    const reading = Promise.all([frame.content(), frame.evaluate(unserialized)]).catch(() => undefined)
    const read = await Promise.race([reading, Bun.sleep(FRAME_MS).then(() => 'late' as const)])
    if (read === 'late') return frame.isDetached() ? undefined : HIDES_BYPASS
    if (read) {
      const [html, { markup, texts }] = read
      return [frame.url(), html, ...markup].some(shows) || texts.some(showsSplit) ? SHOWS_BYPASS : undefined
    }
    if (ask === FRAME_ASKS) return frame.isDetached() ? undefined : HIDES_BYPASS
    await Bun.sleep(300)
  }
  // a frame taken out of the page meanwhile shows nothing any more
  return undefined
}

/**
 * Why a page's contents can't be kept on a scan with a bypass secret: it shows the secret to its visitors, in any frame or in
 * its address (a site that prints its request headers), or a frame of it couldn't be read to tell. Undefined when they can.
 * What a page draws without text (a canvas, an image, a stylesheet's `content`) or in a closed shadow root can't be seen.
 */
export async function showsBypass(page: Pick<Page, 'frames' | 'url'>): Promise<string | undefined> {
  if (!bypassNow()) return undefined
  const shows = detector()
  const showsSplit = splitDetector()
  if (shows(page.url())) return SHOWS_BYPASS
  const read = await Promise.all(page.frames().map(frame => frameShows(frame, shows, showsSplit)))
  return read.find(why => why === SHOWS_BYPASS) ?? read.find(Boolean)
}

/** Whether a request is for the page in `page` itself: not for a frame in it, nor for a window it opens, whose first request has no frame yet. */
function loadsIn(request: PlaywrightRequest, page: Page) {
  if (!request.isNavigationRequest()) return false
  try {
    return request.frame() === page.mainFrame()
  } catch {
    return false
  }
}

/** Whether a request is one of the page's, its frames' included; a window it opens has none yet. */
function isOf(request: PlaywrightRequest, page: Page) {
  try {
    return request.frame().page() === page
  } catch {
    return false
  }
}

/** One visit; `asked` is how often the scan asked for the page before, `anyway` when a refused page is asked for again on purpose. */
async function visitNow(url: string, options: VisitOptions, { asked = 0, anyway = false } = {}): Promise<Visit> {
  const device = VIEWPORTS[options.viewport]
  const signal = options.signal ?? scanRun()?.signal
  // its turn came after the time was up: no page is opened for it
  const unread: Visit = { url, final: url, status: 0, viewport: options.viewport, dpr: device.deviceScaleFactor, requests: [], cookies: [], console: [] }
  if (signal?.aborted) return { ...unread, error: STOPPED }
  const run = scanRun()
  const clean = blanker()
  // refused for longer than the scan can wait: not asked for again, and no answer of the site's
  const skipped: Visit = { ...unread, withheld: true }
  const withheld = () => !anyway && !!run?.backoff.withholds('browser', url)
  if (withheld()) return skipped
  /** Gives back what the visit holds at the site: its turn, and the quiet. */
  let loaded: (() => void) | undefined
  let settled: (() => void) | undefined
  let excluded = false
  const seen = await withContext(
    shared => ({
      ...device,
      userAgent: userAgent(shared.version(), options.viewport),
      reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference',
    }),
    async (context, lastAsked) => {
      const result: Visit = { url, final: url, status: 0, viewport: options.viewport, dpr: device.deviceScaleFactor, requests: [], cookies: [], console: [] }
      // On a preview check: production URLs are read from the preview, and the preview gets its bypass header. With
      // a bypass secret, the checked site's pages get CHECK_HEADER, for its firewall's bypass rule.
      const carries = carrier(url)
      let cut: string | undefined
      /** The first request of the page that the checker didn't pass on, and what is known of why. */
      let lost: { whose: NonNullable<Visit['lost']>; said: string } | undefined
      const firstLine = (error: Error) => clean(error.message).split('\n')[0]
      const lose = (address: string, error: Error) => {
        if (!cut)
          lost ??= {
            whose: 'unknown',
            said: `${clean(address)}, which the checker asks for in the page's place, failed (${firstLine(error)}): whether that is the site's doing or the checker's isn't known`,
          }
      }
      const concerns = (request: PlaywrightRequest) => !cut && !page.isClosed() && isOf(request, page)
      if (rewriting()) {
        const answer = async (route: Route) => {
          const request = route.request()
          const target = local(request.url())
          // a preview's stand-in is fetched here, not by Chromium: checked here too
          if (
            target !== request.url() &&
            /^https?:/.test(target) &&
            (await assertPublic(target).then(
              () => false,
              () => true,
            ))
          ) {
            return route.abort('blockedbyclient').catch(() => {})
          }
          const extra = headersFor(target, { token: request.isNavigationRequest() })
          if (target === request.url() && !extra) return route.fallback()
          // the page itself: a frame or a pop-up of another site let in with that one's secret says nothing of this one
          if (extra?.[CHECK_HEADER] && loadsIn(request, page)) carries()
          const headers = { ...request.headers(), ...extra }
          const sameScheme = target === request.url() || new URL(target).protocol === new URL(request.url()).protocol
          // Playwright carries a continued request's headers on to its redirects, wherever they lead: a page with
          // CHECK_HEADER is only continued when its redirects stay where the header goes, else handed its first answer.
          if (sameScheme && (!extra?.[CHECK_HEADER] || (await staysWith(target, headers)))) {
            return route.continue({ url: target === request.url() ? undefined : target, headers })
          }
          // Chromium only rewrites a request to the same scheme: https production → an http preview is fetched here. With
          // CHECK_HEADER, a redirect is handed to Chromium unfollowed: its next hop goes out without the header.
          try {
            await route.fulfill({ response: await route.fetch({ url: target, headers, ...(extra?.[CHECK_HEADER] ? { maxRedirects: 0 } : {}) }) })
          } catch (error) {
            if (concerns(request)) lose(request.url(), error as Error)
            await route.abort().catch(() => {})
          }
        }
        // What goes wrong in here is ours, and would end the whole command if it were thrown. The page then lacks what it asked
        // for, which would read as the site's failure: the visit says whose it was.
        await context.route('**/*', route =>
          answer(route).catch(async (error: Error) => {
            if (concerns(route.request())) lost ??= { whose: 'ours', said: `the checker itself couldn't pass on a request of the page: ${firstLine(error)}` }
            await route.abort().catch(() => {})
          }),
        )
      }
      await carryBypass(context, carries, (address, error) => lose(address, error))
      // one a route stops here never comes to the proxy, which tells of the others (`excluded`)
      context.on('request', request => {
        if (URL.canParse(request.url()) && isExcluded(new URL(request.url()).hostname)) result.excluded = true
      })
      const page = await context.newPage()
      /** What the visit was doing, for a visit the deadline cuts off. */
      let phase = 'loading the page'
      const cutOff = (why: string) => {
        cut = why
        void context.close().catch(() => {})
      }
      const stop = () => cutOff(STOPPED)
      signal?.addEventListener('abort', stop, { once: true })
      if (signal?.aborted) stop()
      let deadline: ReturnType<typeof setTimeout> | undefined
      let interacted = false
      let site = siteOf(hostOf(url))
      const pending = new Set<Promise<void>>()
      // whether the request was sent after the first interaction: judged when it starts, not when it ends
      const late = new WeakSet<PlaywrightRequest>()
      page.on('request', request => void (interacted && late.add(request)))
      const record = (request: PlaywrightRequest, failure?: string) => {
        const address = request.url()
        if (!/^https?:/.test(address) || PREVIEW_ONLY.test(address)) return
        const done = (async () => {
          const response = failure ? null : await request.response().catch(() => null)
          const sizes = await request.sizes().catch(() => undefined)
          const body = request.method() === 'GET' ? null : request.postData()
          result.requests.push({
            url: clean(address),
            type: request.resourceType(),
            status: response?.status() ?? 0,
            bytes: sizes ? Math.max(0, sizes.responseBodySize) + Math.max(0, sizes.responseHeadersSize) : 0,
            mime: (response?.headers()['content-type'] ?? '').split(';')[0]!.trim().toLowerCase(),
            thirdParty: siteOf(hostOf(address)) !== site,
            ...(trackerOf(address) ? { tracker: trackerOf(address) } : {}),
            interacted: late.has(request),
            ...(failure ? { failure } : {}),
            ...(body ? { body: clean(body).slice(0, MAX_BODY_CHARS) } : {}),
          })
        })()
        pending.add(done)
        void done.finally(() => pending.delete(done))
      }
      page.on('requestfinished', request => record(request))
      // the page's files count in the site's limit: one turned away holds the whole scan back, as a page does
      if (run)
        page.on('response', response => {
          const address = response.url()
          if (!run.backoff.covers(address)) return
          const isPage = loadsIn(response.request(), page)
          if (response.status() !== 429) return void (isPage || run.backoff.fileAnswered(address))
          const headers = new Headers(response.headers())
          if (isPage) limited.set(result, { refusal: headers, again: run.backoff.wait(headers, true, asked) !== undefined })
          else if (run.backoff.fileLimited(address, headers)) limited.set(result, { again: true })
        })
      page.on('requestfailed', request => record(request, request.failure()?.errorText ?? 'failed'))
      page.on('console', message => {
        if (message.type() !== 'error' || PREVIEW_ONLY.test(message.location().url)) return
        // Chromium's own line for a failed load doesn't say what failed
        const where = /^Failed to load resource/.test(message.text()) ? ` (${message.location().url})` : ''
        result.console.push(clean(`${message.text()}${where}`).slice(0, 300))
      })
      page.on('pageerror', error => result.console.push(clean(`Uncaught ${error.name}: ${error.message}`).slice(0, 300)))

      try {
        // In a scan, no page loads while a check times the site, and a page takes a turn at the site as a request does. Only
        // now, with the browser started and the page open: what is slow or hangs there holds back no request.
        if (run) {
          settled = await run.quiet.load()
          loaded = await pageTurn(url)
          // its turn may come as the scan ends, when no page may be asked for any more
          if (signal?.aborted) return { ...unread, error: STOPPED }
          if (withheld()) return skipped
        }
        deadline = setTimeout(() => cutOff(`${CUT} ${VISIT_TIMEOUT_MS / 1000} s`), VISIT_TIMEOUT_MS)
        // the scanned site's load, timed for how it answered the scan (SiteTimes); a page cut off by the scan's end is neither
        const timing = run?.backoff.covers(url) ? run.site : undefined
        const loading = performance.now()
        const response = await page.goto(url, { waitUntil: 'load', timeout: GOTO_TIMEOUT_MS }).catch(error => {
          if (timing && !cut && !signal?.aborted) {
            if ((error as Error).name === 'TimeoutError') timing.loadTimedOut()
            else if (DROPPED_LOAD.test((error as Error).message)) timing.loadDropped()
          }
          throw error
        })
        loaded?.()
        result.status = response?.status() ?? 0
        result.final = clean(page.url())
        const headers = response?.headers() ?? {}
        if (headers[REFUSED_HEADER]) {
          result.guarded = true
          return result
        }
        // the guard's own refusal is no answer of the site's
        timing?.loaded(performance.now() - loading)
        const challenger = challengedBy({ get: (name: string) => headers[name] ?? null })
        if (challenger) {
          result.challenged = challenger
          return result
        }
        // in a scan the page is asked for again after a wait (`visitPatiently`): the refusal itself has nothing to read
        if (limited.get(result)?.refusal) return result
        site = siteOf(hostOf(result.final))
        phase = 'waiting for the page to settle'
        await page.waitForLoadState('networkidle', { timeout: IDLE_TIMEOUT_MS }).catch(() => {})
        await page.waitForTimeout(SETTLE_MS)
        settled?.()
        await Promise.all(pending)
        const shown = await showsBypass(page)
        if (shown) return { ...result, error: shown }
        // Third party is judged against where the page ended up (a redirect to www. is still the site).
        for (const request of result.requests) request.thirdParty = siteOf(hostOf(request.url)) !== site
        result.cookies = (await context.cookies()).map(({ name, domain }) => {
          const tracking = trackingCookie({ name, domain }, site)
          return tracking ? { name, domain, tracking } : { name, domain }
        })
        interacted = true
        phase = 'running axe'
        if (options.axe) result.axe = await runAxe(page)
        phase = 'reading the page'
        if (options.probe) result.probe = await options.probe(page, result)
        if (options.whole && lastAsked) result.whole = await seeWhole(page, lastAsked)
        // what a probe saw, a screenshot included, may have been drawn after the page had settled
        const drawn = await showsBypass(page)
        if (drawn) return { ...result, probe: undefined, error: drawn }
        phase = 'tabbing through the page'
        if (options.tabs) result.keyboard = await tabThrough(page, options.tabs)
        await Promise.all(pending)
      } catch (error) {
        result.error = cut ? `${cut} ${phase}` : clean((error as Error).message).split('\n')[0]
        // a page that never loaded because the guard's proxy refused its tunnel is the guard's, not the site's
        if (!result.status && refusedByGuard(url)) result.guarded = true
      } finally {
        clearTimeout(deadline)
        signal?.removeEventListener('abort', stop)
      }
      if (lost && !cut) return { ...result, error: lost.said, lost: lost.whose }
      return result
    },
    () => void (excluded = true),
  ).finally(() => {
    loaded?.()
    settled?.()
  })
  if (excluded) seen.excluded = true
  return seen
}

// --- axe ----------------------------------------------------------------------------------------------------------

/** WCAG 2.2 A and AA, the level EN 301 549 and the European Accessibility Act ask for; axe's best practices are left out. */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

async function runAxe(page: Page): Promise<AxeViolation[]> {
  // evaluated, not added as a <script>: a Content-Security-Policy doesn't apply to it
  await page.evaluate(`${axe.source};0`)
  return page.evaluate(async tags => {
    const engine = (window as unknown as { axe?: typeof axe }).axe
    if (!engine) throw new Error('axe-core did not load in the page')
    const result = await engine.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'], iframes: false })
    return result.violations.map(v => ({
      id: v.id,
      impact: v.impact ?? null,
      help: v.help,
      nodes: v.nodes.length,
      targets: v.nodes.slice(0, 3).map(node => node.target.join(' ')),
      tags: v.tags,
    }))
  }, AXE_TAGS)
}

// --- keyboard -----------------------------------------------------------------------------------------------------

/** Presses Tab `tabs` times from the top of the page and records where focus lands, and whether it shows. */
async function tabThrough(page: Page, tabs: number): Promise<Focus[]> {
  await page.evaluate(() => {
    // Focus styles that fade in would read as "no change" a moment after Tab; a stylesheet made in the CSSOM passes a CSP.
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(
      '*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;animation-duration:0s!important;animation-delay:0s!important;scroll-behavior:auto!important}',
    )
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    // Tab starts from the top of the page, wherever a probe clicked.
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    const start = document.createElement('span')
    start.tabIndex = -1
    start.id = '__std-start'
    document.body.prepend(start)
    start.focus()
    window.scrollTo(0, 0)
  })
  const stops: Focus[] = []
  for (let i = 0; i < tabs; i++) {
    await page.keyboard.press('Tab')
    const { focus, before } = await page.evaluate(describeFocus, false)
    if (stops.length && before !== undefined) stops[stops.length - 1]!.changes = before
    stops.push(focus as Focus)
    if (i === 0) await page.evaluate(() => document.getElementById('__std-start')?.remove())
  }
  const { before } = await page.evaluate(describeFocus, true)
  if (stops.length && before !== undefined) stops[stops.length - 1]!.changes = before
  return stops
}

/**
 * In the page: the focused element, and whether the element focused before this one looked different while it had
 * focus. With `blurOnly`, the focused element is blurred and only that comparison is made.
 */
function describeFocus(blurOnly: boolean) {
  type Mark = { el: Element; focused: string }
  const w = window as unknown as { __stdStops?: Mark[]; __stdKeys?: WeakMap<Element, number>; __stdNext?: number }
  w.__stdStops ??= []
  w.__stdKeys ??= new WeakMap()
  const deep = () => {
    let active = document.activeElement
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
    return active
  }
  const style = (el: Element | null, pseudo?: string) => {
    if (!el) return '-'
    const s = getComputedStyle(el, pseudo)
    // an outline that isn't drawn still changes its offset under Chrome's own :focus-visible rule
    const outline = s.outlineStyle === 'none' || s.outlineWidth === '0px' ? 'none' : `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor} ${s.outlineOffset}`
    return [
      outline,
      s.boxShadow,
      s.borderTopColor,
      s.borderBottomColor,
      s.borderBottomWidth,
      s.backgroundColor,
      s.color,
      s.textDecorationLine,
      s.opacity,
      s.transform,
      s.top,
      s.left,
      s.clip,
      s.clipPath,
      s.width,
      s.height,
      pseudo ? s.content : '',
    ].join('|')
  }
  const snapshot = (el: Element) => [style(el), style(el, '::before'), style(el, '::after'), style(el.parentElement), style(el.firstElementChild)].join('#')

  const stops = w.__stdStops
  const last = stops.at(-1)
  if (blurOnly) (deep() as HTMLElement | null)?.blur?.()
  // focus that didn't move says nothing about how the element looks without it
  const before = last && last.el !== deep() ? snapshot(last.el) !== last.focused : undefined
  if (blurOnly) return { focus: null, before }

  const el = deep()
  const none = !el || el === document.body || el === document.documentElement || el.id === '__std-start'
  if (!w.__stdKeys.has(el ?? document.body)) w.__stdKeys.set(el ?? document.body, (w.__stdNext = (w.__stdNext ?? 0) + 1))
  const key = w.__stdKeys.get(el ?? document.body) as number
  if (none || !el) return { focus: { key, tag: 'body', text: '', dialog: false, none: true, frame: false, shown: false }, before }

  const rect = el.getBoundingClientRect()
  const s = getComputedStyle(el)
  const shown =
    rect.width >= 2 &&
    rect.height >= 2 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < innerHeight &&
    rect.left < innerWidth &&
    s.visibility !== 'hidden' &&
    Number(s.opacity) > 0.05
  const field = el as HTMLInputElement
  const text = String(
    (el as HTMLElement).innerText ||
      el.getAttribute('aria-label') ||
      field.labels?.[0]?.innerText ||
      field.placeholder ||
      field.value ||
      el.getAttribute('title') ||
      field.name ||
      '',
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  const href = el.getAttribute('href') ?? undefined
  stops.push({ el, focused: snapshot(el) })
  return {
    focus: {
      key,
      tag: el.tagName.toLowerCase(),
      text,
      ...(href ? { href } : {}),
      ...(el.getAttribute('role') ? { role: el.getAttribute('role') as string } : {}),
      ...(el.getAttribute('data-std-target') ? { target: el.getAttribute('data-std-target') as string } : {}),
      dialog: !!el.closest('[role=dialog],[role=alertdialog],[aria-modal=true],dialog'),
      none: false,
      frame: el.tagName === 'IFRAME',
      shown,
      ...(href?.startsWith('#') && href.length > 1 ? { anchorTarget: !!document.getElementById(decodeURIComponent(href.slice(1))) } : {}),
    },
    before,
  }
}
