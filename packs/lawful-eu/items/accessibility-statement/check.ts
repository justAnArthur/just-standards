import { type Context, type Outcome, pathOf, sameUrl, select } from 'just-standards/sdk'
import { linksOf } from 'just-standards/sdk/links'
import { businessesOnlyManual, sellsToBusinessesOnly } from '../../businesses-only.ts'
import { salesSign } from '../../sells.ts'
import { baselineOf, type LegalPage, type Lexicon, matchIn, readLegalPage, rendersInBrowser } from 'just-standards/sdk/legal'
import { crawledSite } from 'just-standards/sdk/site'

const SHOWN = 4
/** Fewer words than this is a badge or a sentence, not a statement. */
export const MIN_WORDS = 120

/** What the link to the statement says, by text or by its path. */
const LINK =
  /accessib|a11y|prístupnos|pristupnos|přístupnost|barrierefreiheit|aðgengi|tilgængelighed|tilgaengelighed|accessibilit|accesibilidad|accessibilità|dostępnoś|akadálymentes|wcag/i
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

/**
 * What a statement page lacks, in two kinds. `law`: what the EAA's Annex V asks and the check can read, a page of a
 * statement's length that says against which standard or law the service meets the accessibility requirements. `model`:
 * what the W3C model and the public-sector statements add (a conformance status, a way to report a barrier, a date),
 * named in the evidence but never failing on its own.
 */
export async function statementGaps(page: Extract<LegalPage, { text: string }>) {
  const law: string[] = []
  const model: string[] = []
  if (page.words < MIN_WORDS) law.push(`${page.words} words, under ${MIN_WORDS}`)
  if (!STANDARD.test(page.text)) law.push('names no standard (WCAG, EN 301 549, the EAA or its national law)')
  if (!matchIn(STATUS, page.lang, page.text)) model.push('states no conformance status')
  const reach = await select(page.html, 'a[href^="mailto:" i], a[href^="tel:" i], form')
  const contactLink = (await linksOf(page.html, page.final)).some(link => CONTACT_LINK.test(link.text))
  if (reach.length === 0 && !EMAIL.test(page.text) && !contactLink) model.push('gives no way to report a barrier')
  if (!DATE.test(page.text)) model.push('is not dated')
  return { law, model }
}

/**
 * A site that sells (an e-commerce service, which the European Accessibility Act covers) links an accessibility
 * statement from its pages, and it is one: an HTML page that says against which standard or law the service meets the
 * accessibility requirements (Annex V). What the W3C model adds (status, contact, date) and the pages that don't link
 * it are named in the evidence. A site that shows no sign of selling is outside the EAA's services: not applicable. Where the terms say it sells to
 * businesses only, a person looks whether that holds.
 */
export default async function accessibilityStatement({ asset }: Context): Promise<Outcome> {
  const site = await crawledSite({ asset })
  if (!('home' in site)) return site
  const { home, read } = site
  if (await rendersInBrowser(home.html))
    return {
      state: 'error',
      evidence: `${home.url} serves no links and almost no text (an app its scripts render in the browser, or a bot challenge): the checker reads the served HTML, so it couldn't check`,
    }
  const links = await linksOf(home.html, home.final)
  const sells = await salesSign(home.html, links, home.final)
  if (!sells)
    return {
      state: 'na',
      evidence:
        'the home page shows no sign of selling (no price of its own, cart, checkout, booking, price list or priced Product/Offer data): not an e-commerce service the EAA covers',
    }

  const linksFrom = new Map<string, string[]>()
  for (const page of read) {
    const found = (await linksOf(page.html, page.final)).filter(link => LINK.test(link.text) || LINK.test(pathOf(link.href)))
    linksFrom.set(page.url, [...new Set(found.map(link => link.href))].slice(0, 3))
  }
  const linked = [...new Set([...linksFrom.values()].flat())]
  /** Not met, or a person's to judge where the terms say the site sells to businesses only: the EAA covers e-commerce with consumers. */
  const missed = async (evidence: string, otherwise: Outcome = { state: 'fail', evidence }): Promise<Outcome> => {
    const businesses = await sellsToBusinessesOnly(home.html, links, home.final)
    return businesses ? businessesOnlyManual(evidence, businesses) : otherwise
  }
  if (linked.length === 0) return missed(`the site sells (${sells}), and none of ${read.length} pages links an accessibility statement`)
  const baseline = await baselineOf(home.final)
  let unread = false
  const gaps = new Map(
    await Promise.all(
      linked.map(async url => {
        const page = await readLegalPage(url, baseline)
        if ('refused' in page) unread = true
        return [url, 'problem' in page ? { law: [page.problem], model: [] } : await statementGaps(page)] as const
      }),
    ),
  )
  const good = linked.filter(url => gaps.get(url)?.law.length === 0)
  if (good.length === 0) {
    const reasons = linked.map(url => `${pathOf(url)} ${gaps.get(url)?.law.join(', ')}`)
    const evidence = `the site sells (${sells}), and the accessibility statement it links falls short: ${reasons.slice(0, SHOWN).join('; ')}`
    return missed(evidence, unread ? { state: 'error', reason: 'refused', evidence } : undefined)
  }

  // the statement itself needn't link itself
  const unlinked = read
    .filter(page => !(linksFrom.get(page.url) ?? []).length && !linked.some(url => sameUrl(url, page.url) || sameUrl(url, page.final)))
    .map(page => pathOf(page.url))
  const best = good.sort((a, b) => (gaps.get(a)?.model.length ?? 0) - (gaps.get(b)?.model.length ?? 0))[0] as string
  const model = gaps.get(best)?.model ?? []
  const notes = [
    ...(model.length ? [`beyond the law, the W3C model also asks for what it lacks: it ${model.join(', ')}`] : []),
    ...(unlinked.length ? [`${unlinked.length} of ${read.length} pages don't link it (${unlinked.slice(0, 3).join(', ')})`] : []),
  ]
  return {
    state: 'pass',
    evidence: `${pathOf(best)} says against which standard or law the service is accessible${notes.length ? `; ${notes.join('; ')}` : ', with a conformance status, a contact and a date, linked from every page checked'}`,
  }
}
