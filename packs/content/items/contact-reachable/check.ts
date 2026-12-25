import { type Context, get, type Outcome, pathOf, streamed } from 'just-standards/sdk'
import { type PageProblem, pagesFound, unlessUnread } from 'just-standards/sdk/links'
import { refusal } from 'just-standards/sdk/firewall'
import { type Anchor, anchorsOf, decoded, some } from 'just-standards/sdk/site'
import { visibleText } from 'just-standards/sdk/text'
import { htmlPages, quote, textNodes } from '../../shared.ts'

/** What a contact page is called, in the sites' languages, in a link's path or text. */
const CONTACT = /kontakt|contact|samband|kapcsolat|contatt|contacto|impressum|o-nas|about-us|um-okkum/i

/**
 * A phone number written in international form: `+421 900 200 200`, `00421 2 2086 2620`, `+298 358800`. National forms
 * (`0900 …`) look too much like other numbers to tell apart.
 */
const PHONE = /(?<![\w+])(?<!\d[\s.\-/])(?:\+|00)[1-9]\d{0,2}(?:[\s.\-/]?\(?\d{1,4}\)?){2,6}(?![\w])/g

const isContact = (link: Anchor) => /^(tel|mailto):/i.test(link.href) || CONTACT.test(link.href) || CONTACT.test(link.text)

