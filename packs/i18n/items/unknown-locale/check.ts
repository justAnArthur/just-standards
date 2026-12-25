import { type Context, get, type Outcome, resolve } from 'just-standards/sdk'
import { refusal, challenged } from 'just-standards/sdk/firewall'
import { isOutcome, notMultilingual, siteOf } from '../../locales.ts'

/** Locale prefixes no site has: `xx` is no language, `ZZ` no region; and a page under one, not only its root. */
export const MADE_UP = ['/xx/', '/zz-ZZ/', '/xx/kontakt']
/** Real languages, one of which the site doesn't offer: a route that takes any real code renders it too. */
const REAL = ['fi', 'pt', 'nl', 'it', 'hu', 'sv']

/** A made-up locale prefix answers 404: a route that renders any `[locale]` makes endless duplicate pages, or crashes. */
export default async function unknownLocale(ctx: Context): Promise<Outcome> {
  const site = await siteOf(ctx)
  if (isOutcome(site)) return site
  const single = notMultilingual(site)
  if (single) return single
  const problems: string[] = []
  const answers: string[] = []
  const offered = new Set(site.locales.map(locale => locale.language))
  const unoffered = REAL.find(code => !offered.has(code))
  for (const path of [...MADE_UP, ...(unoffered ? [`/${unoffered}/`] : [])]) {
    const url = resolve(path, ctx.asset.url as string)
    let response: Response
    try {
      response = await get(url)
    } catch (error) {
      return { state: 'error', evidence: `${url} did not respond (${(error as Error).message})` }
    }
    await response.body?.cancel()
    const blocked = refusal(response)
    if (blocked) {
      const plain = (response.status === 401 || response.status === 403) && !challenged(response)
      const said = plain ? `${path} answers ${response.status} to an address that doesn't exist; 404 would be right` : `${path}: ${blocked}`
      return { state: 'error', reason: 'refused', evidence: said }
    }
    const where = response.url && response.url !== url ? ` (redirected to ${new URL(response.url).pathname})` : ''
    answers.push(`${path} ${response.status}`)
    if (response.status === 404 || response.status === 410) continue
    if (response.status === 200) problems.push(`${path} answered 200${where}: a page in a language the site doesn't have, not a 404`)
    else problems.push(`${path} answered ${response.status}${where}, expected 404`)
  }
  if (problems.length > 0) return { state: 'fail', evidence: problems.join('; ') }
  return { state: 'pass', evidence: `${answers.join(', ')}: an unknown locale is a 404` }
}
