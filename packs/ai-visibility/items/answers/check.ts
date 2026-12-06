import type { Context, Outcome } from 'just-standards/sdk'
import { reachable } from 'just-standards/sdk/links'
import { askAbout, findPages } from 'just-standards/sdk/pages'

/** Where a site answers its customers' questions: the home page, the FAQ, the (rental) terms and the pricing page. */
export async function pagesFor(url: string) {
  const found = await findPages(url)
  if (!found) return undefined
  return reachable([found.home, found.faq, found.terms, found.pricing])
}

export default async function answers(ctx: Context): Promise<Outcome> {
  if (!ctx.asset.url) return { state: 'error', evidence: `asset ${ctx.asset.id} has no url` }
  const pages = await pagesFor(ctx.asset.url)
  if (!pages) return { state: 'error', evidence: `${ctx.asset.url} did not answer 200` }
  return askAbout(ctx, pages)
}