/** A tel: link a phone can dial: digits, an optional +, visual separators, an optional extension. */
export function dialable(href: string) {
  const number = decoded(href.replace(/^tel:/i, ''))
  return /^\+?\d{4,15}(;ext=\d+|[,;pPwW]+[\d*#]*)*$/.test(number.replace(/[\s().\-/]/g, ''))
}

/** Phone numbers in the visible text that aren't inside a tel: link. */
export async function unlinkedPhones(html: string) {
  const withoutTel = html.replace(/<a\b[^>]*\bhref\s*=\s*["']?\s*tel:[\s\S]*?<\/a>/gi, '')
  const phones = (await textNodes(withoutTel)).flatMap(node => [...node.matchAll(PHONE)].map(match => match[0].trim()))
  // 8 to 15 digits: the length of a phone number with its country code
  return [...new Set(phones.filter(phone => (phone.match(/\d/g)?.length ?? 0) >= 8 && (phone.match(/\d/g)?.length ?? 0) <= 15))]
}

/** Domains no one reads mail at: the reserved examples, a theme's defaults, and one-letter names (`a@b.cc`). */
const NO_MAILBOX =
  /^(example|test|invalid|localhost)$|(^|\.)(example\.(com|org|net)|domain\.(com|org|net)|yourdomain\.\w+|yoursite\.\w+|company\.com|email\.com|mail\.example)$/i

/** Whether a mailto: link names a mailbox someone could read: an address, at a domain that isn't a placeholder. */
export function mailbox(href: string) {
  const address = decoded(href.replace(/^mailto:/i, '').split('?')[0] ?? '').trim()
  const domain = address.match(/^[^@\s]+@([^@\s]+\.[a-z]{2,})$/i)?.[1]
  if (!domain) return false
  const labels = domain.toLowerCase().split('.')
  return !NO_MAILBOX.test(domain) && !NO_MAILBOX.test(labels.at(-2) ?? '') && (labels.at(-2)?.length ?? 0) >= 2
}

/** A way to reach the business on a page: a tel: or mailto: link that works, a form, or an e-mail address in its text. */
async function offersContact(html: string) {
  const links = await anchorsOf(html)
  if (links.some(link => (/^tel:/i.test(link.href) && dialable(link.href)) || (/^mailto:/i.test(link.href) && mailbox(link.href)))) return true
  if (/<form\b/i.test(html)) return true
  return /[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}/i.test(await visibleText(html))
}

/** A contact page the host refused the checker: whether it offers a way in isn't known. */
const REFUSED = 'was refused to the checker'

/**
 * When a page's only way to get in touch is a link to a contact page, that link must lead somewhere: a page on the site
 * that answers 200 and offers a phone, an e-mail or a form. `reach` reads a target once per check.
 */
export async function followProblem(html: string, base: string, reach: (url: string) => Promise<string | undefined>) {
  const links = await anchorsOf(html)
  const footer = links.filter(link => link.inFooter)
  const own = footer.length > 0 ? footer : links
  if (own.some(link => (/^tel:/i.test(link.href) && dialable(link.href)) || (/^mailto:/i.test(link.href) && mailbox(link.href)))) return undefined
  const targets = own.filter(link => !/^(tel|mailto):/i.test(link.href) && isContact(link))
  // the contact page itself: its form or address is the way in
  if (targets.length === 0 || (await offersContact(html))) return undefined
  const problems: string[] = []
  for (const link of targets) {
    let url: URL
    try {
      url = new URL(link.href, base)
    } catch {
      problems.push(`${quote(link.href)} is not a link`)
      continue
    }
    url.hash = ''
    if (!/^https?:$/.test(url.protocol) || url.href === new URL(base).href.replace(/#.*$/, '')) {
      problems.push(`the contact link ${quote(link.href)} leads nowhere`)
      continue
    }
    const problem = await reach(url.href)
    // one that was refused may be the way in: nothing is missing for certain
    if (!problem || problem === REFUSED) return undefined
    problems.push(`the contact link ${quote(link.href)} ${problem}`)
  }
  return problems[0]
}

/**
 * What's wrong with a contact page: it doesn't answer, or offers no phone, e-mail or form. `unread` when the host refused
 * the checker the page instead: whether it offers one isn't known.
 */
export async function contactPageProblem(url: string, unread?: Set<string>) {
  try {
    const response = await get(url)
    const turnedAway = refusal(response)
    if (turnedAway) {
      await response.body?.cancel()
      unread?.add(`${pathOf(url)}: ${turnedAway}`)
      return REFUSED
    }
    if (response.status !== 200) {
      await response.body?.cancel()
      return `answers ${response.status}`
    }
    if (!/html/i.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel()
      return 'is not a page'
    }
    if (!(await offersContact(streamed(await response.text())))) return 'leads to a page with no phone, e-mail or form'
  } catch (error) {
    return `does not respond (${(error as Error).message})`
  }
}

export async function problemsOf(html: string): Promise<string[]> {
  const links = await anchorsOf(html)
  const footer = links.filter(link => link.inFooter)
  const problems: string[] = []
  if (!(footer.length > 0 ? footer : links).some(isContact)) {
    const empty = (await textNodes(html)).length === 0 ? ': its body is empty as served, so the page exists only once JavaScript runs' : ''
    problems.push(footer.length > 0 ? 'the footer has no tel:, mailto: or contact link' : `no footer, and no tel:, mailto: or contact link on the page${empty}`)
  }
  for (const link of links.filter(link => /^tel:/i.test(link.href) && !dialable(link.href)))
    problems.push(`tel: link ${quote(link.href)} isn't a number a phone can dial`)
  for (const link of links.filter(link => /^mailto:/i.test(link.href) && !mailbox(link.href))) {
    problems.push(`mailto: link ${quote(link.href)} isn't an address anyone reads`)
  }
  for (const phone of await unlinkedPhones(html)) problems.push(`${quote(phone)} is written out but not a tel: link`)
  return [...new Set(problems)]
}

/** Every sampled page's footer offers a way to reach the business, and phone numbers are links a phone can dial. */
export default async function contactReachable(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const failures: PageProblem[] = []
  const unread = new Set<string>()
  const reached = new Map<string, Promise<string | undefined>>()
  const reach = (url: string) => {
    let found = reached.get(url)
    if (!found) reached.set(url, (found = contactPageProblem(url, unread)))
    return found
  }
  for (const page of pages) {
    const problems = await problemsOf(page.html)
    const followed = problems.length ? undefined : await followProblem(page.html, page.final, reach)
    for (const problem of [...problems, ...(followed ? [followed] : [])]) failures.push({ page, said: `${pathOf(page.url)}: ${problem}` })
  }
  const clean: Outcome = {
    state: 'pass',
    evidence: `every page's footer links a phone, an e-mail or a contact page that offers one, and phone numbers are tel: links (${pages.length} pages)`,
  }
  // every failure is written on a page that was read
  if (failures.length)
    return unlessUnread(
      { state: 'fail', evidence: `${some(failures.map(({ said }) => said))} (${pages.length} pages checked)`, ...pagesFound(failures) },
      [...unread],
      'wrong',
    )
  return unlessUnread(clean, [...unread], 'missing')
}
