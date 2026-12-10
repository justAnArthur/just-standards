import { type Context, get, type Outcome, resolve, streamed } from 'just-standards/sdk'
import { anchorsOf, isHome } from 'just-standards/sdk/site'
import { visibleText } from 'just-standards/sdk/text'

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

/** What's wrong with the answer to one unknown URL, or undefined for a 404 page that says so and links home. */
async function problemOf(url: string, site: string): Promise<string | { error: string } | undefined> {
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return { error: `${url} did not answer (${(error as Error).message})` }
  }
  const html = streamed(await response.text())
  const where = response.url && response.url !== url ? ` (redirected to ${response.url})` : ''
  if (response.status === 200) return `${url} answered 200${where}: a soft 404, so crawlers index a page that isn't there`
  if (response.status !== 404 && response.status !== 410) return `${url} answered ${response.status}${where}, expected 404`
  if (!/html/.test(response.headers.get('content-type') ?? '')) {
    return `${url} answered 404 with ${response.headers.get('content-type') || 'no content type'}, not an HTML page`
  }
  const visible = await shown(html)
  const text = await visibleText(visible)
  const links = await anchorsOf(visible)
  const page = response.url || url
  const home = links.filter(link => URL.canParse(link.href, page) && isHome(new URL(link.href, page).href, site))
  if (home.length === 0) {
    const empty = text === '' ? ': its body is empty as served, so the page only exists once JavaScript runs' : ''
    return `${url} answers 404, but its HTML has no visible link to the home page (${links.length} links)${empty}`
  }
  // a bare link home is a dead end with an exit sign: the page must say what happened
  const linkWords = links.reduce((sum, link) => sum + words(link.text), 0)
  if (words(text) - linkWords < MIN_WORDS) return `${url} answers 404 with a link home, but says nothing else (${words(text)} words of text)`
}

/**
 * Unknown URLs, at the top and deep in a section, answer 404 with an HTML page a visitor sees: it says the page isn't
 * there and links home.
 */
export default async function notFound({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const token = crypto.randomUUID().slice(0, 8)
  const urls = [resolve(`/__standards-404-check-${token}`, asset.url), resolve(`/__standards/404-check/${token}/missing`, asset.url)]
  const problems: string[] = []
  for (const url of urls) {
    const problem = await problemOf(url, asset.url)
    if (typeof problem === 'object') return { state: 'error', evidence: problem.error }
    if (problem) problems.push(problem)
  }
  if (problems.length) return { state: 'fail', evidence: problems.join('; ') }
  return { state: 'pass', evidence: `${urls.join(' and ')} answer 404 with an HTML page that says so and links home` }
}
