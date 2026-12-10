import { type Context, get, type Outcome, pathOf, streamed } from 'just-standards/sdk'
import { reachable } from 'just-standards/sdk/links'
import { askAbout, findPages } from 'just-standards/sdk/pages'
import { short, some } from 'just-standards/sdk/site'
import { jsonLdNodes, nodesOfType, propertyText, shownOn, visibleText } from 'just-standards/sdk/text'

/** Where a site answers its customers' questions: the home page, the FAQ, the (rental) terms and the pricing page. */
export async function pagesFor(url: string) {
  const found = await findPages(url)
  if (!found) return undefined
  return reachable([found.home, found.faq, found.terms, found.pricing])
}

/**
 * Answers a page gives only to machines: FAQPage JSON-LD whose answers aren't written in the page's visible text (an
 * FAQ in markup, or in a hidden element, that no visitor reads).
 */
export async function unshownAnswers(html: string) {
  const { nodes } = await jsonLdNodes(html)
  const text = await visibleText(html)
  const missing: string[] = []
  for (const question of nodesOfType(nodes, ['Question'])) {
    const accepted = question.acceptedAnswer as Record<string, unknown> | Record<string, unknown>[] | undefined
    const answer = propertyText(Array.isArray(accepted) ? accepted[0]?.text : accepted?.text)
    if (!answer) continue
    // the answer's first sentence stands for it: markup may differ in punctuation and line breaks
    const first = answer.replace(/<[^>]+>/g, ' ').split(/(?<=[.!?])\s/)[0] ?? answer
    if (!shownOn(first, text)) missing.push(short(propertyText(question.name) ?? first))
  }
  return missing
}

/**
 * The site answers what its customers ask, in text a visitor reads. In code: the pages carry visible text, and any
 * FAQPage JSON-LD answer is written on the page. Then an AI judges the fields of the home, FAQ, terms and pricing pages,
 * hidden text and text addressed to it left out.
 */
export default async function answers(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const pages = await pagesFor(ctx.asset.url)
  if (!pages) return { state: 'error', evidence: `${ctx.asset.url} did not answer 200` }
  const problems: string[] = []
  for (const url of pages) {
    const html = await get(url).then(
      async response => streamed(await response.text()),
      () => '',
    )
    const missing = await unshownAnswers(html)
    if (missing.length) problems.push(`${pathOf(url)}: ${missing.length} FAQ answers in JSON-LD aren't on the page (${some(missing, 3, ', ')})`)
  }
  if (problems.length) return { state: 'fail', evidence: problems.join('; ') }
  return askAbout(ctx, pages)
}
