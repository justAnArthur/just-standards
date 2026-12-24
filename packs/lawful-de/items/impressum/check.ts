import { type Context, crawl, type Outcome, pathOf, sameUrl } from 'just-standards/sdk'
import { linksOf } from 'just-standards/sdk/links'
import { visibleText } from 'just-standards/sdk/text'
import { baselineOf, emailsOf, legalNames, type LegalPage, readLegalPage, rendersInBrowser, validVat } from 'just-standards/sdk/legal'
import { unreadReason } from 'just-standards/sdk/firewall'

const SHOWN = 3
/** How a link to the imprint is labelled, or its path: Impressum, Imprint, Anbieterkennzeichnung, Legal notice. */
const IMPRINT = /impressum|imprint|anbieterkennzeichnung|legal[\s-]notice|site[\s-]notice|rechtliche[\s-]hinweise/i
/** A German postcode before its town: `10115 Berlin`, `D-80331 München`. */
const POSTCODE = /(?<!\d)(?:D-)?\d{5}\s+\p{Lu}[\p{L}.-]+/u
/** Legal forms that are legal persons: they name who represents them (§ 5(1) Nr. 1). */
const LEGAL_PERSON = /GmbH|\bUG\b|\bAG\b|\bSE\b|\beG\b|\be\.\s?V\.|KGaA|gGmbH/
/** Legal forms entered in a register: they give the register and its number (§ 5(1) Nr. 4). */
const REGISTERED = /GmbH|\bUG\b|\bAG\b|\bSE\b|\bKG\b|\bOHG\b|\be\.\s?K\.|\beG\b|\be\.\s?V\.|KGaA|PartG/
const REPRESENTATIVE =
  /geschäftsführ|vertreten durch|vertretungsberechtigt|vorstand|inhaber(?:in)?\b|komplementär|managing director|represented by|\bceo\b|director/i
const REGISTER_NUMBER = /\b(?:HRB|HRA|GnR|GsR|VR|PR)\s*:?\s*\d{1,6}(?:\s?[A-Z]{1,2}\b)?/
const VAT_ID = /(?:USt\.?-?Id(?:Nr)?\.?|Umsatzsteuer-?Identifikationsnummer|VAT(?:\s?ID|\s?No\.?)?)\s*[:.]?\s*([A-Z]{2}(?:[\s.]?[\dA-Z]){2,14})(?![\dA-Z])/
/**
 * Headings a name with a legal form may run back over, up to the last of them: "Hilfe Impressum Acme GmbH", "Angaben
 * gemäß § 5 DDG Acme GmbH", "Impressum Verantwortlich Acme GmbH".
 */
const HEADING = /^.*(?<!\p{L})(?:impressum|imprint|anbieterkennzeichnung|verantwortlich|herausgeber|anbieter|betreiber|ddg|tmg)(?!\p{L})[:\s]+/iu
/** German legal forms: the operator of a German site is the first company named with one, not a processor it names. */
const GERMAN_FORM = /GmbH|\bUG\b|\bAG\b|\bSE\b|\bKG\b|\bOHG\b|\be\.\s?K\.|\beG\b|\be\.\s?V\.|KGaA|PartG/

/** What an imprint page lacks of what § 5 DDG asks and the check can read; empty when it holds all of it. */
export function imprintGaps(text: string, html: string) {
  const gaps: string[] = []
  const named = legalNames(text)
  const company = (named.find(name => GERMAN_FORM.test(name)) ?? named[0])?.replace(HEADING, '')
  if (!POSTCODE.test(text)) gaps.push('no address with a postcode')
  if (emailsOf(text, html).length === 0) gaps.push('no e-mail address')
  if (company && LEGAL_PERSON.test(company) && !REPRESENTATIVE.test(text)) gaps.push(`names no representative of ${company} (Geschäftsführer, Vorstand)`)
  // HRB, HRA, VR… name the register by their prefix; the court is often written "AG Hamburg", which reads as a legal form
  if (company && REGISTERED.test(company) && !REGISTER_NUMBER.test(text)) gaps.push(`gives no register number for ${company} (HRB …, HRA …)`)
  const vat = text.match(VAT_ID)?.[1]?.replace(/[\s.]/g, '')
  // text glued to the number ("DE123456789Impressum") is read off before it is judged
  if (vat && !validVat(vat) && !validVat(vat.replace(/[A-Z]+$/, ''))) gaps.push(`USt-IdNr. ${vat} is not in its format`)
  return { company, gaps }
}

