import { ai, type Context, type Outcome } from 'just-standards/sdk'
import { answering, htmlOf, legalPages, pathOf } from 'just-standards/sdk/links'
import { visibleText } from 'just-standards/sdk/text'

/** A link to the EU ODR platform, which closed on 20 July 2025 (Regulation (EU) 2024/3228 repealed Regulation 524/2013). */
export const ODR = /(?:webgate\.)?ec\.europa\.eu\/(?:consumers\/)?odr\b/i

/** What a sentence about out-of-court dispute resolution says, in the languages the packs read; an arbitration clause alone isn't it. */
const ADR =
  /alternatívn\S* riešen\S* spor|391\/2015|obchodn\S* inšpekci|\bSOI\b|alternative dispute|dispute resolution|out-of-court|schlichtungsstelle|streitbeilegung|nævnenes hus|forbrugerklagenævn|mimosoudní řešení|obchodní inspekc|\bČOI\b|kærunevnd|pozasądow|békéltető|médiateur|mediación de consumo|risoluzione alternativa|\bADR\b/i
const MAX_SENTENCES = 12
const MAX_CHARS = 400

/** Where ADR information lives: the terms, the complaints procedure and the home page's footer. */
export async function pagesFor(url: string) {
  const found = await legalPages(url)
  return found && answering(found, ['terms', 'complaints'])
}

/** The pages that still link the closed ODR platform. */
export async function odrLinks(pages: string[]) {
  const html = await Promise.all(pages.map(htmlOf))
  return pages.filter((_, i) => ODR.test(html[i]?.html ?? ''))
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

export default async function adrInfo(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const urls = await pagesFor(ctx.asset.url)
  if (!urls) return { state: 'error', evidence: `${ctx.asset.url} did not answer 200` }
  const read = `(read ${urls.map(pathOf).join(', ')})`
  const stale = await odrLinks(urls)
  if (stale.length) return { state: 'fail', evidence: `${stale.map(pathOf).join(', ')} still link the EU ODR platform, closed since 20 July 2025 ${read}` }

  const pages = (await Promise.all(urls.map(async url => ({ url, html: (await htmlOf(url))?.html ?? '' })))).filter(page => page.html)
  const sentences = await adrSentences(pages)
  if (sentences.length === 0) return { state: 'fail', evidence: `no page says anything about out-of-court dispute resolution ${read}` }

  // the judge reads the extracted sentences only, never a whole page that could address it
  const prompt = (await Bun.file(`${ctx.item.dir}/prompt.md`).text()).trim()
  const block = `\`\`\`json\n${JSON.stringify(sentences, null, 1).replaceAll('```', "'''")}\n\`\`\``
  const outcome = await ai({ kind: 'ai', model: 'haiku', prompt: `${prompt}\n\n${block}`, pages: [] }, ctx)
  return { ...outcome, evidence: `${outcome.evidence} ${read}` }
}
