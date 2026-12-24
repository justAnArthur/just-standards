import { type Context, get, type Outcome, pathOf, type Visit, whyUnanswered } from 'just-standards/sdk'
import { bypassed, challengeMarked, firewallOf, refused } from 'just-standards/sdk/firewall'

/**
 * What the home page gave one reader: the page, a refusal (401, 403, or a firewall's challenge), a rate limit (a 429
 * without a challenge: a busy moment, not a wall), or nothing to judge.
 */
export interface Answer {
  kind: 'loaded' | 'refused' | 'limited' | 'broken'
  /** what it answered, for the evidence: `403 with a challenge`, `200`, `no answer (timeout)` */
  said: string
  /** the bot protection that said, in a header of its own, that it answered instead of the site */
  firewall?: string
  /** the CDN the answer was served through, by its server header: it may be the site's own answer */
  via?: string
  /** for `broken`: no page, for a cause that may be the site, the network or the checker; an error status is the site's */
  unexplained?: true
}

/** The CDN an answer was served through, by its server header. It says nothing about who refused. */
export function servedThrough(headers: Pick<Headers, 'get'>) {
  const server = headers.get('server') ?? ''
  if (/cloudflare/i.test(server)) return 'Cloudflare'
  if (/akamai/i.test(server)) return 'Akamai'
  if (/^vercel$/i.test(server)) return 'Vercel'
  if (headers.get('x-iinfo')) return 'Imperva'
  if (headers.get('x-sucuri-id')) return 'Sucuri'
}

/** The checker's browser on the home page, as the scan's visit recorded it. */
export function browserAnswer(visit: Visit): Answer {
  if (visit.challenged) return { kind: 'refused', said: `${visit.status} with a challenge`, firewall: visit.challenged }
  if (visit.error || visit.status === 0) return { kind: 'broken', said: `no page (${visit.error ?? 'no answer'})`, unexplained: true }
  if (visit.status === 429) return { kind: 'limited', said: '429' }
  if (refused(visit.status)) return { kind: 'refused', said: `${visit.status}` }
  if (visit.status >= 200 && visit.status < 400) return { kind: 'loaded', said: `${visit.status}` }
  return { kind: 'broken', said: `${visit.status}` }
}

/** A plain request for the home page, as an agent's or a crawler's fetch sends it (redirects followed). */
export function plainAnswer(response: Pick<Response, 'status' | 'headers'>): Answer {
  const firewall = firewallOf(response.headers)
  const via = servedThrough(response.headers)
  const names = { ...(firewall ? { firewall } : {}), ...(via ? { via } : {}) }
  // a challenge is the firewall's page, whatever status it carries
  const marked = challengeMarked(response.headers)
  if (marked) return { kind: 'refused', said: `${response.status} with a challenge`, ...names }
  if (response.status === 429) return { kind: 'limited', said: '429', ...names }
  if (refused(response.status, response.headers)) return { kind: 'refused', said: `${response.status}`, ...names }
  if (response.status >= 200 && response.status < 400) return { kind: 'loaded', said: `${response.status}` }
  return { kind: 'broken', said: `${response.status}` }
}

/** Who turned the checker away, as far as the answers say: a firewall that named itself, else the host (and its CDN). */
function whoOf(browser: Answer, plain: Answer) {
  const firewall = browser.firewall ?? plain.firewall
  if (firewall) return firewall
  const via = browser.via ?? plain.via
  return via ? `the host (served through ${via})` : 'the host'
}

/**
 * Whether an unverified automated reader gets the home page. Both readers refused is not met: the site turns away a
 * real browser and a plain fetch alike, as it does an AI agent browsing for a person that isn't on a verified list. One
 * refused and the other let in is a person's to look at: a rule on the checker's user agent, or a challenge a browser
 * solves and a fetch can't, isn't every agent shut out. A rate limit, an outage or a timeout says nothing about the
 * site's policy: couldn't measure, never met, never not met, with the reason (`refused` for the rate limit, `unavailable`
 * when the site answered with an error or didn't answer the plain request; none when a cause can't be told).
 */
export function judge(path: string, browser: Answer, plain: Answer): Outcome {
  const both = `a browser got ${browser.said}, a plain request ${plain.said}`
  if (browser.kind === 'loaded' && plain.kind === 'loaded') return { state: 'pass', evidence: `${path} loads for the checker: ${both}` }
  if (browser.kind === 'limited' || plain.kind === 'limited')
    return { state: 'error', reason: 'refused', evidence: `${path} was rate limited (${both}): try again later` }
  if (browser.kind === 'refused' && plain.kind === 'refused')
    return {
      state: 'fail',
      evidence: `${whoOf(browser, plain)} turned the checker away from ${path} (${both}), as it turns away AI agents that browse for a person without being on a verified list: they can't read the site; verified crawlers and visitors' own browsers may still get through`,
    }
  if (browser.kind === 'broken' || plain.kind === 'broken')
    return {
      state: 'error',
      // the site's when every reader that got no page knows it was the site; else no reason, never a guess
      ...([browser, plain].some(answer => answer.kind === 'broken' && answer.unexplained) ? {} : { reason: 'unavailable' as const }),
      evidence: `${path} couldn't be read (${both}): that is the site or the network, not its bot protection`,
    }
  const [shut, open] = browser.kind === 'refused' ? ['a browser', 'a plain request'] : ['a plain request', 'a browser']
  return {
    state: 'manual',
    evidence: `${whoOf(browser, plain)} turned ${shut} away from ${path} but let ${open} in (${both}): check that the public pages don't challenge or block unverified automated readers`,
  }
}

/**
 * The home page reaches the checker's browser and a plain request, neither verified nor signed: a site that refuses or
 * challenges both turns away the AI agents that browse for people today, and every other check of the site reads nothing.
 */
export default async function reachable(visits: Visit[], { asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const home = visits[0]
  if (!home) return { state: 'error', reason: 'error', evidence: `${asset.url} wasn't visited` }
  // the checker's own guard refused the home page: that says nothing about the site, and gives it no reason
  if (home.guarded) return { state: 'error', evidence: `${pathOf(home.url)} wasn't read: the checker's private-address guard refused its host` }
  let plain: Answer
  try {
    // asked now, beside the browser's visit it is compared with
    const response = await get(asset.url, { cache: 'no-store' })
    await response.body?.cancel()
    plain = plainAnswer(response)
  } catch (error) {
    plain = { kind: 'broken', said: `no answer (${(error as Error).message})`, ...(whyUnanswered(error) === 'unavailable' ? {} : { unexplained: true }) }
  }
  // asked after both requests: one may have been given a bypass secret only where it was redirected to. A firewall lets it
  // through for that, as it doesn't an agent
  if (bypassed(asset.url))
    return {
      state: 'manual',
      evidence: `the checker passes this site's firewall with its bypass secret, so it can't see what an agent without it gets: a person checks the home page from outside the bypass (a cloud address, no x-standards-check header)`,
    }
  return judge(pathOf(home.url), browserAnswer(home), plain)
}
