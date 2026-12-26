import { type Context, type Outcome, resolve } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'
import { pagesFound } from 'just-standards/sdk/links'
import { homePage } from 'just-standards/sdk/site'
import { answered, read } from '../../read.ts'

const ACCEPT = { headers: { accept: 'text/markdown' } }
/** Words the answer needs outside its links: "the page isn't here", in any language. */
const MIN_WORDS = 3

const isMarkdown = (type: string) => /text\/markdown/.test(type)

/** What a Markdown 404 lacks: words that say what happened, and a link that leads on. */
export function bodyProblem(markdown: string) {
  const links = [...markdown.matchAll(/\[[^\][]{0,200}\]\([^()\s]{1,500}[^()]{0,200}\)|https?:\/\/[^\s<>()]{1,500}/g)]
  const words = links.reduce((text, [link]) => text.replace(link, ' '), markdown).match(/[\p{L}\p{N}]+/gu) ?? []
  // a language written without spaces says it in one run
  if (words.length < MIN_WORDS && words.join('').length < 8) return 'says nothing of what happened'
  if (links.length === 0) return 'links nowhere an agent could go on to (the home page, /llms.txt, the sitemap)'
}

/**
 * On a site that answers Markdown to an agent, an address that isn't there answers the agent 404 in Markdown too, with
 * where to go on. A site that serves no Markdown by Accept is not held to it.
 */
export default async function notFoundMarkdown(ctx: Context): Promise<Outcome> {
  const home = await homePage(ctx, ACCEPT)
  if (!(home instanceof Response)) return home
  await home.body?.cancel()
  if (!isMarkdown(home.headers.get('content-type')?.toLowerCase() ?? ''))
    return {
      state: 'na',
      evidence: 'the site gives AI tools no text version of its pages (Markdown), so it needs none for a missing page',
    }
  const url = resolve(`/standards-404-check-${crypto.randomUUID().slice(0, 8)}`, ctx.asset.url as string)
  const answer = await read(url, ACCEPT)
  if (!answered(answer)) return { state: 'error', ...(answer.reason ? { reason: answer.reason } : {}), evidence: `${url} ${answer.problem}` }
  const shut = refusal(answer)
  if (shut) return { state: 'error', reason: 'refused', evidence: `${url}: ${shut}` }
  if (answer.status >= 500)
    return {
      state: 'fail',
      evidence: `${url} doesn't exist, and an AI tool that asks for it gets a server error (${answer.status}) instead of "not found" (404)`,
      ...pagesFound([{ page: { url } }]),
    }
  if (answer.status < 400)
    return {
      state: 'fail',
      evidence: `${url} doesn't exist, and an AI tool that asks for it is told that it does (${answer.status} instead of 404)`,
      ...pagesFound([{ page: { url } }]),
    }
  if (!isMarkdown(answer.type))
    return {
      state: 'fail',
      evidence: `${url} doesn't exist, and an AI tool that asks for its text version gets ${answer.type || 'an unnamed format'} instead, though the home page has one`,
      ...pagesFound([{ page: { url } }]),
    }
  const problem = bodyProblem(answer.body)
  if (problem) return { state: 'fail', evidence: `${url} doesn't exist, and what an AI tool gets instead ${problem}`, ...pagesFound([{ page: { url } }]) }
  return { state: 'pass', evidence: `${url} doesn't exist, and an AI tool is told so in text, with links to go on` }
}
