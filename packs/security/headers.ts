// What the security items share: the crawl sample's responses, and Content-Security-Policy read into directives.
import { type Context, crawl, get, type Outcome, type Page, pathOf, resolve } from 'just-standards/sdk'
import { challenged, refusal } from 'just-standards/sdk/firewall'

/** The crawl the seo and content items read too, so the pages are fetched once. */
export const PAGES = 20

/** One response of the sample: its path for evidence, its headers and, for a page, its HTML. */
export interface Served {
  url: string
  path: string
  status: number
  headers: Headers
  html: string
}

export const isOutcome = (value: unknown): value is Outcome => typeof value === 'object' && value !== null && 'state' in value

/** The asset's host and its www or bare twin: the responses that are this site's. */
export function ownHosts(url: string) {
  const { hostname } = new URL(url)
  return new Set([hostname, hostname.startsWith('www.') ? hostname.slice(4) : `www.${hostname}`])
}

const responseOf = (page: Page): Served => ({ url: page.final, path: pathOf(page.url), status: page.status, headers: page.headers, html: page.html })

/**
 * The home page and the crawl sample (half from the sitemap, half from links), as served; with `notFound`, also the
 * answer to a path that doesn't exist, since error pages are served by another layer and often lack the headers. The
 * outcome to return instead when the site can't be read: no url, no answer, the host's firewall, a 5xx home page.
 */
export async function sample({ asset }: Pick<Context, 'asset'>, { notFound = false } = {}): Promise<Served[] | Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const pages = await crawl(asset.url, PAGES)
  const first = pages[0]
  if (!first || first.status === 0) return { state: 'error', evidence: `${asset.url} did not respond${first?.error ? ` (${first.error})` : ''}` }
  const blocked = pages.find(page => challenged(page))
  if (blocked) return { state: 'error', reason: 'refused', evidence: `${pathOf(blocked.url)}: ${challenged(blocked)}` }
  const refusedHome = refusal(first, true)
  if (refusedHome) return { state: 'error', reason: 'refused', evidence: `${pathOf(first.url)}: ${refusedHome}` }
  if (first.status >= 500) return { state: 'error', reason: 'unavailable', evidence: `${asset.url} answered ${first.status}` }
  // A page that redirects to another host (a sign-in at accounts.<brand>.com, a partner) ends on that host's response:
  // its headers are that site's, not this one's.
  const own = ownHosts(asset.url)
  // a page that refused the checker holds the refusal's headers, not the site's: it leaves the sample
  const answered = pages.filter(page => page.status > 0 && !refusal(page) && own.has(new URL(page.final).hostname)).map(responseOf)
  if (answered.length === 0)
    return { state: 'error', evidence: `every sampled page ends on another host (${new URL(first.final).hostname}): check that site instead` }
  if (notFound) {
    const url = resolve(`/standards-not-found-${Date.now().toString(36)}`, asset.url)
    try {
      const response = await get(url)
      const html = /html/.test(response.headers.get('content-type') ?? '') ? await response.text() : ''
      if (!html) await response.body?.cancel()
      if (!refusal(response)) answered.push({ url, path: `${pathOf(url)} (not found)`, status: response.status, headers: response.headers, html })
    } catch {
      // the pages are enough to judge; a not-found path that doesn't answer adds nothing
    }
  }
  return answered
}

/** The home page asked for anew and as served (after redirects), or the outcome to return when it can't be read. */
export async function home({ asset }: Pick<Context, 'asset'>): Promise<Served | Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  let response: Response
  try {
    // never an answer another check got: `csp` compares it with the crawl's, whose nonce a new response must not carry
    response = await get(asset.url, { cache: 'no-store' })
  } catch (error) {
    return { state: 'error', evidence: `${asset.url} did not respond (${(error as Error).message})` }
  }
  const blocked = refusal(response, true)
  if (blocked) {
    await response.body?.cancel()
    return { state: 'error', reason: 'refused', evidence: `${asset.url}: ${blocked}` }
  }
  if (response.status >= 500) return { state: 'error', reason: 'unavailable', evidence: `${asset.url} answered ${response.status}` }
  const url = response.url || asset.url
  return { url, path: pathOf(url), status: response.status, headers: response.headers, html: await response.text() }
}

/** `/a, /b, /c and 4 more`: the paths that miss a rule, a few shown. */
export function paths(list: string[], shown = 3) {
  return list.length > shown ? `${list.slice(0, shown).join(', ')} and ${list.length - shown} more` : list.join(', ')
}

/** One policy: directive name → its sources, lowercased (nonces and hashes keep their case). */
export type Policy = Map<string, string[]>

/**
 * The policies of a CSP header value. Several headers arrive joined by `, `, and each is enforced on its own, so a resource
 * must pass every policy.
 */
