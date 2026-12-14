// Shared by the security, content and i18n packs and the website items that read pages whole.
import { bypassed, challengeMarked, challengedBy, firewallOf, mitigation, refused, wasRetried } from '../../core/checks/index.ts'

export { bypassed, challengeMarked, challengedBy, firewallOf, mitigation, refused }

/**
 * Why an answer is the host's firewall rather than the site: a bot challenge (Vercel and Cloudflare mark it) or a rate
 * limit. Checks report it as an error, since the page itself was never read; undefined for a real answer. A checked site
 * that turned the checker away was asked once more after a backoff: the evidence then says it was challenged after retry.
 */
export function challenged(response: { status: number; headers: Headers }) {
  const after = wasRetried(response.headers) ? ' (challenged after retry)' : ''
  for (const header of ['x-vercel-mitigated', 'cf-mitigated']) {
    const value = response.headers.get(header)
    if (value)
      return `the host's firewall answered ${response.status} (${header}: ${value})${after} instead of the site, so the checker was treated as a bot and nothing was read`
  }
  if (response.status === 429)
    return `the host answered 429 (rate limited${wasRetried(response.headers) ? ', challenged after retry' : ''}) instead of the page`
}

/**
 * Why the host refused the checker instead of answering for the page (`refused`: a 401, 403 or 429, or a firewall's
 * challenge), for the evidence; undefined for a real answer. A refusal says nothing about the page: checks report it as
 * an error, never as not met.
 */
export function refusal(response: { status: number; headers: Headers }) {
  const firewall = challenged(response)
  if (firewall) return firewall
  if (!refused(response.status, response.headers)) return undefined
  const after = wasRetried(response.headers) ? ' (refused after retry)' : ''
  return `the host answered ${response.status}${after} to the checker instead of the page, so nothing was read`
}
