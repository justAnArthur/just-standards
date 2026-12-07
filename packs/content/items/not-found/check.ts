import { type Context, get, type Outcome, resolve } from 'just-standards/sdk'
import { anchorsOf, isHome } from 'just-standards/sdk/site'

export default async function notFound({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const url = resolve(`/__standards-404-check-${crypto.randomUUID().slice(0, 8)}`, asset.url)
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return { state: 'error', evidence: `${url} did not answer (${(error as Error).message})` }
  }
  const html = await response.text()
  const where = response.url && response.url !== url ? ` (redirected to ${response.url})` : ''

  if (response.status === 200) return { state: 'fail', evidence: `${url} answered 200${where}: a soft 404, so crawlers index a page that isn't there` }
  if (response.status !== 404 && response.status !== 410) return { state: 'fail', evidence: `${url} answered ${response.status}${where}, expected 404` }
  if (!/html/.test(response.headers.get('content-type') ?? '')) {
    return { state: 'fail', evidence: `${url} answered 404 with ${response.headers.get('content-type') || 'no content type'}, not an HTML page` }
  }
  const links = await anchorsOf(html)
  const page = response.url || url
  if (!links.some(link => URL.canParse(link.href, page) && isHome(new URL(link.href, page).href, asset.url as string))) {
    const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? '').replace(/<(script|style|template)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, '')
    const empty = body.trim() === '' ? ': its body is empty as served, so the page only exists once JavaScript runs' : ''
    return { state: 'fail', evidence: `${url} answers 404, but its HTML has no link to the home page (${links.length} links)${empty}` }
  }
  return { state: 'pass', evidence: `${url} answers 404 with an HTML page that links home` }
}