export function parseCsp(value: string | null | undefined): Policy[] {
  if (!value) return []
  return value
    .split(',')
    .map(policy => {
      const directives: Policy = new Map()
      for (const part of policy.split(';')) {
        const [name, ...sources] = part.trim().split(/\s+/)
        // the first occurrence of a directive wins (CSP3 §2.2.1)
        if (name && !directives.has(name.toLowerCase())) {
          directives.set(
            name.toLowerCase(),
            sources.map(source => (/^'(nonce|sha\d+)-/i.test(source) ? source : source.toLowerCase())),
          )
        }
      }
      return directives
    })
    .filter(policy => policy.size > 0)
}

/** The CSP of `<meta http-equiv="Content-Security-Policy">`: enforced, but without frame-ancestors, report-uri or sandbox. */
export function metaCsp(html: string) {
  const head = html.match(/<head[\s\S]*?<\/head>/i)?.[0] ?? html.slice(0, 20_000)
  const tags = head.match(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi) ?? []
  return tags.map(tag => tag.match(/\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i)).flatMap(match => (match ? [match[1] ?? match[2] ?? ''] : []))
}

/** What's wrong with how one policy restricts scripts, or undefined when it does. */
export function scriptProblem(policy: Policy): string | undefined {
  const name = policy.has('script-src') ? 'script-src' : policy.has('default-src') ? 'default-src' : undefined
  if (!name) return 'no script-src or default-src, so it restricts no scripts'
  const sources = policy.get(name) as string[]
  // With a nonce or a hash, browsers ignore 'unsafe-inline'; with 'strict-dynamic', also host and scheme sources.
  const keyed = sources.some(source => /^'(nonce|sha(256|384|512))-/i.test(source))
  const dynamic = sources.includes("'strict-dynamic'")
  if (sources.includes("'unsafe-inline'") && !keyed) return `${name} allows 'unsafe-inline' without a nonce or hash, so any injected inline script runs`
  const open = sources.filter(source => ['*', 'http:', 'https:', 'data:'].includes(source))
  if (open.length > 0 && !(dynamic && keyed)) return `${name} allows ${open.join(' ')}, so a script from anywhere runs`
}

/**
 * What's wrong with the policy's other script vectors, or undefined: plugins (`object-src`, falling back to
 * `default-src`) must be `'none'`, and `base-uri` must be set without a wildcard, or an injected `<base>` points every
 * relative script at another host. A script-src of `'self'` alone leaves both open.
 */
export function vectorProblem(policy: Policy): string | undefined {
  const objects = policy.get('object-src') ?? policy.get('default-src')
  if (!objects || objects.length !== 1 || objects[0] !== "'none'")
    return `object-src is ${objects ? objects.join(' ') || 'empty' : 'not set'}, not 'none', so plugins can run script`
  const base = policy.get('base-uri')
  if (!base) return "base-uri is not set, so an injected <base> moves every relative script to another host (base-uri doesn't fall back to default-src)"
  const open = base.filter(source => ['*', 'http:', 'https:', 'data:'].includes(source))
  if (open.length > 0) return `base-uri allows ${open.join(' ')}`
}

/** The frame-ancestors sources across the policies, or undefined when none sets it. */
export function frameAncestors(policies: Policy[]) {
  const found = policies.filter(policy => policy.has('frame-ancestors'))
  return found.length > 0 ? found.map(policy => policy.get('frame-ancestors') as string[]) : undefined
}

/** One rule of a header item: what's wrong with a response, or undefined. */
export interface Rule {
  name: string
  /** pages only: HTML responses */
  pages?: boolean
  problem: (response: Served) => string | undefined
}

/**
 * Each rule over the responses it judges, the same problem on several responses as one line naming where:
 * `every response`, or the paths. Empty when every response holds every rule.
 */
export function judge(responses: Served[], rules: Rule[]) {
  const failures: string[] = []
  for (const rule of rules) {
    const judged = responses.filter(response => !rule.pages || response.html)
    const byProblem = new Map<string, string[]>()
    for (const response of judged) {
      const problem = rule.problem(response)
      if (problem) byProblem.set(problem, [...(byProblem.get(problem) ?? []), response.path])
    }
    for (const [problem, where] of byProblem) failures.push(`${problem} (${where.length === judged.length ? 'every response' : paths(where)})`)
  }
  return failures
}

/** `4 responses, 4 of them pages, a not-found path included`: what a header item read. */
export function counted(responses: Served[]) {
  const pages = responses.filter(response => response.html).length
  const notFound = responses.some(response => response.path.endsWith('(not found)')) ? ', a not-found path included' : ''
  return `${responses.length} responses, ${pages} of them pages${notFound}`
}
