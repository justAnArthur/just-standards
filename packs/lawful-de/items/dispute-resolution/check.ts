import type { Context, Outcome } from 'just-standards/sdk'
import { unreadHome } from 'just-standards/sdk/site'
import { legalPages, pathOf, readPages, unlessUnread } from 'just-standards/sdk/links'
import { rendersInBrowser } from 'just-standards/sdk/legal'
import { visibleText } from 'just-standards/sdk/text'

/** What a sentence about consumer dispute resolution names: the proceedings or the conciliation body. */
const TOPIC =
  /verbraucherstreit-?beilegung|verbraucherschlichtung|streitbeilegungsverfahren|schlichtungsverfahren|schlichtungsstelle|streitschlichtung|alternative streitbeilegung|dispute resolution proceedings|consumer arbitration board|consumer conciliation/i
/**
 * The operator's stance, said by the operator: "wir sind (nicht) bereit / verpflichtet", "die Acme GmbH … ist nicht
 * verpflichtet", "teilzunehmen", "teilnimmt", "wir nehmen … teil", "we are (not) willing / obliged to participate". A bare "bereit" is not one: the usual sentence on the ODR
 * platform says the Commission "stellt eine Plattform … bereit".
 */
const STANCE =
  /(?<!\p{L})(?:wir|ich|uns|ist|sind)(?!\p{L}).{0,120}?(?<!\p{L})(?:bereit|verpflichtet|gewillt)(?!\p{L})|teilzunehmen|teilnimmt|(?<!\p{L})nehmen(?!\p{L}).{0,160}?(?<!\p{L})teil(?!\p{L})|(?<!\p{L})(?:we|the company)(?!\p{L}).{0,120}?(?:willing|obliged|participate|take part)/isu
/** The closed EU ODR platform: named in the evidence, never the statement itself. */
const ODR = /(?:webgate\.)?ec\.europa\.eu\/(?:consumers\/)?odr\b/i

/** Where the statement lives: the home page's footer, the imprint and the general terms (AGB). */
export async function pagesFor(url: string) {
  const found = await legalPages(url)
  return found && readPages([found.home, found.imprint, found.terms])
}

/** The sentences that state the operator's stance on consumer dispute resolution, with the page each is on. */
export async function statements(pages: { url: string; html: string }[]) {
  const found: { page: string; sentence: string }[] = []
  for (const { url, html } of pages) {
    for (const sentence of (await visibleText(html)).split(/(?<=[.!?])\s+(?=\p{Lu})/u)) {
      if (!(TOPIC.test(sentence) && STANCE.test(sentence))) continue
      // a sentence the split couldn't cut (a page of menus without full stops) is quoted around the statement only
      const at = sentence.search(TOPIC)
      const quote = sentence.length <= 300 ? sentence : `…${sentence.slice(Math.max(0, at - 140), at + 160)}…`
      found.push({ page: pathOf(url), sentence: quote.trim() })
    }
  }
  return found
}

/**
 * The home page, the imprint or the terms say whether the operator is willing or obliged to take part in consumer
 * dispute resolution (VSBG § 36): a sentence that names the proceedings or the body and the operator's stance.
 */
export default async function disputeResolution({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const site = await pagesFor(asset.url)
  if (!site?.pages.length) return unreadHome({ asset })
  const { pages, refused } = site
  const urls = pages.map(page => page.url)
  if (await rendersInBrowser(pages[0]?.html ?? ''))
    return {
      state: 'error',
      evidence: `${urls[0]} serves no links and almost no text (an app its scripts render in the browser, or a bot challenge): the checker reads the served HTML, so it couldn't check`,
    }
  const read = `(read ${urls.map(pathOf).join(', ')})`
  const odr = pages.filter(page => ODR.test(page.html)).map(page => pathOf(page.url))
  const stale = odr.length ? `; ${odr.join(', ')} still link the EU ODR platform, closed since 20 July 2025` : ''
  const found = await statements(pages)
  const first = found[0]
  if (!first)
    return unlessUnread(
      { state: 'fail', evidence: `no page says whether the operator takes part in consumer dispute resolution (Verbraucherstreitbeilegung)${stale} ${read}` },
      refused,
      'missing',
    )
  return { state: 'pass', evidence: `${first.page}: "${first.sentence}"${stale} ${read}` }
}
