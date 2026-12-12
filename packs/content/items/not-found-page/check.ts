import type { Context, Outcome } from 'just-standards/sdk'
import { anchorsOf, isHome } from 'just-standards/sdk/site'
import { visibleText } from 'just-standards/sdk/text'
import { type Answer, askUnknown } from '../../unknown.ts'

/** Words a 404 page needs besides its links: a heading and a sentence saying the page isn't there. */
export const MIN_WORDS = 4

/** Elements a visitor doesn't see: a link home inside one doesn't count. */
const HIDDEN =
  '[hidden], [aria-hidden="true" i], [style*="display:none" i], [style*="display: none" i], [style*="visibility:hidden" i], [style*="visibility: hidden" i], template, noscript, script'

/** The page without what a visitor doesn't see. */
const shown = (html: string) =>
  new HTMLRewriter()
    .on(HIDDEN, { element: element => void element.remove() })
    .transform(new Response(html))
    .text()

const words = (text: string) => text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length

/** What's wrong with the page a 404 answer shows, or undefined for an HTML page that says so and links home. */
export async function pageProblem({ url, status, type, html, final }: Answer, site: string): Promise<string | undefined> {
  if (!/html/.test(type)) return `${url} answers ${status} with ${type || 'no content type'}, not an HTML page`
  const visible = await shown(html)
  const text = await visibleText(visible)
  const links = await anchorsOf(visible)
  const page = final ?? url
  const home = links.filter(link => URL.canParse(link.href, page) && isHome(new URL(link.href, page).href, site))
  if (home.length === 0) {
    const empty = text === '' ? ': its body is empty as served, so the page only exists once JavaScript runs' : ''
    return `${url} answers ${status}, but its HTML has no visible link to the home page (${links.length} links)${empty}`
  }
  // a bare link home is a dead end with an exit sign: the page must say what happened
  const linkWords = links.reduce((sum, link) => sum + words(link.text), 0)
  if (words(text) - linkWords < MIN_WORDS) return `${url} answers ${status} with a link home, but says nothing else (${words(text)} words of text)`
}

/**
 * The page a visitor gets for an unknown URL, at the top and deep in a section, is an HTML page that says the page isn't
 * there and links home. Only answers with a client error are read: the status itself is content/not-found's.
 */
export default async function notFoundPage({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const answers = await askUnknown(asset.url)
  if (!Array.isArray(answers)) return { state: 'error', evidence: answers.error }
  const pages = answers.filter(answer => answer.status >= 400 && answer.status < 500)
  if (pages.length === 0)
    return {
      state: 'na',
      evidence: `no unknown URL answered a client error (${answers.map(answer => answer.status).join(', ')}), so there is no 404 page to read: see content/not-found`,
    }
  const problems: string[] = []
  for (const answer of pages) {
    const problem = await pageProblem(answer, asset.url)
    if (problem) problems.push(problem)
  }
  if (problems.length) return { state: 'fail', evidence: problems.join('; ') }
  return { state: 'pass', evidence: `${pages.map(answer => answer.url).join(' and ')} answer with an HTML page that says so and links home` }
}
