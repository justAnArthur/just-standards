// Shared by the security, content and i18n packs and the website items that read pages whole.
import { wasRetried } from '../../core/checks/index.ts'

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
