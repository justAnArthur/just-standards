import type { Context, Outcome } from 'just-standards/sdk'
import { counted, isOutcome, judge, type Rule, sample } from '../../headers.ts'

/** The features a permissions policy must restrict: the ones a third party asks for in the site's name. */
export const POWERFUL = ['camera', 'microphone', 'geolocation']

/** Referrer policies that never send a path or query to another origin. */
const SAFE_REFERRER = new Set(['no-referrer', 'same-origin', 'strict-origin', 'strict-origin-when-cross-origin'])
const KNOWN_REFERRER = new Set([...SAFE_REFERRER, 'no-referrer-when-downgrade', 'origin', 'origin-when-cross-origin', 'unsafe-url'])

/** Headers that name the software behind the site whatever their value. */
const NAMING = ['x-powered-by', 'x-aspnet-version', 'x-aspnetmvc-version', 'x-generator', 'x-drupal-cache', 'x-runtime', 'x-version']
/** Headers that may name a host or platform, but not a version. */
const VERSIONED = ['server', 'via']
/** `nginx/1.18.0`, `Apache/2.4.41`, `WordPress 6.4.2`, `PHP/8.1`. */
const VERSION = /[a-z][\w.-]*\/\d|\b\d+\.\d+(\.\d+)?\b/i

/** The policy in force: the last one a browser knows of a comma-separated list. */
const lastKnown = (value: string) =>
  value
    .split(',')
    .map(token => token.trim().toLowerCase())
    .filter(token => KNOWN_REFERRER.has(token))
    .at(-1)

/**
 * What's wrong with the referrer policy (the header, else a `<meta name="referrer">`), or undefined. No policy at all
 * is no problem: browsers then use strict-origin-when-cross-origin (MDN), and the Observatory scores it 0, not a penalty.
 */
export function referrerProblem(headers: Headers, html: string) {
  const header = headers.get('referrer-policy')
  const meta = html.match(/<meta\b[^>]*name\s*=\s*["']?referrer["']?[^>]*>/i)?.[0]?.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1]
  const value = header ?? meta
  if (!value?.trim()) return undefined
  const policy = lastKnown(value)
  if (!policy) return `Referrer-Policy "${value}" names no policy browsers know`
  if (policy === 'unsafe-url' || policy === 'no-referrer-when-downgrade') return `Referrer-Policy ${policy} sends the full URL, path and query, to other sites`
  if (!SAFE_REFERRER.has(policy)) return `Referrer-Policy ${policy} sends the origin even to http:// pages`
}

/** Permissions-Policy as a dictionary: feature → its allow list as written (`()`, `(self)`, `*`). */
export function parsePermissions(value: string) {
  const features = new Map<string, string>()
  for (const entry of value.split(',')) {
    const at = entry.indexOf('=')
    if (at < 0) continue
    features.set(entry.slice(0, at).trim().toLowerCase(), entry.slice(at + 1).trim())
  }
  return features
}

/** What's wrong with the permissions policy, or undefined: camera, microphone and geolocation each named, none for every origin. */
export function permissionsProblem(headers: Headers) {
  const value = headers.get('permissions-policy')
  if (!value?.trim()) return headers.get('feature-policy') ? 'only the old Feature-Policy, which browsers no longer read' : 'no Permissions-Policy'
  const features = parsePermissions(value)
  const missing = POWERFUL.filter(feature => !features.has(feature))
  if (missing.length) return `Permissions-Policy leaves ${missing.join(', ')} to their default (self: the page, and any script it runs, may ask)`
  const open = POWERFUL.filter(feature => /\*/.test(features.get(feature) as string))
  if (open.length) return `Permissions-Policy allows ${open.map(feature => `${feature}=${features.get(feature)}`).join(', ')} for every origin`
}

/** The software and versions a response names: headers, and a page's `<meta name="generator">` with a version. */
export function banners(headers: Headers, html: string) {
  const leaks: string[] = []
  for (const name of NAMING) {
    const value = headers.get(name)
    if (value) leaks.push(`${name}: ${value}`)
  }
  for (const name of VERSIONED) {
    const value = headers.get(name)
    // a bare HTTP version in Via ("1.1 vegur") is not software's
    const stripped = name === 'via' ? value?.replace(/(^|,\s*)(HTTP\/)?\d\.\d\s+/gi, '$1') : value
    if (value && stripped && VERSION.test(stripped)) leaks.push(`${name}: ${value}`)
  }
  for (const tag of html.match(/<meta\b[^>]*name\s*=\s*["']?generator["']?[^>]*>/gi) ?? []) {
    const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1] ?? ''
    if (VERSION.test(content)) leaks.push(`<meta name="generator" content="${content}">`)
  }
  return leaks
}

/**
 * What's wrong with an HSTS that leaves the subdomains out, or undefined. No HSTS at all is security/headers' finding.
 * includeSubDomains is OPTIONAL (RFC 6797 §6.1.2), but without it a subdomain reached over http can set cookies for
 * the whole domain (§14.4), so OWASP's HSTS cheat sheet recommends it.
 */
export function subdomainsProblem(value: string | null) {
  if (!value || /(?:^|;)\s*includesubdomains\s*(;|$)/i.test(value)) return undefined
  return 'Strict-Transport-Security without includeSubDomains, so a subdomain can be reached over http and set cookies for the domain'
}

const RULES: Rule[] = [
  { name: 'HSTS subdomains', problem: ({ headers }) => subdomainsProblem(headers.get('strict-transport-security')) },
  { name: 'referrer', pages: true, problem: ({ headers, html }) => referrerProblem(headers, html) },
  { name: 'permissions', pages: true, problem: ({ headers }) => permissionsProblem(headers) },
  {
    name: 'banner',
    problem: ({ headers, html }) => {
      const leaks = banners(headers, html)
      return leaks.length ? `names its software: ${leaks.join('; ')}` : undefined
    },
  },
]

/**
 * Every response of the crawl sample, and a not-found path, has an HSTS that covers the subdomains (when it has one),
 * and keeps to itself what it needn't hand out: a referrer policy
 * that keeps paths and queries in-house, a permissions policy that restricts camera, microphone and geolocation, and no
 * software version in a header or a generator meta (on every response).
 */
export default async function hardeningHeaders(ctx: Context): Promise<Outcome> {
  const responses = await sample(ctx, { notFound: true })
  if (isOutcome(responses)) return responses
  const failures = judge(responses, RULES)
  if (failures.length > 0) return { state: 'fail', evidence: `${failures.join('; ')} [${counted(responses)}]` }
  return {
    state: 'pass',
    evidence: `HSTS with includeSubDomains where set, no referrer policy that sends paths away, camera/microphone/geolocation restricted, no version banner on ${counted(responses)}`,
  }
}
