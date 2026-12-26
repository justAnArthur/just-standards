// Whether a site offers an API, and its description: shared by openapi and api-errors.
import { type Outcome, resolve, select } from 'just-standards/sdk'
import { rendersInBrowser } from 'just-standards/sdk/legal'
import { linksOf } from 'just-standards/sdk/links'
import { visibleText } from 'just-standards/sdk/text'
import { catalogsOf, linksetLinks, ardEntries } from './catalogs.ts'
import { answered, isRecord, json, read, sameSite } from './read.ts'

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query']

/** A link that says the site has an API, by its whole label: "API", "API docs", "REST API reference"; never "API security tips". */
const API_LABEL =
  /^(?:(?:the|our|public|rest|open|http|web|developer)\s)*api(?:s)?(?:[\s-](?:docs?|documentation|reference|guide|dokumentation|dokumentácia|dokumentace|dokumentácie))?$/i
/** A file name a description is published under. */
const DESCRIPTION_FILE = /(?:openapi|swagger|api-docs)[^/?#]*\.(?:json|ya?ml)$|\/(?:openapi|swagger)$/i
/** The same inside a docs page's own scripts and attributes (Swagger UI's `url:`, Redoc's `spec-url`). */
const NAMED_IN_PAGE = /["'(]([^"'()\s<>]{1,300})(?=["')])/g
const MAX_CANDIDATES = 12
const SNIFFED = 20_000
/** Docs of an API called over HTTP: a request line, curl, a header, an address to send to. A library's function reference has none. */
const HTTP_USE = /\b(?:GET|POST|PUT|PATCH|DELETE) (?:https?:\/\/|\/)|\bcurl\b|\bAuthorization:|\bbase url\b|\bendpoints?\b|\bhttps:\/\/api\./i

export interface Description {
  url: string
  value: Record<string, unknown>
}

export interface Operation {
  method: string
  path: string
  value: Record<string, unknown>
  /** its own parameters and its path's */
  parameters: unknown[]
}

/** The document `body` holds as an OpenAPI (3.x) or Swagger (2.0) description, JSON or YAML; undefined for anything else. */
export function parseDescription(body: string): Record<string, unknown> | undefined {
  let value = json(body)
  // only what starts as such a document is given to the YAML parser
  if (
    value === undefined &&
    body
      .slice(0, SNIFFED)
      .split('\n')
      .some(line => /^["']?(?:openapi|swagger)["']?\s{0,5}:/.test(line))
  ) {
    try {
      value = Bun.YAML.parse(body)
    } catch {
      return undefined
    }
  }
  return isRecord(value) && ('openapi' in value || 'swagger' in value) ? value : undefined
}

export function operationsOf(description: Record<string, unknown>): Operation[] {
  const paths = isRecord(description.paths) ? description.paths : {}
  return Object.entries(paths).flatMap(([path, item]) => {
    if (!isRecord(item)) return []
    const shared = Array.isArray(item.parameters) ? item.parameters : []
    return METHODS.flatMap(method => {
      const value = item[method]
      if (!isRecord(value)) return []
      return [{ method, path, value, parameters: [...shared, ...(Array.isArray(value.parameters) ? value.parameters : [])] }]
    })
  })
}

export type Api =
  | { description: Description }
  /** the site says it has an API and no description was found; `page` says so */
  | { undescribed: string; docs: string; sure: boolean }
  | { none: string }
  | { error: Outcome }

/**
 * The site's API: a description its catalogs, its `Link` header, its home page or its API docs name, or at /openapi.json;
 * else what says it has one. Another site's API (a page about Stripe's) isn't this site's.
 */
export async function apiOf(site: string): Promise<Api> {
  const home = await read(site)
  if (!answered(home) || home.status !== 200) {
    const why = answered(home) ? `answered ${home.status}` : home.problem
    const reason = answered(home) ? (home.status === 401 || home.status === 403 ? ('refused' as const) : ('unavailable' as const)) : home.reason
    return { error: { state: 'error', ...(reason ? { reason } : {}), evidence: `${site} ${why}` } }
  }
  const candidates = new Set<string>()
  const add = (href: string | undefined, base: string) => {
    if (href && URL.canParse(href, base) && sameSite(new URL(href, base).href, home.final)) candidates.add(new URL(href, base).href)
  }
  const { catalogs, unread } = await catalogsOf(home.final)
  for (const catalog of catalogs) {
    if (catalog.kind === 'ard') {
      for (const entry of ardEntries(catalog.value))
        if (typeof entry.type === 'string' && /openapi/i.test(entry.type) && typeof entry.url === 'string') add(entry.url, catalog.url)
    } else for (const { rel, href } of linksetLinks(catalog.value, catalog.url)) if (rel === 'service-desc') add(href, catalog.url)
  }
  for (const [, href, rest] of (home.headers.get('link') ?? '').matchAll(/<([^>]+)>([^<]*)/g))
    if (/rel="?[^";]*service-desc/i.test(rest ?? '')) add(href, home.final)
  for (const { attrs } of await select(home.body, 'link[rel~="service-desc" i][href]')) add(attrs.href, home.final)
  const links = (await linksOf(home.body, home.final)).filter(link => sameSite(link.href, home.final))
  for (const link of links) if (DESCRIPTION_FILE.test(new URL(link.href).pathname)) add(link.href, home.final)
  const docs = links.find(link => API_LABEL.test(link.text.trim()))
  const page = docs && (await read(docs.href))
  if (page && answered(page) && page.status === 200) {
    // the link may lead to the description itself
    if (parseDescription(page.body)) return { description: { url: page.final, value: parseDescription(page.body)! } }
    for (const link of await linksOf(page.body, page.final)) if (DESCRIPTION_FILE.test(new URL(link.href).pathname)) add(link.href, page.final)
    for (const [, href] of page.body.matchAll(NAMED_IN_PAGE))
      if (/openapi|swagger/i.test(href ?? '') && /\.(?:json|ya?ml)$/i.test(href ?? '')) add(href, page.final)
  }
  add(resolve('/openapi.json', new URL(home.final).origin), home.final)

  const shut: string[] = unread.map(({ url, problem }) => `${url}: ${problem}`)
  for (const url of [...candidates].slice(0, MAX_CANDIDATES)) {
    const answer = await read(url)
    if (!answered(answer)) {
      shut.push(`${url}: ${answer.problem}`)
      continue
    }
    const value = answer.status === 200 ? parseDescription(answer.body) : undefined
    if (value) return { description: { url: answer.final, value } }
  }
  if (!docs) return { none: 'the site names no API: no link to one on the home page, no catalog, no /openapi.json' }
  if (shut.length) return { error: { state: 'error', reason: 'refused', evidence: `couldn't look for the API's description: ${shut.slice(0, 3).join('; ')}` } }
  if (page && !answered(page)) return { error: { state: 'error', ...(page.reason ? { reason: page.reason } : {}), evidence: `${page.url} ${page.problem}` } }
  // a library's API is its functions; docs drawn by scripts may load a description no served file names; GraphQL describes itself in another way
  const sure =
    !!page &&
    page.status === 200 &&
    !(await rendersInBrowser(page.body)) &&
    HTTP_USE.test(await visibleText(page.body)) &&
    !/graphql|\bgrpc\b|\bsoap\b/i.test(page.body)
  return { undescribed: docs.text, docs: docs.href, sure }
}
