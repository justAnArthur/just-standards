import type { Context, Outcome } from 'just-standards/sdk'
import { frameAncestors, isOutcome, parseCsp, paths, sample, type Served } from '../../headers.ts'

/** A year in seconds: what MDN, OWASP and the HSTS preload list ask for. */
export const HSTS_MIN = 31_536_000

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

/** The policy in force: the last one a browser knows of a comma-separated list. */
const lastKnown = (value: string) =>
  value
    .split(',')
    .map(token => token.trim().toLowerCase())
    .filter(token => KNOWN_REFERRER.has(token))
    .at(-1)

/** What's wrong with the referrer policy (the header, else a `<meta name="referrer">`), or undefined. */
export function referrerProblem(headers: Headers, html: string) {
  const header = headers.get('referrer-policy')
  const meta = html.match(/<meta\b[^>]*name\s*=\s*["']?referrer["']?[^>]*>/i)?.[0]?.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1]
  const value = header ?? meta
  if (!value?.trim()) return 'no Referrer-Policy'
  const policy = lastKnown(value)
  if (!policy) return `Referrer-Policy "${value}" names no policy browsers know`
  if (!SAFE_REFERRER.has(policy)) return `Referrer-Policy ${policy} sends the full URL to other sites`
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
  if (missing.length) return `Permissions-Policy leaves ${missing.join(', ')} to their defaults (any embedded frame may ask)`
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

interface Rule {
  name: string
  /** pages only: HTML responses */
  pages?: boolean
  problem: (response: Served) => string | undefined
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
 * Every response of the crawl sample, and a not-found path, carries the security headers: HSTS for a year with
 * includeSubDomains, nosniff, frame protection, a referrer policy that keeps paths in-house, a permissions policy that
 * restricts camera, microphone and geolocation, and no software version. One headers() block serves them all.
 */
export default async function headers(ctx: Context): Promise<Outcome> {
  const responses = await sample(ctx, { notFound: true })
  if (isOutcome(responses)) return responses
  const failures: string[] = []
  for (const rule of RULES) {
    const judged = responses.filter(response => !rule.pages || response.html)
    // the same problem on several responses is one line
    const byProblem = new Map<string, string[]>()
    for (const response of judged) {
      const problem = rule.problem(response)
      if (problem) byProblem.set(problem, [...(byProblem.get(problem) ?? []), response.path])
    }
    for (const [problem, where] of byProblem) failures.push(`${problem} (${where.length === judged.length ? 'every response' : paths(where)})`)
  }
  const pages = responses.filter(response => response.html).length
  const notFound = responses.some(response => response.path.endsWith('(not found)')) ? ', a not-found path included' : ''
  const counted = `${responses.length} responses, ${pages} of them pages${notFound}`
  if (failures.length > 0) return { state: 'fail', evidence: `${failures.join('; ')} [${counted}]` }
  return {
    state: 'pass',
    evidence: `HSTS a year with includeSubDomains, nosniff, frame protection, a referrer policy, camera/microphone/geolocation restricted, no version banner on ${counted}`,
  }
}
