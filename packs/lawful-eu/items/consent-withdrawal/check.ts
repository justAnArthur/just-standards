import type { Page } from 'playwright-core'
import { refused } from 'just-standards/sdk/firewall'
import { clickConsent, consentButtons, type Context, type Outcome, type Visit } from 'just-standards/sdk'
import type { ComputedStyleOf, DomDocument, DomElement, DomRoot } from 'just-standards/sdk/dom'

declare const document: DomDocument, getComputedStyle: ComputedStyleOf, location: { href: string; origin: string }

const AFTER_CHOICE_MS = 2500

/**
 * A control that reopens the consent choice, by its label: "Cookie settings", "Cookie-Einstellungen", "Nastavenia
 * cookies", "Gérer les cookies", "Change consent". Lowercased before it is matched.
 */
const REOPEN =
  /cookie[\s-]?(?:settings|preferences|einstellungen|instellingen|inställningar|indstillinger|beállítások|asetukset)|(?:manage|change|withdraw|update|edit|revoke)\s+(?:my\s+|your\s+)?(?:cookies?|consent|privacy)|privacy (?:settings|preferences|choices)|datenschutz-?einstellungen|privatsphäre-?einstellungen|einwilligung(?:en)?\s+(?:widerrufen|ändern|verwalten|anpassen)|nastaven\S*\s+(?:súborov\s+|souborů\s+)?cookies?|zmeniť súhlas|změnit souhlas|správa cookies|souhlas s cookies|paramètres (?:des )?cookies|gérer (?:les |mes )?cookies|préférences (?:de |des )?cookies|impostazioni (?:dei )?cookie|preferencias de cookies|configuración de cookies|ustawienia (?:plików )?cookie|evästeasetukset|definições de cookies|setări cookie/
/**
 * Consent managers' own reopen controls: Cookiebot's widget and renew(), CookieYes' revisit button, OneTrust's floating
 * and settings buttons, Complianz, Borlabs, Usercentrics, iubenda, Didomi, Klaro, Osano, Termly and the open-source
 * cookieconsent.
 */
const MANAGER_SELECTORS = [
  '#CookiebotWidget',
  '[href*="Cookiebot.renew"]',
  '[onclick*="Cookiebot.renew"]',
  '.cky-btn-revisit-wrapper',
  '.cky-btn-revisit',
  '#ot-sdk-btn-floating',
  '.ot-sdk-show-settings',
  '#ot-sdk-btn',
  '.cmplz-manage-consent',
  '[data-borlabs-cookie-preference]',
  '.borlabs-cookie-preference',
  '[onclick*="BorlabsCookie"]',
  '[onclick*="UC_UI.showSecondLayer"]',
  '[href*="UC_UI.showSecondLayer"]',
  '[data-testid="uc-privacy-button"]',
  '.iubenda-cs-preferences-link',
  '[onclick*="Didomi.preferences.show"]',
  '[href*="Didomi.preferences.show"]',
  '[onclick*="klaro.show"]',
  '.cc-revoke',
  '.termly-display-preferences',
  '[data-cc="c-settings"]',
  '[data-cc="show-preferencesModal"]',
]
/** A link to the cookie or privacy policy: the reopen control often lives there (Cookiebot's declaration). */
const POLICY = /cookie|datenschutz|privacy|ochrana osobných|ochrana osobních|súkromi|confidentialit|privacidad|privacit/

interface Probe {
  /** the banner had an accept button, and it was clicked */
  accepted?: string
  /** the banner had buttons but accept couldn't be clicked */
  unclickable?: string
  banner: boolean
  /** the reopen control found, with where: the page itself, or the policy page it links */
  found?: { label: string; where: string }
  /** the policy page looked at when the page itself had none */
  policy?: string
  /** the page the host refused the checker after the choice, so the control couldn't be looked for */
  unread?: string
}

/**
 * In the page: the label of the first control a visitor can see that reopens the consent choice, by a manager's selector
 * or its label. A control left in the markup but not rendered (display:none, visibility:hidden, transparent, or inside a
 * banner hidden after the choice) is none; one below the fold is, since scrolling reaches it.
 */
function reopenControl({ selectors, reopen }: { selectors: string[]; reopen: string }) {
  const pattern = new RegExp(reopen, 'i')
  const shown = (el: DomElement) => {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 1 || rect.height <= 1 || el.closest('[inert], [aria-hidden="true"]')) return false
    return el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : getComputedStyle(el).visibility !== 'hidden'
  }
  const labelOf = (el: DomElement) =>
    String(el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '')
      .replace(/\s+/g, ' ')
      .trim()
  const roots: DomRoot[] = [document]
  for (const host of document.querySelectorAll('*')) if (host.shadowRoot) roots.push(host.shadowRoot)
  for (const root of roots) {
    for (const selector of selectors) {
      const el = [...root.querySelectorAll(selector)].find(shown)
      if (el) return labelOf(el) || selector
    }
    for (const el of root.querySelectorAll('a, button, [role=button]')) {
      const label = labelOf(el)
      if (label && label.length <= 60 && pattern.test(label.toLowerCase()) && shown(el)) return label
    }
  }
  return undefined
}

