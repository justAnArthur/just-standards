import { unlessUnread } from 'just-standards/sdk/links'
import { type Context, crawl, get, hostOf, type Outcome, pathOf, select } from 'just-standards/sdk'
import { challenged, unreadReason, refusal } from 'just-standards/sdk/firewall'
import { PAGES } from '../../headers.ts'

const SHOWN = 5
/** Redirect hops followed by hand, so a cookie set on a hop (a locale redirect from `/`) is seen. */
const HOPS = 5
/** Login and account pages linked from the home page, asked for besides the crawl. */
const LOGIN_PAGES = 3
const LOGIN = /\b(log ?in|sign ?in|prihl[aá]s|anmelden|connexion|my account|m[oô]j [uú][cč]et)\b/i
const LOGIN_PATH = /\/(login|signin|sign-in|account|auth|admin|prihlasenie)\b/i

export interface Cookie {
  name: string
  value: string
  secure: boolean
  httpOnly: boolean
  /** lowercased: lax, strict, none; undefined when not set */
  sameSite?: string
  path?: string
  domain?: string
  /** a Set-Cookie that deletes the cookie: Max-Age=0 or an Expires in the past */
  deleting: boolean
}

export function parseCookie(header: string, now = Date.now()): Cookie {
  const [pair = '', ...attributes] = header.split(';').map(part => part.trim())
  const at = pair.indexOf('=')
  const name = (at < 0 ? pair : pair.slice(0, at)).trim()
  const value = at < 0 ? '' : pair.slice(at + 1).trim()
  const attrs = new Map(
    attributes.map(attribute => {
      const eq = attribute.indexOf('=')
      return eq < 0 ? [attribute.toLowerCase(), ''] : [attribute.slice(0, eq).trim().toLowerCase(), attribute.slice(eq + 1).trim()]
    }),
  )
  const expires = attrs.get('expires')
  const maxAge = attrs.get('max-age')
  return {
    name,
    value,
    secure: attrs.has('secure'),
    httpOnly: attrs.has('httponly'),
    sameSite: attrs.get('samesite')?.toLowerCase() || undefined,
    path: attrs.get('path'),
    domain: attrs.get('domain'),
    deleting: (maxAge !== undefined && Number(maxAge) <= 0) || (expires !== undefined && Date.parse(expires) < now),
  }
}

/** A JWT or a long opaque token: a credential, whatever the cookie is called. */
const tokenValue = (value: string) => /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/.test(value) || /^(s%3A)?[A-Za-z0-9+/_.%-]{32,}={0,2}$/.test(value)

/** A cookie that carries a login or a session: script must never read it. CSRF tokens are often read by script on purpose. */
export const sessionLike = (name: string, value = '') =>
  !/csrf|xsrf/i.test(name) &&
  (/sess|^sid$|^_?s_?id$|auth|token|jwt|login|logged_in|remember|^connect\.sid$|^phpsessid$|^jsessionid$/i.test(name) || tokenValue(value))

/** The cookie's role, by what it carries: a session or login, or anything else (preferences, consent, analytics). */
export const roleOf = (cookie: Cookie) => (sessionLike(cookie.name, cookie.value) ? 'session' : 'other')

/** What a cookie lacks for its role, or an empty list. */
export function cookieProblems(cookie: Cookie): string[] {
  const missing: string[] = []
  if (!cookie.secure) missing.push('Secure')
  if (!cookie.sameSite) missing.push('SameSite')
  else if (cookie.sameSite === 'none' && !cookie.secure) missing.push('Secure (SameSite=None requires it)')
  if (roleOf(cookie) === 'session') {
    if (!cookie.httpOnly) missing.push('HttpOnly (it carries a session or token)')
    if (cookie.sameSite === 'none') missing.push('SameSite Lax or Strict (a session cookie sent on cross-site requests is CSRF)')
  }
  if (cookie.name.startsWith('__Host-') && (cookie.domain || cookie.path !== '/')) missing.push('Path=/ and no Domain (its __Host- prefix requires them)')
  return missing
}

