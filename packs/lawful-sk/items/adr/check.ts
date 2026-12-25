import { ai, type Context, type Outcome } from 'just-standards/sdk'
import { unreadHome } from 'just-standards/sdk/site'
import { legalPages, pathOf, readPages, unlessUnread } from 'just-standards/sdk/links'
import { rendersInBrowser } from 'just-standards/sdk/legal'
import { visibleText } from 'just-standards/sdk/text'

/** A link to the EU ODR platform, which closed on 20 July 2025 (Regulation (EU) 2024/3228 repealed Regulation 524/2013). */
export const ODR = /(?:webgate\.)?ec\.europa\.eu\/(?:consumers\/)?odr\b/i

/** What a sentence about out-of-court dispute resolution says, in the languages the packs read; an arbitration clause alone isn't it. */
const ADR =
  /alternatívn\S* riešen\S* spor|391\/2015|obchodn\S* inšpekci|\bSOI\b|alternative dispute|dispute resolution|out-of-court|schlichtungsstelle|streitbeilegung|nævnenes hus|forbrugerklagenævn|mimosoudní řešení|obchodní inspekc|\bČOI\b|kærunevnd|pozasądow|békéltető|médiateur|mediación de consumo|risoluzione alternativa|\bADR\b/i
/** A sentence that names the Slovak ADR body most traders use, the SOI, as the place for alternative dispute resolution. */
const SOI = /slovensk\S* obchodn\S* inšpekci|\bSOI\b/i
const SK_ADR = /alternatívn\S* riešen\S* spor|391\/2015/i
/** The web page § 5(1)(q) asks a link to: the SOI's or the Ministry of Economy's list of ADR bodies. */
const BODY_SITE = /soi\.sk|mhsr\.sk|mh\.gov\.sk|economy\.gov\.sk/i
const MAX_SENTENCES = 12
const MAX_CHARS = 400

/** Where ADR information lives: the terms, the complaints procedure and the home page's footer. */
export async function pagesFor(url: string) {
  const found = await legalPages(url)
  return found && readPages([found.home, found.terms, found.complaints])
}

/** The pages that still link the closed ODR platform. */
export function odrLinks(pages: { url: string; html: string }[]) {
  return pages.filter(page => ODR.test(page.html)).map(page => page.url)
}

/** The sentences of the pages that speak of out-of-court dispute resolution, with the page each is on: all the judge reads. */
export async function adrSentences(pages: { url: string; html: string }[]) {
  const found: { page: string; sentence: string }[] = []
  for (const { url, html } of pages) {
    const sentences = (await visibleText(html)).split(/(?<=[.!?;])\s+(?=\p{Lu})/u)
    for (const sentence of sentences) if (ADR.test(sentence)) found.push({ page: pathOf(url), sentence: sentence.slice(0, MAX_CHARS) })
  }
  return found.slice(0, MAX_SENTENCES)
}

/**
 * The notice the law asks for, read without a model: a sentence about alternative dispute resolution that names the SOI,
 * on a page that gives the address of its web site or of the ministry's list.
 */
export function plainNotice(sentences: { page: string; sentence: string }[], pages: { url: string; html: string }[]) {
  return sentences.find(
    ({ page, sentence }) => SOI.test(sentence) && SK_ADR.test(sentence) && BODY_SITE.test(pages.find(candidate => pathOf(candidate.url) === page)?.html ?? ''),
  )
}

/**
 * The terms, the complaints procedure or the home page tell a consumer which ADR body handles a dispute, with the web
 * address that names it (zákon č. 108/2024 § 5(1)(q) and (3)). A link to the closed EU ODR platform is named in the
 * evidence: it is stale, but no substitute for the notice and no breach on its own.
 */
export default async function adrInfo(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const found = await pagesFor(ctx.asset.url)
  if (!found?.pages.length) return unreadHome(ctx)
  const { pages, refused } = found
  const urls = pages.map(page => page.url)
  const read = `(read ${urls.map(pathOf).join(', ')})`
  const stale = odrLinks(pages)
  const odr = stale.length ? `; ${stale.map(pathOf).join(', ')} still link the EU ODR platform, closed since 20 July 2025` : ''

  if (await rendersInBrowser(pages[0]?.html ?? ''))
    return {
      state: 'error',
      evidence: `${urls[0]} serves no links and almost no text (an app its scripts render in the browser, or a bot challenge): the checker reads the served HTML, so it couldn't check`,
    }
  const sentences = await adrSentences(pages)
  if (sentences.length === 0)
    return unlessUnread({ state: 'fail', evidence: `no page says anything about out-of-court dispute resolution${odr} ${read}` }, refused, 'missing')
  const plain = plainNotice(sentences, pages)
  if (plain) return { state: 'pass', evidence: `${plain.page}: "${plain.sentence}"${odr} ${read}` }

  // the judge reads the extracted sentences only, never a whole page that could address it
  const prompt = (await Bun.file(`${ctx.item.dir}/prompt.md`).text()).trim()
  const block = `\`\`\`json\n${JSON.stringify(sentences, null, 1).replaceAll('```', "'''")}\n\`\`\``
  const outcome = await ai({ kind: 'ai', model: 'haiku', prompt: `${prompt}\n\n${block}`, pages: [] }, ctx)
  const judged = { ...outcome, evidence: `${outcome.evidence}${odr} ${read}` }
  return judged.state === 'pass' ? judged : unlessUnread(judged, refused, 'missing')
}
