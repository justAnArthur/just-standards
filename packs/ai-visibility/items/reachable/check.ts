import { type Context, get, type Outcome, pathOf, type Visit, whyUnanswered } from 'just-standards/sdk'
import { answerOf, bypassed, challengeMarked, firewallOf, knownRefusal } from 'just-standards/sdk/firewall'

/**
 * What the home page gave one reader: the page, a refusal hosts are known to give (`knownRefusal`), a rate limit (a 429
 * without a challenge: a busy moment, not a wall), an error of the site's own, or no answer.
 */
export interface Answer {
  kind: 'loaded' | 'refused' | 'limited' | 'broken'
  /** what it answered, for the evidence: `403 with a challenge`, `200`, `no answer (timeout)` */
  said: string
  /** the status the host answered; absent without an answer */
  status?: number
  /** the bot protection that said, in a header of its own, that it answered instead of the site */
  firewall?: string
  /** the CDN the answer was served through, by its server header: it may be the site's own answer */
  via?: string
  /** for `broken` with no status: no page, for a cause that may be the site, the network or the checker */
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
  const { status } = visit
  if (visit.challenged) return { kind: 'refused', said: `${status} with a challenge`, status, firewall: visit.challenged }
  if (visit.error || status === 0) return { kind: 'broken', said: `no page (${visit.error ?? 'no answer'})`, unexplained: true }
  if (status === 429) return { kind: 'limited', said: '429', status }
  if (knownRefusal(status, undefined, true)) return { kind: 'refused', said: `${status}`, status }
  if (status >= 200 && status < 400) return { kind: 'loaded', said: `${status}`, status }
  return { kind: 'broken', said: `${status}`, status }
}

/** A plain request for the home page, as an agent's or a crawler's fetch sends it (redirects followed). */
export function plainAnswer(response: Pick<Response, 'status' | 'headers'>): Answer {
  const { status, headers } = response
  const firewall = firewallOf(headers)
  const via = servedThrough(headers)
  const names = { status, ...(firewall ? { firewall } : {}), ...(via ? { via } : {}) }
  // a challenge is the firewall's page, whatever status it carries
  if (challengeMarked(headers)) return { kind: 'refused', said: `${status} with a challenge`, ...names }
  if (status === 429) return { kind: 'limited', said: '429', ...names }
  if (knownRefusal(status, headers, true)) return { kind: 'refused', said: `${status}`, ...names }
  if (status >= 200 && status < 400) return { kind: 'loaded', said: `${status}`, status }
  return { kind: 'broken', said: `${status}`, ...names }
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
 * real browser and a plain fetch alike, as it does an AI agent browsing for a person that isn't on a verified list. An error
 * status below 500 to both that no host is known to refuse with is not met too: the home page is gone or suspended.
 * One refused and the other answered is a person's to look at: a rule on the checker's user agent, or a challenge a
 * browser solves and a fetch can't, isn't every agent shut out. A rate limit, a server error or a request with no answer says
 * nothing about the site's policy: couldn't measure. `answer` says what the home page answered, and whether that is a refusal.
 */
export function judge(path: string, browser: Answer, plain: Answer): Outcome {
  const both = `a browser got ${browser.said}, a plain request ${plain.said}`
  if (browser.kind === 'loaded' && plain.kind === 'loaded') return { state: 'pass', evidence: `${path} loads for the checker: ${both}` }
  if (browser.kind === 'limited' || plain.kind === 'limited')
    return { state: 'error', reason: 'refused', evidence: `${path} was rate limited (${both}): try again later` }
  const answered = (answer: Answer) => (answer.status === undefined ? {} : { answer: { status: answer.status, refusal: answer.kind === 'refused' } })
  if (browser.kind === 'refused' && plain.kind === 'refused')
    return {
      state: 'fail',
      ...answered(plain),
      evidence: `${whoOf(browser, plain)} turned the checker away from ${path} (${both}), as it turns away AI agents that browse for a person without being on a verified list: they can't read the site; verified crawlers and visitors' own browsers may still get through`,
    }
  const silent = [browser, plain].some(answer => answer.kind === 'broken' && (answer.status === undefined || answer.unexplained))
  // a server error may pass: it says nothing lasting about the page
  const down = [browser, plain].some(answer => answer.kind === 'broken' && answerOf(answer.status ?? 0) === 'unavailable')
  if (browser.kind === 'broken' && plain.kind === 'broken' && !down)
    return { state: 'fail', ...answered(plain), evidence: `the home page answers ${plain.status} (${path}: ${both}): no visitor or assistant reads it` }
  const shut = browser.kind === 'refused' ? browser : plain.kind === 'refused' ? plain : undefined
  // one refusal beside an outage says as little: the other reader may be refused too
  if (!shut || silent || down)
    return {
      state: 'error',
      // the site's when every reader that got no page knows it was the site; else no reason, never a guess
      ...([browser, plain].some(answer => answer.kind === 'broken' && answer.unexplained) ? {} : { reason: 'unavailable' as const }),
      evidence: `${path} couldn't be read (${both}): that is the site or the network, not its bot protection`,
    }
  const [turned, other] = shut === browser ? ['a browser', 'a plain request'] : ['a plain request', 'a browser']
  return {
    state: 'manual',
    ...answered(shut),
    evidence: `${whoOf(browser, plain)} turned ${turned} away from ${path} and not ${other} (${both}): check that the public pages don't challenge or block unverified automated readers`,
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
