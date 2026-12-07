import type { Context, Outcome } from 'just-standards/sdk'
import { home, isOutcome, metaCsp, parseCsp, paths, type Policy, sample, scriptProblem, type Served, vectorProblem } from '../../headers.ts'

const nonceOf = (policy: Policy) => (policy.get('script-src') ?? policy.get('default-src') ?? []).find(source => /^'nonce-/i.test(source))?.slice(7, -1)

/**
 * The page's own scripts that a nonce policy blocks: with a nonce in script-src, an inline script runs only with that
 * nonce, and under 'strict-dynamic' an external one does too. A prerendered page can't carry a per-request nonce, so
 * such a policy passes the header check and still stops every script. JSON data blocks don't run, so they don't count.
 */
function unmarked(html: string, policies: Policy[]) {
  const policy = policies.find(nonceOf)
  if (!policy) return undefined
  const nonce = nonceOf(policy)
  const strict = (policy.get('script-src') ?? policy.get('default-src') ?? []).includes("'strict-dynamic'")
  const tags = [...html.matchAll(/<script\b([^>]*)>/gi)].map(match => match[1] ?? '')
  const runs = tags.filter(attrs => !/\btype\s*=\s*["']?(application\/(ld\+)?json|importmap|text\/plain)/i.test(attrs))
  const missing = runs.filter(attrs => {
    if (/\bsrc\s*=/i.test(attrs) && !strict) return false
    return attrs.match(/\bnonce\s*=\s*["']?([^"'\s>]+)/i)?.[1] !== nonce
  })
  if (missing.length === 0) return undefined
  return `${missing.length} of the page's ${runs.length} scripts carry no matching nonce (served HTML that is prerendered can't carry a per-request one)`
}

/** The enforced policies of a response: the header's and any `<meta http-equiv>` one. */
const enforcedOf = (response: Served) => [...parseCsp(response.headers.get('content-security-policy')), ...metaCsp(response.html).flatMap(parseCsp)]

/** What's wrong with one page's policy, or undefined when it holds scripts. Policies stack: one that holds is enough. */
export function pageProblem(response: Served): string | undefined {
  const enforced = enforcedOf(response)
  if (enforced.length === 0) {
    const reportOnly = parseCsp(response.headers.get('content-security-policy-report-only'))
    if (reportOnly.length === 0) return 'no Content-Security-Policy'
    const weak = reportOnly.map(policy => scriptProblem(policy) ?? vectorProblem(policy)).find(Boolean)
    return `only Content-Security-Policy-Report-Only, which blocks nothing${weak ? ` and would still be weak: ${weak}` : '; it holds scripts already, so it can be switched to enforcing'}`
  }
  const problems = enforced.map(policy => scriptProblem(policy) ?? vectorProblem(policy))
  const holding = enforced[problems.indexOf(undefined)]
  if (!holding) return problems[0]
  const blocked = unmarked(response.html, enforced)
  return blocked && `a nonce policy, but ${blocked}: the browser blocks them, so the page breaks`
}

/**
 * Every page of the crawl sample is sent with an enforced Content-Security-Policy that holds scripts: no 'unsafe-inline'
 * without nonces or hashes, no wildcard script source, object-src 'none' and a base-uri; with a nonce, the page's
 * scripts carry it and it is new on every response. Report-Only blocks nothing, so it alone fails; framing is `headers`'.
 */
export default async function csp(ctx: Context): Promise<Outcome> {
  const responses = await sample(ctx)
  if (isOutcome(responses)) return responses
  const pages = responses.filter(response => response.html && response.status < 400)
  const byProblem = new Map<string, string[]>()
  for (const page of pages) {
    const problem = pageProblem(page)
    if (problem) byProblem.set(problem, [...(byProblem.get(problem) ?? []), page.path])
  }
  // a nonce is per response: the home page asked again must carry a new one
  const first = pages[0]
  const nonce = first && enforcedOf(first).map(nonceOf).find(Boolean)
  if (first && nonce) {
    const again = await home(ctx)
    if (!isOutcome(again) && enforcedOf(again).map(nonceOf).find(Boolean) === nonce)
      byProblem.set(`the nonce '${nonce}' is the same on a second request, so an injected script can copy it`, [first.path])
  }
  if (byProblem.size > 0) {
    const failures = [...byProblem].map(([problem, where]) => `${problem} (${where.length === pages.length ? 'every page' : paths(where)})`)
    return { state: 'fail', evidence: `${failures.join('; ')} [${pages.length} pages]` }
  }
  const how = nonce ? 'with a fresh nonce per response' : 'to listed sources or hashes'
  return { state: 'pass', evidence: `an enforced policy restricts scripts ${how}, with object-src 'none' and a base-uri, on ${pages.length} pages` }
}
