import { type Context, get, type Outcome, pathOf, type Visit } from 'just-standards/sdk'
import { refused } from 'just-standards/sdk/firewall'

/** What the home page gave one reader: the page, a refusal (401, 403, 429 or a firewall's challenge), or nothing to judge. */
export interface Answer {
  kind: 'loaded' | 'refused' | 'broken'
  /** what it answered, for the evidence: `403 with a challenge`, `200`, `no answer (timeout)` */
  said: string
  /** the bot protection that answered, when it names itself */
  firewall?: string
}

/** The bot protection a response names: its challenge header first, then the server header of a CDN that runs one. */
export function firewallOf(headers: Pick<Headers, 'get'>) {
  if (headers.get('cf-mitigated')) return 'Cloudflare'
  if (headers.get('x-vercel-mitigated')) return "Vercel's firewall"
  if (headers.get('x-sucuri-id')) return 'Sucuri'
  if (headers.get('x-iinfo')) return 'Imperva'
  if (headers.get('x-datadome-cid') ?? headers.get('x-datadome')) return 'DataDome'
  const server = headers.get('server') ?? ''
  if (/cloudflare/i.test(server)) return 'Cloudflare'
  if (/akamai/i.test(server)) return 'Akamai'
  if (/^vercel$/i.test(server)) return "Vercel's firewall"
}

/** The checker's browser on the home page, as the scan's visit recorded it. */
export function browserAnswer(visit: Visit): Answer {
  if (visit.challenged) return { kind: 'refused', said: `${visit.status} with a challenge`, firewall: visit.challenged }
  if (visit.error || visit.status === 0) return { kind: 'broken', said: `no page (${visit.error ?? 'no answer'})` }
  if (refused(visit.status)) return { kind: 'refused', said: `${visit.status}` }
  if (visit.status >= 200 && visit.status < 400) return { kind: 'loaded', said: `${visit.status}` }
  return { kind: 'broken', said: `${visit.status}` }
}

/** A plain request for the home page, as an agent's or a crawler's fetch sends it (redirects followed). */
export function plainAnswer(response: Pick<Response, 'status' | 'headers'>): Answer {
  const firewall = firewallOf(response.headers)
  // a challenge is the firewall's page, whatever status it carries
  const marked = [response.headers.get('cf-mitigated'), response.headers.get('x-vercel-mitigated')].includes('challenge')
  if (marked || refused(response.status, response.headers))
    return { kind: 'refused', said: `${response.status}${marked ? ' with a challenge' : ''}`, ...(firewall ? { firewall } : {}) }
  if (response.status >= 200 && response.status < 400) return { kind: 'loaded', said: `${response.status}` }
  return { kind: 'broken', said: `${response.status}` }
}

/**
 * Whether automated readers get the home page. Both readers refused is not met: the firewall turns away a real browser
 * and a plain fetch alike, as it does an agent or a crawler it doesn't recognise. One refused and the other let in is a
 * person's to look at: a rule on the checker's user agent, or a challenge a browser solves and a fetch can't, isn't
 * every agent shut out. An outage or a timeout says nothing about bots: couldn't measure, never met, never not met.
 */
export function judge(path: string, browser: Answer, plain: Answer): Outcome {
  const both = `a browser got ${browser.said}, a plain request ${plain.said}`
  if (browser.kind === 'loaded' && plain.kind === 'loaded') return { state: 'pass', evidence: `${path} loads for the checker: ${both}` }
  if (browser.kind === 'refused' && plain.kind === 'refused') {
    const who = browser.firewall ?? plain.firewall ?? 'the host'
    return {
      state: 'fail',
      evidence: `${who} turned the checker away from ${path} (${both}), as it does AI agents and crawlers it doesn't recognise: they can't read the site; visitors' browsers at home may still get through`,
    }
  }
  if (browser.kind === 'broken' || plain.kind === 'broken')
    return { state: 'error', evidence: `${path} couldn't be read (${both}): that is the site or the network, not its bot protection` }
  const [shut, open] = browser.kind === 'refused' ? ['a browser', 'a plain request'] : ['a plain request', 'a browser']
  const who = browser.firewall ?? plain.firewall ?? 'the host'
  return {
    state: 'manual',
    evidence: `${who} turned ${shut} away from ${path} but let ${open} in (${both}): check that the bot protection lets verified bots and agents in`,
  }
}

/**
 * The home page reaches the checker's browser and a plain request: a firewall that refuses or challenges both turns
 * AI agents and crawlers away too, and every other check of the site reads nothing.
 */
export default async function reachable(visits: Visit[], { asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  // the checker goes through this site's firewall with its own secret: what an agent without it gets isn't measured
  if (asset.check_bypass)
    return {
      state: 'error',
      evidence: `the checker passes this site's firewall with its bypass secret (${asset.check_bypass}), so what agents get isn't measured`,
    }
  const home = visits[0]
  if (!home) return { state: 'error', evidence: `${asset.url} wasn't visited` }
  let plain: Answer
  try {
    const response = await get(asset.url)
    await response.body?.cancel()
    plain = plainAnswer(response)
  } catch (error) {
    plain = { kind: 'broken', said: `no answer (${(error as Error).message})` }
  }
  return judge(pathOf(home.url), browserAnswer(home), plain)
}
