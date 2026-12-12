import type { Context, Outcome } from 'just-standards/sdk'
import { counted, frameAncestors, isOutcome, judge, parseCsp, type Rule, sample } from '../../headers.ts'

/** A year in seconds: what MDN, OWASP and the HSTS preload list ask for. */
export const HSTS_MIN = 31_536_000

/** What's wrong with Strict-Transport-Security, or undefined. */
export function hstsProblem(value: string | null) {
  if (!value) return 'no Strict-Transport-Security'
  const maxAge = value.match(/(?:^|;)\s*max-age\s*=\s*"?(\d+)"?/i)?.[1]
  if (maxAge === undefined) return `Strict-Transport-Security "${value}" has no max-age`
  if (Number(maxAge) < HSTS_MIN) return `Strict-Transport-Security max-age=${maxAge}, under a year (${HSTS_MIN})`
  if (!/(?:^|;)\s*includesubdomains\s*(;|$)/i.test(value))
    return 'Strict-Transport-Security without includeSubDomains, so a subdomain can be reached over http and set cookies for the domain'
}

/** What's wrong with how the page is protected from framing, or undefined. A <meta> CSP can't set frame-ancestors. */
export function frameProblem(headers: Headers) {
  const ancestors = frameAncestors(parseCsp(headers.get('content-security-policy')))
  if (ancestors) {
    // a wildcard frame-ancestors overrides X-Frame-Options in every current browser
    const open = ancestors.find(sources => sources.some(source => ['*', 'https:', 'http:'].includes(source)))
    return open ? `frame-ancestors ${open.join(' ')} lets any site frame the page` : undefined
  }
  const xfo = headers.get('x-frame-options')?.trim()
  if (xfo && /^(deny|sameorigin)$/i.test(xfo)) return undefined
  if (xfo) return `X-Frame-Options: ${xfo} is not one browsers obey (DENY or SAMEORIGIN), and there is no frame-ancestors`
  return 'neither frame-ancestors nor X-Frame-Options, so any site can frame the page'
}

const RULES: Rule[] = [
  { name: 'HSTS', problem: response => hstsProblem(response.headers.get('strict-transport-security')) },
  {
    name: 'nosniff',
    problem: ({ headers }) =>
      headers.get('x-content-type-options')?.trim().toLowerCase() === 'nosniff'
        ? undefined
        : `X-Content-Type-Options is ${headers.get('x-content-type-options') ?? 'missing'}, not nosniff`,
  },
  { name: 'framing', pages: true, problem: ({ headers }) => frameProblem(headers) },
]

/**
 * Every response of the crawl sample, and a not-found path, carries the headers whose absence is an exposure: HSTS for a
 * year with includeSubDomains, nosniff, and frame protection on pages. One headers() block serves them all; the
 * hardening ones (referrer, permissions, version banners) are security/hardening-headers.
 */
export default async function headers(ctx: Context): Promise<Outcome> {
  const responses = await sample(ctx, { notFound: true })
  if (isOutcome(responses)) return responses
  const failures = judge(responses, RULES)
  if (failures.length > 0) return { state: 'fail', evidence: `${failures.join('; ')} [${counted(responses)}]` }
  return { state: 'pass', evidence: `HSTS a year with includeSubDomains, nosniff and frame protection on ${counted(responses)}` }
}
