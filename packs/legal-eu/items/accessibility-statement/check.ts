import { type Context, crawl, type Outcome, pathOf, sameUrl, select } from 'just-standards/sdk'
import { linksOf } from 'just-standards/sdk/links'
import { baselineOf, type LegalPage, type Lexicon, matchIn, readLegalPage } from 'just-standards/sdk/legal'

const SHOWN = 4
/** Fewer words than this is a badge or a sentence, not a statement. */
export const MIN_WORDS = 120

/** What the link to the statement says, by text or by its path. */
const LINK =
  /accessib|a11y|prístupnos|pristupnos|přístupnost|barrierefrei|aðgengi|tilgængelighed|tilgaengelighed|accessibilit|accesibilidad|accessibilità|dostępnoś|akadálymentes|wcag/i
/** The standard or the law it is measured against. */
const STANDARD = /WCAG|EN\s?301\s?549|2019\/882|accessibility act|351\/2022|zákon\S* o prístupnosti|barrierefreiheitsstärkungsgesetz|\bBFSG\b|BITV/i
/** How far the service conforms: fully, partly, or not. */
const STATUS: Lexicon = {
  sk: /(?:plne|čiastočne|nie je)\s+(?:v\s+)?súlad|stav súladu|nesúlad/,
  cs: /(?:plně|částečně|není)\s+(?:v\s+)?soulad|stav souladu|nesoulad/,
  en: /(?:fully|partially|partly|not)\s+(?:conformant|compliant|conform)|non-?conforman|conformance status|compliance status/,
  de: /(?:vollständig|teilweise|nicht)\s+(?:barrierefrei|vereinbar|konform)|stand der vereinbarkeit/,
  fo: /fult|lutvíst|samsvar/,
  da: /(?:fuldt|delvist|ikke)\s+(?:overholde|i overensstemmelse)|overholdelsesstatus/,
  pl: /(?:w pełni|częściowo|nie jest)\s+zgodn|stan zgodności/,
  hu: /(?:teljes mértékben|részben|nem)\s+megfelel/,
  fr: /(?:totalement|partiellement|non)\s+conforme|état de conformité/,
  es: /(?:plenamente|parcialmente|no)\s+conforme|situación de cumplimiento/,
  it: /(?:pienamente|parzialmente|non)\s+conforme|stato di conformità/,
}
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/
const CONTACT_LINK = /contact|kontakt|feedback|spätn|zpětn|rückmeld|samband/
const DATE = /\b(?:19|20)\d\d\b/

/** What a statement page lacks; empty when it names a standard, a conformance status, a way to report a barrier and a date. */
export async function statementGaps(page: Extract<LegalPage, { text: string }>) {
  const gaps: string[] = []
  if (page.words < MIN_WORDS) gaps.push(`${page.words} words, under ${MIN_WORDS}`)
  if (!STANDARD.test(page.text)) gaps.push('names no standard (WCAG, EN 301 549, the EAA or its national law)')
  if (!matchIn(STATUS, page.lang, page.text)) gaps.push('states no conformance status (fully, partially or not conformant)')
  const reach = await select(page.html, 'a[href^="mailto:" i], a[href^="tel:" i], form')
  const contactLink = (await linksOf(page.html, page.final)).some(link => CONTACT_LINK.test(link.text))
  if (reach.length === 0 && !EMAIL.test(page.text) && !contactLink) gaps.push('gives no way to report a barrier (an e-mail, a phone, a form or a contact link)')
  if (!DATE.test(page.text)) gaps.push('is not dated')
  return gaps
}

/**
 * Every page of the crawl links an accessibility statement, and it is one: an HTML page that names the standard and the
 * law, states how far the service conforms, gives a way to report a barrier, and is dated (EAA Annex V, W3C's model).
 */
export default async function accessibilityStatement({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url)
  const home = pages[0]
  if (!home || home.status === 0) return { state: 'error', evidence: `${asset.url} did not respond${home?.error ? ` (${home.error})` : ''}` }
  if (home.status >= 400) return { state: 'error', evidence: `${home.url} answered ${home.status}` }

  const read = pages.filter(page => page.status === 200 && page.html)
  const linksFrom = new Map<string, string[]>()
  for (const page of read) {
    const links = (await linksOf(page.html, page.final)).filter(link => LINK.test(link.text) || LINK.test(pathOf(link.href)))
    linksFrom.set(page.url, [...new Set(links.map(link => link.href))].slice(0, 3))
  }
  const linked = [...new Set([...linksFrom.values()].flat())]
  const baseline = await baselineOf(home.final)
  const gaps = new Map(
    await Promise.all(
      linked.map(async url => {
        const page = await readLegalPage(url, baseline)
        return [url, 'problem' in page ? [page.problem] : await statementGaps(page)] as const
      }),
    ),
  )
  const good = linked.filter(url => gaps.get(url)?.length === 0)

  const unlinked: string[] = []
  const short: string[] = []
  for (const page of read) {
    const links = linksFrom.get(page.url) ?? []
    if (links.length === 0) {
      // the statement itself needn't link itself
      if (!linked.some(url => sameUrl(url, page.url) || sameUrl(url, page.final))) unlinked.push(pathOf(page.url))
    } else if (!links.some(url => good.includes(url))) short.push(pathOf(page.url))
  }

  const failures: string[] = []
  if (unlinked.length) failures.push(`${unlinked.length} of ${read.length} pages link no accessibility statement (${unlinked.slice(0, 3).join(', ')})`)
  if (short.length) {
    const reasons = linked.filter(url => !good.includes(url)).map(url => `${pathOf(url)} ${gaps.get(url)?.join(', ')}`)
    failures.push(`${short.length} pages link only a statement that falls short: ${reasons.slice(0, SHOWN).join('; ')}`)
  }
  if (failures.length) return { state: 'fail', evidence: failures.join('; ') }
  return {
    state: 'pass',
    evidence: `${read.length} pages link ${good.slice(0, 2).map(pathOf).join(', ')}, which names the standard, the conformance status, a contact and a date`,
  }
}
