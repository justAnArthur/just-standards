import { type Context, get, type Outcome } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'

const MAX = 10
/** Lighthouse fails a page reached through two redirects or more: each is a round trip before the first byte. */
const LIMIT = 1

interface Chain {
  from: string
  /** every URL in order, the first asked and the last that answered */
  urls: string[]
  status: number
  /** the host's firewall answered instead of the site */
  challenge?: string
}

/** Follows the redirects from `url` one by one, as a browser would. */
async function chainOf(url: string): Promise<Chain> {
  const urls = [url]
  for (let hop = 0; hop < MAX; hop++) {
    const at = urls.at(-1)!
    const response = await get(at, { redirect: 'manual' })
    await response.body?.cancel()
    const challenge = refusal(response, true)
    if (challenge) return { from: url, urls, status: response.status, challenge }
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || !location) return { from: url, urls, status: response.status }
    urls.push(new URL(location, at).href)
  }
  return { from: url, urls, status: 0 }
}

/** The same address on the other host a visitor may type: `www.` added or taken away. None for an IP or a one-label host. */
export function otherHost(url: string) {
  const at = new URL(url)
  if (!at.hostname.includes('.') || /^[\d.]+$|:/.test(at.hostname)) return undefined
  at.hostname = at.hostname.startsWith('www.') ? at.hostname.slice(4) : `www.${at.hostname}`
  return at.href
}

const shown = (chain: Chain) => chain.urls.join(' → ')

/**
 * The home page, from its address and from the same address with `www.` added or taken away, answers after at most one
 * redirect. A host that doesn't answer at all is left to `seo/canonical-host`.
 */
export default async function redirects({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  let main: Chain
  try {
    main = await chainOf(asset.url)
  } catch (error) {
    return { state: 'error', evidence: `${asset.url} did not respond: ${(error as Error).message}` }
  }
  const chains = [main]
  const other = otherHost(asset.url)
  if (other) {
    try {
      chains.push(await chainOf(other))
    } catch {
      // no such host, or it doesn't answer: not a redirect chain
    }
  }
  const turnedAway = chains.find(chain => chain.challenge)
  if (turnedAway) return { state: 'error', reason: 'refused', evidence: `${turnedAway.urls.at(-1)}: ${turnedAway.challenge}` }
  if (main.status >= 500) return { state: 'error', reason: 'unavailable', evidence: `${main.urls.at(-1)} answered ${main.status}` }
  const problems: string[] = []
  for (const chain of chains) {
    const hops = chain.urls.length - 1
    if (chain.status === 0) problems.push(`${chain.from} redirects more than ${MAX} times: ${shown(chain)}`)
    else if (hops > LIMIT) problems.push(`${hops} redirects, ${shown(chain)}`)
  }
  if (problems.length) return { state: 'fail', evidence: `each redirect is a round trip before the page starts: ${problems.join('; ')}` }
  const said = chains.map(chain => (chain.urls.length > 1 ? shown(chain) : `${chain.from} answers ${chain.status} itself`))
  return { state: 'pass', evidence: `at most one redirect: ${said.join('; ')}` }
}
