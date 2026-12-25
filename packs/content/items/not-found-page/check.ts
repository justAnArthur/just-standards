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

/** The page without its links: what it says besides where it leads. */
const withoutLinks = (html: string) =>
  new HTMLRewriter()
    .on('a', { element: element => void element.remove() })
    .transform(new Response(html))
    .text()

const words = (text: string) => text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length

/**
 * Whether the page is drawn only by JavaScript: no text in its served body, and scripts to draw it. What a visitor then
 * sees can't be read without a browser, so it is neither met nor not met.
 */
export async function drawnByScript({ type, html }: Answer) {
  return /html/.test(type) && (await visibleText(await shown(html))) === '' && /<script\b/i.test(html)
}

/** What's wrong with the page a 404 answer shows, or undefined for an HTML page that says so and links home. */
export async function pageProblem({ url, status, type, html, final }: Answer, site: string): Promise<string | undefined> {
  if (!/html/.test(type)) return `${url} answers ${status} with ${type || 'no content type'}, not an HTML page`
  const visible = await shown(html)
  const links = await anchorsOf(visible)
  const page = final ?? url
  const home = links.filter(link => URL.canParse(link.href, page) && isHome(new URL(link.href, page).href, site))
  if (home.length === 0) return `${url} answers ${status}, but its HTML has no visible link to the home page (${links.length} links)`
  // a bare link home is a dead end with an exit sign: the page must say what happened, in words outside its links
  const said = words(await visibleText(await withoutLinks(visible)))
  if (said < MIN_WORDS) return `${url} answers ${status} with a link home, but says nothing else (${said} words outside its links)`
}

/**
 * The page a visitor gets for an unknown URL, one to four segments deep, is an HTML page that says the page isn't
 * there and links home. Only answers with a client error are read: the status itself is content/not-found's.
 */
export default async function notFoundPage({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const answers = await askUnknown(asset.url)
  if (!Array.isArray(answers)) return { state: 'error', ...(answers.reason ? { reason: answers.reason } : {}), evidence: answers.error }
  const pages = answers.filter(answer => answer.status >= 400 && answer.status < 500)
  if (pages.length === 0)
    return {
      state: 'na',
      evidence: `no unknown URL answered a client error (${answers.map(answer => answer.status).join(', ')}), so there is no 404 page to read: see content/not-found`,
    }
  const problems: string[] = []
  const unread: string[] = []
  for (const answer of pages) {
    if (await drawnByScript(answer)) {
      unread.push(answer.url)
      continue
    }
    const problem = await pageProblem(answer, asset.url)
    if (problem) problems.push(problem)
  }
  if (problems.length) return { state: 'fail', evidence: problems.join('; ') }
  if (unread.length)
    return {
      state: 'error',
      evidence: `${unread.join(' and ')} answer with an empty body that JavaScript fills in: what a visitor sees there can't be read without a browser`,
    }
  return { state: 'pass', evidence: `${pages.map(answer => answer.url).join(' and ')} answer with an HTML page that says so and links home` }
}
