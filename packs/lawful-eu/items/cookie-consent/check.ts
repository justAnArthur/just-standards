import type { Page } from 'playwright-core'
import { refused } from 'just-standards/sdk/firewall'
import { clickConsent, type ConsentButton, consentButtons, type Context, type Outcome, siteOf, trackingCookie, type Visit } from 'just-standards/sdk'
import { scrollThrough } from 'just-standards/sdk/probe'
import type { DomDocument } from 'just-standards/sdk/dom'

declare const document: DomDocument, location: { origin: string; href: string }, localStorage: { clear(): void }, sessionStorage: { clear(): void }

const AFTER_CHOICE_MS = 2500
/** Without a banner, what fires once the visitor has scrolled and stayed a moment. */
const AFTER_SCROLL_MS = 1500

interface Probe {
  buttons: ConsentButton[]
  /** the reject button, once clicked */
  rejected?: string
  /** it was there and could not be clicked */
  unclickable?: string
  /** the inner page visited after rejecting: the choice must hold there too */
  inner?: string
  /** the inner page the host refused the checker, so the choice wasn't seen to hold there */
  unread?: string
  /** tracker and third-party cookies after rejecting (on the home page and the inner page), or, without a banner, after scrolling */
  after: { name: string; why: string }[]
  /** `visit.requests` up to here belong to the reject path; after it, to the accept path */
  rejectEnd?: number
  /** the accept button, clicked in a fresh start (cookies and storage cleared) */
  accepted?: string
  /** tracker and third-party cookies after accepting */
  afterAccept: { name: string; why: string }[]
}

const trackingCookies = async (page: Page) => {
  const site = siteOf(new URL(page.url()).hostname)
  return (await page.context().cookies()).map(cookie => ({ name: cookie.name, why: trackingCookie(cookie, site) ?? '' })).filter(({ why }) => why)
}

/** In the page: the first link to another page of the same site, for checking the choice holds past the home page. */
function innerLink() {
  for (const link of document.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href') ?? ''
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) continue
    const url = new URL(href, location.href)
    if (url.origin === location.origin && url.href.split('#')[0] !== location.href.split('#')[0]) return url.href
  }
  return undefined
}

/**
 * Three paths a visitor takes:
 * - no banner: scrolls and stays, and nothing may track;
 * - reject on the first layer: nothing tracks afterwards, on the home page and on the next page they open;
 * - accept, from a fresh start: what tracks then shows the banner guards something (for the evidence).
 */
export async function probe(page: Page, visit: Visit): Promise<Probe> {
  const buttons = await consentButtons(page)
  if (buttons.length === 0) {
    await scrollThrough(page)
    await page.waitForTimeout(AFTER_SCROLL_MS)
    return { buttons, after: await trackingCookies(page), afterAccept: [] }
  }
  const probe: Probe = { buttons, after: [], afterAccept: [] }
  const reject = buttons.find(button => button.kind === 'reject')
  if (reject) {
    if (!(await clickConsent(page, reject))) return { ...probe, unclickable: reject.text }
    probe.rejected = reject.text
    await page.waitForTimeout(AFTER_CHOICE_MS)
    const seen = new Map((await trackingCookies(page)).map(cookie => [cookie.name, cookie]))
    const inner = await page.evaluate(innerLink)
    if (inner) {
      const answer = await page.goto(inner, { waitUntil: 'load' }).catch(() => null)
      await page.waitForTimeout(AFTER_CHOICE_MS)
      // a page the host refused the checker is not one it can say anything about
      const turnedAway = !!answer && refused(answer.status(), new Headers(await answer.allHeaders()))
      probe[turnedAway ? 'unread' : 'inner'] = new URL(inner).pathname
      for (const cookie of await trackingCookies(page)) seen.set(cookie.name, cookie)
    }
    probe.after = [...seen.values()]
  }
  probe.rejectEnd = visit.requests.length
  const accept = buttons.find(button => button.kind === 'accept')
  if (accept) {
    await page.context().clearCookies()
    await page.evaluate(() => (localStorage.clear(), sessionStorage.clear())).catch(() => {})
    await page.goto(visit.final, { waitUntil: 'load' }).catch(() => {})
    await page.waitForTimeout(1000)
    const again = (await consentButtons(page)).find(button => button.kind === 'accept')
    if (again && (await clickConsent(page, again))) {
      probe.accepted = again.text
      await page.waitForTimeout(AFTER_CHOICE_MS)
      probe.afterAccept = await trackingCookies(page)
    }
  }
  return probe
}