/**
 * Every page of the crawl reaches an imprint within two clicks (a link on the page, or on a page it links), and the
 * imprint is a page that names the operator (for a company: its legal form, representative and register), an address
 * with a postcode and an e-mail address (DDG § 5).
 */
export default async function impressum({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url)
  const home = pages[0]
  if (!home || home.status === 0) return { state: 'error', evidence: `${asset.url} did not respond${home?.error ? ` (${home.error})` : ''}` }
  if (home.status >= 400) return { state: 'error', ...unreadReason(home), evidence: `${home.url} answered ${home.status}` }
  if (await rendersInBrowser(home.html))
    return {
      state: 'error',
      evidence: `${home.url} serves no links and almost no text (an app its scripts render in the browser, or a bot challenge): the checker reads the served HTML, so it couldn't check`,
    }

  const read = pages.filter(page => page.status === 200 && page.html)
  const linksFrom = new Map<string, string[]>()
  for (const page of read) linksFrom.set(page.url, [...new Set((await linksOf(page.html, page.final)).map(link => link.href))])
  const imprintLinks = new Set<string>()
  for (const page of read)
    for (const link of await linksOf(page.html, page.final)) if (IMPRINT.test(link.text) || IMPRINT.test(pathOf(link.href))) imprintLinks.add(link.href)
  if (imprintLinks.size === 0) return { state: 'fail', evidence: `none of ${read.length} pages links an imprint (Impressum)` }

  const baseline = await baselineOf(home.final)
  // an imprint the crawl already read (a page of its own, or a section of a one-pager linked as `/#impressum`) is read
  // from the crawl: the soft-404 test would take a one-pager's own section for the home page served again
  const onPage = (url: string) => read.find(page => sameUrl(page.final, url) || sameUrl(page.url, url))
  const readImprints = await Promise.all(
    [...imprintLinks].slice(0, 4).map(async url => {
      const page = onPage(url)
      if (page) return [url, { url, final: page.final, html: page.html, text: await visibleText(page.html), words: 0 } as LegalPage] as const
      return [url, await readLegalPage(url, baseline)] as const
    }),
  )
  const judged = readImprints.map(([url, page]) => {
    if ('problem' in page) return { url, gaps: [page.problem], company: undefined }
    return { url, ...imprintGaps((page as Extract<LegalPage, { text: string }>).text, page.html) }
  })
  const good = judged.filter(entry => entry.gaps.length === 0)
  if (good.length === 0) {
    const reasons = judged.slice(0, SHOWN).map(entry => `${pathOf(entry.url)} ${entry.gaps.join(', ')}`)
    return { state: 'fail', evidence: `the imprint falls short: ${reasons.join('; ')}` }
  }

  // reached in two clicks: the page links the imprint, or links a page that does (a contact page)
  const imprints = good.map(entry => entry.url)
  const isImprint = (url: string) => imprints.some(imprint => sameUrl(imprint, url))
  const hubs = read.filter(page => (linksFrom.get(page.url) ?? []).some(isImprint)).map(page => page.url)
  const unreached = read
    .filter(page => !isImprint(page.url) && !isImprint(page.final))
    .filter(page => {
      const links = linksFrom.get(page.url) ?? []
      return !links.some(isImprint) && !links.some(url => hubs.some(hub => sameUrl(hub, url)))
    })
    .map(page => pathOf(page.url))
  const best = good[0] as (typeof good)[number]
  if (unreached.length)
    return {
      state: 'fail',
      evidence: `${pathOf(best.url)} is a full imprint, but ${unreached.length} of ${read.length} pages don't reach it within two clicks (${unreached.slice(0, SHOWN).join(', ')})`,
    }
  const who = best.company ? `names ${best.company}` : 'names the operator'
  return {
    state: 'pass',
    evidence: `${pathOf(best.url)} ${who}, an address, an e-mail address and what its form asks, reached from all ${read.length} pages checked`,
  }
}
