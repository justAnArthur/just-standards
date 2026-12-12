import type { Context, Outcome } from 'just-standards/sdk'
import { answering, htmlOf, legalPages, pathOf } from 'just-standards/sdk/links'
import { visibleText } from 'just-standards/sdk/text'

/** What a sentence about consumer dispute resolution names: the proceedings or the conciliation body. */
const TOPIC =
  /verbraucherstreitbeilegung|verbraucherschlichtung|streitbeilegungsverfahren|schlichtungsstelle|streitschlichtung|alternative streitbeilegung|dispute resolution proceedings|consumer arbitration board|consumer conciliation/i
/**
 * The operator's stance, said by the operator: "wir sind (nicht) bereit / verpflichtet", "teilzunehmen", "wir nehmen …
 * teil", "we are (not) willing / obliged to participate". A bare "bereit" is not one: the usual sentence on the ODR
 * platform says the Commission "stellt eine Plattform … bereit".
 */
const STANCE =
  /(?<!\p{L})(?:wir|ich|uns)(?!\p{L}).{0,120}?(?<!\p{L})(?:bereit|verpflichtet)(?!\p{L})|teilzunehmen|(?<!\p{L})nehmen(?!\p{L}).{0,160}?(?<!\p{L})teil(?!\p{L})|(?<!\p{L})(?:we|the company)(?!\p{L}).{0,120}?(?:willing|obliged|participate|take part)/isu
/** The closed EU ODR platform: named in the evidence, never the statement itself. */
const ODR = /(?:webgate\.)?ec\.europa\.eu\/(?:consumers\/)?odr\b/i

/** Where the statement lives: the home page's footer, the imprint and the general terms (AGB). */
export async function pagesFor(url: string) {
  const found = await legalPages(url)
  return found && answering(found, ['imprint', 'terms'])
}

/** The sentences that state the operator's stance on consumer dispute resolution, with the page each is on. */
export async function statements(pages: { url: string; html: string }[]) {
  const found: { page: string; sentence: string }[] = []
  for (const { url, html } of pages) {
    for (const sentence of (await visibleText(html)).split(/(?<=[.!?])\s+(?=\p{Lu})/u))
      if (TOPIC.test(sentence) && STANCE.test(sentence)) found.push({ page: pathOf(url), sentence: sentence.trim().slice(0, 300) })
  }
  return found
}

/**
 * The home page, the imprint or the terms say whether the operator is willing or obliged to take part in consumer
 * dispute resolution (VSBG § 36): a sentence that names the proceedings or the body and the operator's stance.
 */
export default async function disputeResolution({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const urls = await pagesFor(asset.url)
  if (!urls) return { state: 'error', evidence: `${asset.url} did not answer 200` }
  const pages = (await Promise.all(urls.map(async url => ({ url, html: (await htmlOf(url))?.html ?? '' })))).filter(page => page.html)
  const read = `(read ${urls.map(pathOf).join(', ')})`
  const odr = pages.filter(page => ODR.test(page.html)).map(page => pathOf(page.url))
  const stale = odr.length ? `; ${odr.join(', ')} still link the EU ODR platform, closed since 20 July 2025` : ''
  const found = await statements(pages)
  const first = found[0]
  if (!first)
    return {
      state: 'fail',
      evidence: `no page says whether the operator takes part in consumer dispute resolution (Verbraucherstreitbeilegung)${stale} ${read}`,
    }
  return { state: 'pass', evidence: `${first.page}: "${first.sentence}"${stale} ${read}` }
}
