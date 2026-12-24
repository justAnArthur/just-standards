import type { Context, Outcome } from 'just-standards/sdk'
import { home, isOutcome, metaCsp, parseCsp, paths, type Policy, sample, scriptProblem, type Served, vectorProblem } from '../../headers.ts'

const scriptSources = (policy: Policy) => policy.get('script-src') ?? policy.get('default-src') ?? []
const nonceOf = (policy: Policy) =>
  scriptSources(policy)
    .find(source => /^'nonce-/i.test(source))
    ?.slice(7, -1)
const hashesOf = (policy: Policy) =>
  scriptSources(policy).flatMap(source => {
    const [, algorithm, value] = source.match(/^'(sha256|sha384|sha512)-(.+)'$/i) ?? []
    return algorithm && value ? [{ algorithm: algorithm.toLowerCase() as 'sha256' | 'sha384' | 'sha512', value }] : []
  })

interface Script {
  attrs: string
  text: string
}

/**
 * Whether a policy with a nonce or hashes lets one of the page's scripts run: an inline one when it carries the nonce or
 * its text hashes to a listed hash; an external one always (its host is `scriptProblem`'s), but under 'strict-dynamic'
 * only with the nonce or an `integrity` hash the policy lists.
 */
function allows(policy: Policy, { attrs, text }: Script) {
  const sources = scriptSources(policy)
  const external = /\bsrc\s*=/i.test(attrs)
  if (external && !sources.includes("'strict-dynamic'")) return true
  const nonce = attrs.match(/\bnonce\s*=\s*["']?([^"'\s>]+)/i)?.[1]
  if (nonce && nonce === nonceOf(policy)) return true
  const hashes = hashesOf(policy)
  if (external) {
    const integrity = attrs.match(/\bintegrity\s*=\s*["']?([^"'>]+)/i)?.[1]?.split(/\s+/) ?? []
    return hashes.some(hash => integrity.includes(`${hash.algorithm}-${hash.value}`))
  }
  return hashes.some(hash => new Bun.CryptoHasher(hash.algorithm).update(text).digest('base64') === hash.value)
}

/**
 * The page's own scripts that a nonce or hash policy blocks. A nonce or a hash in script-src turns inline scripts off
 * unless marked (and 'unsafe-inline' with them), so a prerendered page that can't carry a per-request nonce, or an
 * inline script whose hash isn't listed, passes the header check and still doesn't run. Policies stack: a script must
 * pass each. JSON data blocks don't run, so they don't count.
 */
function unmarked(html: string, policies: Policy[]) {
  const keyed = policies.filter(policy => nonceOf(policy) || hashesOf(policy).length > 0)
  if (keyed.length === 0) return undefined
  const scripts: Script[] = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].map(match => ({ attrs: match[1] ?? '', text: match[2] ?? '' }))
  const runs = scripts.filter(({ attrs }) => !/\btype\s*=\s*["']?(application\/(ld\+)?json|importmap|text\/plain)/i.test(attrs))
  const missing = runs.filter(script => keyed.some(policy => !allows(policy, script)))
  if (missing.length === 0) return undefined
  return `${missing.length} of the page's ${runs.length} scripts carry no matching nonce and hash to no listed hash (served HTML that is prerendered can't carry a per-request nonce)`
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
  return blocked && `a nonce or hash policy, but ${blocked}: the browser blocks them, so the page breaks`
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
  // no page to read a policy from is no pass
  if (!pages.length)
    return {
      state: 'error',
      reason: 'prerequisite',
      evidence: `no HTML page to read: ${responses.map(response => `${response.path} (${response.status})`).join(', ')}`,
    }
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
