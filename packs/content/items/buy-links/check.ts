import type { CDPSession, Page } from 'playwright-core'
import { type Context, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import { closeBanner, scrollThrough } from 'just-standards/sdk/probe'
import { short, some } from 'just-standards/sdk/site'
import type { DomDocument, DomElement, DomLocation, DomRoot } from 'just-standards/sdk/dom'

// In the page: what the functions handed to `page.evaluate` touch.
declare const document: DomDocument, location: DomLocation
declare const getComputedStyle: (el: DomElement) => { pointerEvents: string }
declare const window: {
  stdBuy?: { links: DomElement[]; others: DomElement[] }
  jQuery?: { _data?(node: unknown, key: 'events'): Record<string, { selector?: string; handler?: unknown }[]> | undefined }
}

const VERBS = [
  '(?:buy|purchase|pre-?order|order|checkout)|book (?:now|online|a table)|add to (?:cart|basket|bag)',
  'kúpiť|kúpte|objednať|objednajte|rezervovať|(?:(?:pridať|vložiť) )?do košíka',
  'koupit|kupte|objednat|objednejte|rezervovat|(?:(?:přidat|vložit) )?do košíku',
  '(?:jetzt |hier |online )?(?:kaufen|bestellen|buchen)|in den warenkorb',
  'kup|zamów|zarezerwuj|(?:dodaj )?do koszyka',
  'megveszem|megvásárolom|megrendelem|megrendelés|kosárba',
  'acheter|commander|ajouter au panier|réserver|comprar|añadir al carrito|reservar|acquista|compra|ordina|aggiungi al carrello|prenota',
  'køb|bestil|læg i kurv|kaupa|panta|keypa',
]
const AFTER =
  'now|online|here|today|tickets?|it|this|yours?|teraz|hneď|ihneď|tu|sa|si|lístky|vstupenky|termín|nyní|ihned|zde|se|lístek|termin|tutaj|jetzt|hier|maintenant|en ligne|ahora|aquí|ora|adesso|nu|núna'
const PRICE = String.raw`(?:za |for |od |from |für |ab )?(?:[€$£]\s?\d[\d\s.,]*|\d[\d\s.,]*\s?(?:€|eur|kč|zł|\$|£))`
/**
 * A link's whole text that asks to buy, order or book: the verb, alone or with a word such as "now", "online" or a price.
 * "Order history", "Buy guide" and "Compra segura" are other things; a name after the verb ("Kúpiť víno") isn't known.
 */
export const BUY = new RegExp(String.raw`^(?:${VERBS.join('|')})(?: (?:${AFTER}))*(?: ${PRICE})?\s*[!→›»>]*$`, 'iu')

/** Links read on each page, one for each kind: the same words in the same markup share their script. */
const KINDS = 10
/** After the visitor's first move: scripts held back until then load and start. */
const LATE_MS = 1500
/** A tag manager's or a bot guard's own listeners hear every click and do nothing for the visitor. */
const ONLOOKER =
  /^https?:\/\/([\w-]+\.)*(googletagmanager\.com|google-analytics\.com|gstatic\.com\/recaptcha|connect\.facebook\.net|hotjar\.com|clarity\.ms|analytics\.tiktok\.com|snap\.licdn\.com|bat\.bing\.com)\b/
/** The events of a tap, and those that can act on it: a script that hears only the touch going down may just draw a ripple. */
const TAP = /^(click|touchstart|touchend|pointerdown|pointerup|mousedown|mouseup)$/
/** What a phone also sends on a tap, and a script may open something on. */
const POINTED = /^(mouseenter|mouseover|focus|focusin)$/
const ACTS = /^(click|touchend|pointerup|mouseup)$/

interface Kind {
  text: string
  href: string
  /** how many links of the page are of this kind */
  count: number
  /** React or jQuery says a handler is meant for this link, though it listens further up */
  claimed: boolean
}

/** `handled`: a script listens for a tap on this link. `dead`: none does, anywhere. `unsure`: one hears it among other things. */
type Verdict = 'handled' | 'dead' | 'unsure'

export interface Probe {
  /** links that ask to buy or order, wherever they lead */
  links: number
  read: (Kind & { verdict: Verdict })[]
  /** kinds past the limit */
  unread: number
  /** scripts the checker didn't get: a click handler, or the link itself, may be in one */
  missing: { url: string; own: boolean }[]
}

/** In the page: its visible buy links, and one of each kind that has no address, kept in `window.stdBuy`. */
function collect([source, flags]: [string, string]): { links: number; kinds: Kind[]; scripts: string[] } {
  const buy = new RegExp(source, flags)
  const here = location.href.replace(/#.*$/, '')
  const roots: DomRoot[] = [document]
  for (const root of roots) for (const el of root.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot)
  // a link inside an SVG has no innerText
  const anchors = roots.flatMap(root => [...root.querySelectorAll('a[href]')]).filter(el => typeof el.innerText === 'string')
  /** Whether a link has no address: nothing, "#", a script that does nothing, a place this page doesn't have. */
  const nowhere = (el: DomElement) => {
    const href = (el.getAttribute('href') ?? '').trim()
    if (/^javascript:/i.test(href)) return /^javascript:\s*(void\s*\(?\s*0\s*\)?)?\s*;*$/i.test(href)
    // "#/shop" is a router's; with a <base>, "#" is the base's address: a link to another page
    if ((href !== '' && !href.startsWith('#')) || /^#([/!]|top$|:~:)/i.test(href) || String(el.href).replace(/#.*$/, '') !== here) return false
    const id = href.slice(1)
    if (!id) return true
    let name = id
    try {
      name = decodeURIComponent(id)
    } catch {
      // a malformed escape: as written
    }
    return !roots.some(root =>
      [...root.querySelectorAll('[id], a[name]')].some(at => [id, name].includes(at.id) || [id, name].includes(at.getAttribute('name') ?? '')),
    )
  }
  const wordsOf = (el: DomElement) => (el.innerText.trim() || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim()
  // the page's other links, with an address and without: a script that listens on these too isn't there for the buy link
  const others = anchors.filter(el => !buy.test(wordsOf(el)))
  const bare = document.createElement('a')
  bare.setAttribute('href', '#')

  const reactClick = (el: DomElement) =>
    [el, ...el.querySelectorAll('*')].some(
      at => (Object.entries(at).find(([key]) => key.startsWith('__reactProps$'))?.[1] as { onClick?: unknown } | undefined)?.onClick,
    )
  // next/link gives every link an onClick of its own
  const reactLinks = others.some(reactClick)
  const jQueryClicks = (at: unknown) => window.jQuery?._data?.(at, 'events')?.click ?? []
  const shared = new Set(others.flatMap(jQueryClicks).map(({ handler }) => handler))
  const claims = (el: DomElement) => {
    if (reactClick(el) && !reactLinks) return true
    if (jQueryClicks(el).some(({ handler, selector }) => !selector && !shared.has(handler))) return true
    for (let at: DomElement | DomDocument | null = el.parentElement; at; at = at === document ? null : ((at as DomElement).parentElement ?? document)) {
      for (const { selector } of jQueryClicks(at)) {
        try {
          // `a[href="#"]` is every placeholder link, whether or not the page has another
          if (selector && el.closest(selector) && !bare.matches(selector) && !others.some(other => other.closest(selector))) return true
        } catch {
          // a selector only jQuery reads
        }
      }
    }
    return false
  }

  const kinds = new Map<string, Kind & { el: DomElement }>()
  let links = 0
  for (const el of anchors) {
    const text = wordsOf(el)
    if (text.length > 40 || !buy.test(text)) continue
    const box = el.getBoundingClientRect()
    if (box.width === 0 || box.height === 0 || el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) continue
    links++
    if (!nowhere(el)) continue
    // the page one is on, sold out, or the head of a submenu: not a way to buy that is broken
    if (el.matches('[aria-current]:not([aria-current="false"]), [aria-disabled="true"], [disabled], .disabled, [aria-haspopup]:not([aria-haspopup="false"])'))
      continue
    if (getComputedStyle(el).pointerEvents === 'none') continue
    // a menu marks the page one is on by a class; a slider's "slick-active" is the product in view
    const names = `${el.getAttribute('class')} ${el.closest('li')?.getAttribute('class')}`.split(/\s+/)
    if (el.closest('nav, [role="navigation"], [class*="menu" i]') && names.some(name => /^(active|current|current[-_](menu|page)[-_]item)$/i.test(name)))
      continue
    let submenu = false
    if (el.parentElement?.matches('li'))
      for (let next = el.nextElementSibling; next; next = next.nextElementSibling)
        submenu ||= next.matches('ul, ol, [role="menu"]') || !!next.querySelector('ul a, ol a')
    if (submenu) continue
    const href = (el.getAttribute('href') ?? '').trim()
    const key = [text, href, el.getAttribute('class'), el.parentElement?.getAttribute('class')].join('|')
    const kind = kinds.get(key)
    if (kind) kind.count++
    else kinds.set(key, { text, href, count: 1, claimed: claims(el), el })
  }
  const found = [...kinds.values()]
  window.stdBuy = { links: found.map(kind => kind.el), others: [...others.filter(el => !nowhere(el)).slice(0, 5), ...others.filter(nowhere).slice(0, 5)] }
  return {
    links,
    kinds: found.map(({ text, href, count, claimed }) => ({ text, href, count, claimed })),
    // the ones a browser loads: not for old browsers, nor held as plain text until the visitor consents
    scripts: [...document.querySelectorAll('script[src]:not([nomodule])')]
      .filter(script => /^(|module|(text|application)\/(x-)?(java|ecma)script)$/i.test((script.getAttribute('type') ?? '').trim()))
      .map(script => (script as DomElement & { src: string }).src),
  }
}

/** A listener on one of a list of nodes: its event, and where its code is. */
interface Heard {
  type: string
  at: string
}

/** Every listener on the nodes an in-page expression gives, onlookers' left out. */
async function listenersOf(cdp: CDPSession, scripts: Map<string, string>, expression: string): Promise<Heard[]> {
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression })
  if (!result.objectId || exceptionDetails) throw new Error('the links could not be read from the page')
  const heard: Heard[] = []
  for (const { name, value } of (await cdp.send('Runtime.getProperties', { objectId: result.objectId, ownProperties: true })).result) {
    if (!/^\d+$/.test(name) || !value?.objectId) continue
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: value.objectId })
    for (const { type, scriptId, lineNumber, columnNumber } of listeners)
      if (!ONLOOKER.test(scripts.get(scriptId) ?? '')) heard.push({ type, at: `${type} ${scriptId}:${lineNumber}:${columnNumber}` })
  }
  return heard
}