const quoted = (buttons: ConsentButton[]) => buttons.map(button => `"${button.text}"`).join(', ')
const named = (requests: Visit['requests']) => [...new Set(requests.flatMap(r => (r.tracker ? [`${r.tracker} (${new URL(r.url).host})`] : [])))]

/**
 * Whenever anything tracks (before a choice, after scrolling, or once the visitor accepts), a cookie banner offers reject
 * beside accept on its first layer, and rejecting stops tracking on the home page and the next page. A site where nothing
 * tracks at all needs no banner. What fires before any choice is also the `trackers` expectation's to report.
 */
export default async function cookieConsent([visit]: Visit[], _ctx: Context): Promise<Outcome> {
  if (!visit) return { state: 'error', evidence: 'no page was visited' }
  const { buttons, rejected, unclickable, inner, unread, after, rejectEnd, accepted, afterAccept } = visit.probe as Probe
  const accept = buttons.filter(button => button.kind === 'accept')
  const settings = buttons.filter(button => button.kind === 'settings')
  if (buttons.length === 0) {
    const trackers = named(visit.requests)
    const cookies = [...new Set([...visit.cookies.filter(c => c.tracking).map(c => `${c.name} (${c.tracking})`), ...after.map(c => `${c.name} (${c.why})`)])]
    if (trackers.length || cookies.length) {
      return {
        state: 'fail',
        evidence: `no cookie banner, while ${[...trackers, ...(cookies.length ? [`cookies ${cookies.slice(0, 6).join(', ')}`] : [])].join(', ')} track`,
      }
    }
    return { state: 'pass', evidence: 'no cookie banner, and nothing tracks, before or after scrolling the page' }
  }
  if (unclickable) return { state: 'fail', evidence: `the banner's "${unclickable}" could not be clicked` }
  if (!rejected) {
    const other = settings.length ? `, only ${quoted(settings)}` : ''
    return { state: 'fail', evidence: `the cookie banner offers ${quoted(accept) || quoted(buttons)} but no reject on its first layer${other}` }
  }
  const end = rejectEnd ?? visit.requests.length
  const sent = named(visit.requests.slice(0, end).filter(r => r.interacted))
  // cookies set before the choice are the `trackers` expectation's to report
  const fresh = after.filter(cookie => !visit.cookies.some(before => before.name === cookie.name)).map(cookie => `${cookie.name} (${cookie.why})`)
  const where = inner ? ` (on the home page and ${inner})` : ''
  const failures = [
    ...(sent.length ? [`after "${rejected}", requests to ${sent.join(', ')}${where}`] : []),
    ...(fresh.length ? [`after "${rejected}", cookies ${fresh.slice(0, 8).join(', ')}${where}`] : []),
  ]
  if (failures.length) return { state: 'fail', evidence: failures.join('; ') }
  if (unread)
    return {
      state: 'error',
      reason: 'refused',
      evidence: `after "${rejected}", the host refused the checker ${unread}, so whether the choice holds past the home page isn't known`,
    }
  const tracked = [...named(visit.requests.slice(end)), ...afterAccept.map(cookie => `${cookie.name} (${cookie.why})`)]
  const guarded = accepted ? `; after "${accepted}", ${tracked.length ? `${tracked.slice(0, 4).join(', ')} start` : 'nothing tracks either'}` : ''
  return {
    state: 'pass',
    evidence: `the banner offers ${quoted(buttons.filter(b => b.kind === 'reject'))} beside ${quoted(accept) || 'its other choices'}; after "${rejected}" nothing tracks${inner ? `, on the home page nor ${inner}` : ''}${guarded}`,
  }
}
