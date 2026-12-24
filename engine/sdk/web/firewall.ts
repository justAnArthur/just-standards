// Shared by the security, content and i18n packs and the website items that read pages whole.
import {
  answerOf,
  bypassed,
  challengeMarked,
  challengedBy,
  firewallOf,
  HOST_REFUSALS,
  knownRefusal,
  mitigation,
  refused,
  refusedAt,
  wasRetried,
} from '../../core/checks/index.ts'

export type { Answer } from '../../core/checks/index.ts'
export { answerOf, bypassed, challengeMarked, challengedBy, firewallOf, HOST_REFUSALS, knownRefusal, mitigation, refused, refusedAt }

/**
 * Why an answer is the host's firewall rather than the site: a bot challenge (Vercel, Cloudflare and AWS WAF mark it) or a
 * rate limit. Checks report it as an error, since the page itself was never read; undefined for a real answer. A checked
 * site that turned the checker away was asked once more after a backoff: the evidence then says it was challenged after retry.
 */
export function challenged(response: { status: number; headers: Headers }) {
  const after = wasRetried(response.headers) ? ' (challenged after retry)' : ''
  for (const header of ['x-vercel-mitigated', 'cf-mitigated', 'x-amzn-waf-action']) {
    const value = response.headers.get(header)
    if (value)
      return `the host's firewall answered ${response.status} (${header}: ${value})${after} instead of the site, so the checker was treated as a bot and nothing was read`
  }
  if (response.status === 429)
    return `the host answered 429 (rate limited${wasRetried(response.headers) ? ', challenged after retry' : ''}) instead of the page`
}

/**
 * Why the host refused the checker instead of answering for the page (`answerOf`), for the evidence; undefined for a real
 * answer. A refusal says nothing about the page: checks report it as an error, never as not met. `wide` for the home page;
 * for another file of the site, `refusedAt` says whether it applies.
 */
export function refusal(response: { status: number; headers: Headers }, wide = false) {
  const firewall = challenged(response)
  if (firewall) return firewall
  if (!refused(response.status, response.headers, wide)) return undefined
  const after = wasRetried(response.headers) ? ' (refused after retry)' : ''
  return `the host answered ${response.status}${after} to the checker instead of the page, so nothing was read`
}

/** Why a check couldn't read the home page that answered `response`, to spread into its error: refused, unavailable, or not known. */
export function unreadReason(response: { status: number; headers: Headers }) {
  const answer = answerOf(response.status, response.headers, { wide: true })
  return answer === 'refused' || answer === 'unavailable' ? { reason: answer } : {}
}

/** `refusal` of the answer for `url`, a file or page of the site whose home page is `home` (`refusedAt`). */
export async function refusalAt(response: { status: number; headers: Headers }, url: string, home: string) {
  return refusal(response, await refusedAt(response, url, home))
}