/** Scripts the page asks for that the checker didn't get. One that is gone (404), or that the site's own policy blocks, is missing for visitors too. */
function missingScripts(visit: Visit, asked: string[]): Probe['missing'] {
  const failed = visit.requests.filter(({ type, tracker, status, answered, failure }) => {
    const gone = [404, 410].includes(answered ?? status) || failure === 'csp'
    return type === 'script' && !tracker && !gone && (failure !== undefined || status >= 400)
  })
  // asked for and neither answered nor failed yet
  const ended = new Set(visit.requests.map(({ url }) => url))
  const waiting = asked.filter(url => /^https?:/.test(url) && !ended.has(url) && !ONLOOKER.test(url))
  const host = new URL(visit.final).host
  return [...failed.map(({ url, thirdParty }) => ({ url, own: !thirdParty })), ...waiting.map(url => ({ url, own: new URL(url).host === host }))]
}

/**
 * Reads which scripts listen for a tap on each buy link that has no address. Nothing is tapped: a tap on a stranger's
 * shop may order, and what it does or doesn't show proves little.
 */
export async function probe(page: Page, visit: Visit): Promise<Probe> {
  await closeBanner(page)
  // sites hold scripts back until the visitor first moves, scrolls or presses a key
  await page.mouse.move(100, 200)
  await page.mouse.move(120, 260)
  await page.mouse.wheel(0, 200)
  await page.keyboard.press('Shift')
  await scrollThrough(page)
  await page.waitForTimeout(LATE_MS)
  const { links, kinds, scripts } = await page.evaluate(collect, [BUY.source, BUY.flags] as [string, string])
  const missing = missingScripts(visit, scripts)
  if (kinds.length === 0) return { links, read: [], unread: 0, missing }

  const names = new Map<string, string>()
  const cdp = await page.context().newCDPSession(page)
  cdp.on('Debugger.scriptParsed', script => void names.set(script.scriptId, script.url))
  await cdp.send('Debugger.enable')
  await cdp.send('Debugger.setSkipAllPauses', { skip: true })
  const everyLink = new Set((await listenersOf(cdp, names, 'window.stdBuy.others')).map(({ at }) => at))
  const read: Probe['read'] = []
  for (const [index, kind] of kinds.slice(0, KINDS).entries()) {
    const link = `window.stdBuy.links[${index}]`
    const own = await listenersOf(cdp, names, `[${link}, ...${link}.querySelectorAll('*')]`)
    const around = await listenersOf(
      cdp,
      names,
      `(() => { const up = [window]; for (let n = ${link}.parentNode; n; n = n.parentNode || n.host) up.push(n); return up })()`,
    )
    const hears =
      [...own, ...around].some(({ type }) => TAP.test(type)) ||
      own.some(({ type }) => POINTED.test(type)) ||
      (kind.href.startsWith('#') && around.some(({ type }) => /^(hashchange|popstate)$/.test(type)))
    const meant = kind.claimed || own.some(({ type, at }) => ACTS.test(type) && !everyLink.has(at))
    read.push({ ...kind, verdict: meant ? 'handled' : hears ? 'unsure' : 'dead' })
  }
  await cdp.send('Debugger.disable')
  return { links, read, unread: Math.max(0, kinds.length - KINDS), missing }
}