/** In the page: a link on the same site to its cookie policy, else to its privacy policy. */
function policyLink(policy: string) {
  const pattern = new RegExp(policy, 'i')
  const found: { url: string; cookies: boolean }[] = []
  for (const link of document.querySelectorAll('a[href]')) {
    const url = new URL(link.getAttribute('href') ?? '', location.href)
    if (url.origin !== location.origin) continue
    const text = `${String(link.textContent ?? '')} ${url.pathname}`.toLowerCase()
    if (pattern.test(text)) found.push({ url: url.href, cookies: /cookie/.test(text) })
  }
  return (found.find(entry => entry.cookies) ?? found[0])?.url
}

const lookFor = (page: Page) => page.evaluate(reopenControl, { selectors: MANAGER_SELECTORS, reopen: REOPEN.source }).catch(() => undefined)

/** Opens `url`; true when the host refused the checker instead (a challenge can carry 200). */
async function turnedAway(page: Page, url: string) {
  const answer = await page.goto(url, { waitUntil: 'load' }).catch(() => null)
  return !!answer && refused(answer.status(), new Headers(await answer.allHeaders()))
}

/**
 * Accepts the banner, comes back as the same visitor, and looks for a way to change the choice: on the page, else on
 * the cookie or privacy policy it links.
 */
export async function probe(page: Page, visit: Visit): Promise<Probe> {
  const buttons = await consentButtons(page)
  if (buttons.length === 0) return { banner: false }
  const accept = buttons.find(button => button.kind === 'accept')
  if (!accept) return { banner: true }
  if (!(await clickConsent(page, accept))) return { banner: true, unclickable: accept.text }
  await page.waitForTimeout(AFTER_CHOICE_MS)
  if (await turnedAway(page, visit.final)) return { banner: true, accepted: accept.text, unread: new URL(visit.final).pathname }
  await page.waitForTimeout(1500)
  const here = await lookFor(page)
  if (here) return { banner: true, accepted: accept.text, found: { label: here, where: new URL(page.url()).pathname } }
  const policy = await page.evaluate(policyLink, POLICY.source).catch(() => undefined)
  if (!policy) return { banner: true, accepted: accept.text }
  if (await turnedAway(page, policy)) return { banner: true, accepted: accept.text, unread: new URL(policy).pathname }
  await page.waitForTimeout(1500)
  const there = await lookFor(page)
  const path = new URL(policy).pathname
  return { banner: true, accepted: accept.text, policy: path, ...(there ? { found: { label: there, where: path } } : {}) }
}

/**
 * Once the visitor accepts the cookie banner, a control to change or withdraw that choice stays reachable: a cookie
 * settings link or button, or the consent manager's floating button, on the page or on the cookie policy it links. A
 * site without a banner asked for no consent: not applicable.
 */
export default async function consentWithdrawal([visit]: Visit[], _ctx: Context): Promise<Outcome> {
  if (!visit) return { state: 'error', evidence: 'no page was visited' }
  const { banner, accepted, unclickable, found, policy, unread } = visit.probe as Probe
  if (!banner) return { state: 'na', evidence: 'no cookie banner: no consent was asked, so there is none to withdraw' }
  if (unclickable) return { state: 'error', evidence: `the banner's "${unclickable}" could not be clicked, so the choice after it could not be checked` }
  if (!accepted) return { state: 'na', evidence: 'the cookie banner offers no accept: no consent is given, so there is none to withdraw' }
  if (found) {
    const where = found.where === new URL(visit.final).pathname ? 'on the page' : `on ${found.where}, which the page links`
    return { state: 'pass', evidence: `after "${accepted}", "${found.label}" reopens the choice ${where}` }
  }
  if (unread)
    return {
      state: 'error',
      reason: 'refused',
      evidence: `after "${accepted}", the host refused the checker ${unread}, so whether the choice can be changed there isn't known`,
    }
  return {
    state: 'fail',
    evidence: `after "${accepted}", no way to change or withdraw the choice: no cookie-settings link or button, and no consent manager's reopen button, on the page${policy ? ` nor on ${policy}` : ' (and no cookie or privacy policy linked)'}`,
  }
}