/** The Set-Cookie headers of every hop from `url` to its final answer: a redirect's cookie is lost by a fetch that follows it. */
async function hops(url: string, unread: string[]) {
  const found: string[] = []
  let at = url
  for (let hop = 0; hop < HOPS; hop++) {
    let response: Response
    try {
      // each hop asked for anew: the cookies the site sets now are the measure, not those of an answer another check got
      response = await get(at, { redirect: 'manual', cache: 'no-store' })
    } catch {
      break
    }
    await response.body?.cancel()
    const turnedAway = refusal(response)
    if (turnedAway) {
      unread.push(`${pathOf(at)}: ${turnedAway}`)
      break
    }
    found.push(...response.headers.getSetCookie())
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || !location) break
    at = new URL(location, at).href
  }
  return found
}

/** Login and account pages the home page links to, on the site's host. */
async function loginPages(html: string, base: string) {
  const host = hostOf(base)
  const links = new Set<string>()
  for (const anchor of await select(html, 'a[href]')) {
    const href = anchor.attrs.href?.trim()
    if (!href || !(LOGIN.test(anchor.text) || LOGIN_PATH.test(href))) continue
    try {
      const url = new URL(href, base)
      if (/^https?:$/.test(url.protocol) && hostOf(url.href) === host) links.add(url.href.replace(/#.*$/, ''))
    } catch {
      // not a URL
    }
  }
  return [...links].slice(0, LOGIN_PAGES)
}

/**
 * Every cookie the site sets over HTTP carries the flags its role needs: Secure and SameSite on all, HttpOnly and
 * Lax/Strict on a session or token (by name or by a token value), the `__Host-` rules on that prefix. Read from every
 * Set-Cookie on the crawl sample, on each redirect hop of a redirected page, and on the login pages the home page links
 * to. Cookies a script sets after the consent banner is accepted need a browser, and are not read here.
 */
export default async function cookieFlags({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url, PAGES)
  const first = pages[0]
  if (!first || first.status === 0) return { state: 'error', evidence: `${asset.url} did not respond${first?.error ? ` (${first.error})` : ''}` }
  const blocked = pages.find(page => challenged(page))
  if (blocked) return { state: 'error', reason: 'refused', evidence: `${pathOf(blocked.url)}: ${challenged(blocked)}` }
  if (first.status >= 400) return { state: 'error', ...unreadReason(first), evidence: `${first.url} answered ${first.status}` }

  // where each header came from: the page's own answer, every hop when it was redirected
  const sets: { header: string; where: string }[] = []
  const unread: string[] = []
  const answered = pages.filter(page => page.status > 0)
  for (const page of answered) {
    const redirected = page.final !== page.url || page === first
    const headers = redirected ? await hops(page.url, unread) : page.headers.getSetCookie()
    for (const header of headers) sets.push({ header, where: pathOf(page.url) })
  }
  const logins = await loginPages(first.html, first.final)
  for (const url of logins) for (const header of await hops(url, unread)) sets.push({ header, where: pathOf(url) })

  const seen = new Map<string, { cookie: Cookie; where: string }>()
  for (const { header, where } of sets) {
    const cookie = parseCookie(header)
    if (!cookie.name || cookie.deleting || seen.has(cookie.name)) continue
    seen.set(cookie.name, { cookie, where })
  }
  const read = `${answered.length} pages${logins.length ? ` and ${logins.length} login pages` : ''}, redirect hops included; cookies set by script after consent need a browser and are not read`
  // a refused page may set the cookie that lacks a flag
  if (seen.size === 0) return unlessUnread({ state: 'pass', evidence: `no cookies set on ${read}` }, unread, 'missing')

  const failures = [...seen.values()].flatMap(({ cookie, where }) => {
    const missing = cookieProblems(cookie)
    return missing.length > 0 ? [`${cookie.name} (set on ${where}) lacks ${missing.join(', ')}`] : []
  })
  const names = [...seen.values()].map(({ cookie }) => `${cookie.name}${roleOf(cookie) === 'session' ? ' (session)' : ''}`).join(', ')
  if (failures.length === 0)
    return unlessUnread({ state: 'pass', evidence: `${seen.size} cookies (${names}) carry the flags their role needs (${read})` }, unread, 'missing')
  const more = failures.length > SHOWN ? `; and ${failures.length - SHOWN} more` : ''
  return { state: 'fail', evidence: `${failures.slice(0, SHOWN).join('; ')}${more} (${read})` }
}