/** No visible link that asks to buy or order lacks both an address and a script, on the home page and a sample. */
export default async function buyLinks(visits: Visit[], _ctx: Context): Promise<Outcome> {
  const pages = visits.map(visit => ({ where: pathOf(visit.final), ...(visit.probe as Probe) }))
  const read = pages.flatMap(({ where, read, missing }) => read.map(link => ({ where, missing, ...link })))
  const named = ({ where, text, href, count }: (typeof read)[number]) =>
    `${where}: "${short(text)}"${count > 1 ? ` (${count} links)` : ''}, whose address is "${short(href)}"`
  const dead = read.filter(link => link.verdict === 'dead')
  const sure = dead.filter(link => link.missing.length === 0)
  if (sure.length) return { state: 'fail', evidence: `${some(sure.map(link => `${named(link)}, leads nowhere`))}: no script listens for a tap` }
  const [lost] = dead
  if (lost) {
    return {
      state: 'error',
      evidence: `${named(lost)}, has no script, but the checker didn't get every script of the page (${short(lost.missing[0]?.url ?? '', 100)}), and one may handle it`,
    }
  }
  const unread = pages.reduce((sum, page) => sum + page.unread, 0)
  if (unread) return { state: 'error', evidence: `${unread} kinds of buy links without an address were left unread: more than ${KINDS} on a page` }
  const links = pages.reduce((sum, page) => sum + page.links, 0)
  const own = pages.flatMap(({ where, missing }) => missing.filter(script => script.own).map(({ url }) => `${where}: ${short(url, 100)}`))
  // what such a script draws, the checker never saw
  if (own.length) return { state: 'error', evidence: `no dead buy link seen, but the checker didn't get every script of the site: ${some(own)}` }
  if (links === 0) return { state: 'na', evidence: 'no visible link asks to buy or order' }
  const unsure = read.filter(link => link.verdict === 'unsure')
  if (unsure.length)
    return {
      state: 'manual',
      evidence: `${some(unsure.map(named))}: scripts listen, but for other links too or for more than a tap on it; tap it to see whether it leads anywhere`,
    }
  const how = read.length ? `an address, or a script that listens for a tap on it (${read.length} without an address)` : 'an address'
  return { state: 'pass', evidence: `every link that asks to buy or order has ${how}: ${links} links` }
}
