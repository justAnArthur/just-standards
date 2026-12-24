import {
  answerOf,
  assertValue,
  challengeMarked,
  get,
  isPreview,
  mitigation,
  reasonOf,
  refusedAt,
  sameUrl,
  unreadReason,
  wasRetried,
  whyUnanswered,
} from '../expect.ts'
import {
  decode,
  jsonLdNodes,
  NESTED,
  nodesOfType,
  normalize,
  propertyText,
  resolve,
  sameForUa,
  select,
  shownOn,
  Unverifiable,
  visibleText,
  streamed,
} from '../web/index.ts'
import type { Check, HttpExpect, Outcome } from '../../workspace/index.ts'
import type { Context } from '../context.ts'

type HttpCheck = Extract<Check, { kind: 'http' }>

/** Paths are relative to the asset's URL, so a site served under a subpath (`/modo/`) is checked there. */

const VALUE_KEYS = ['equals', 'matches', 'not_matches', 'min_length', 'max_length', 'absolute_url', 'json', 'follow', 'self', 'visible_text'] as const

/** Visible text by page body: a crawl asks for it once per expectation. */
const texts = new Map<string, Promise<string>>()
function textOf(html: string) {
  let text = texts.get(html)
  if (text === undefined) {
    text = visibleText(html)
    if (texts.size > 64) texts.delete(texts.keys().next().value as string)
    texts.set(html, text)
  }
  return text
}

type Select = Extract<HttpExpect, { select: string }>

/** The values of other fields of the page, which `differs_from` says the value must not copy. */
async function copied(value: string, fields: NonNullable<Select['differs_from']>, html: string) {
  for (const field of fields) {
    const elements = await select(html, field.select)
    for (const element of elements) {
      const other = (field.attr ? element.attrs[field.attr] : element.text)?.trim()
      // punctuation alone ("—", "!!!") normalizes to nothing: nothing to copy
      if (other && normalize(value) && normalize(other) === normalize(value)) return field.attr ? `${field.select} @${field.attr}` : field.select
    }
  }
}

async function selectOne(expect: Select, body: string, url: string) {
  const elements = await select(body, expect.select)
  const label = expect.attr ? `${expect.select} @${expect.attr}` : expect.select
  const counted = expect.min_count !== undefined || expect.max_count !== undefined
  if (expect.min_count !== undefined && elements.length < expect.min_count) {
    return `${elements.length} ${expect.select} on ${url}, expected at least ${expect.min_count}`
  }
  if (expect.max_count !== undefined && elements.length > expect.max_count) {
    return `${elements.length} ${expect.select} on ${url}, expected at most ${expect.max_count}`
  }
  if (elements.length === 0) return expect.optional || counted ? undefined : `${expect.select} not found on ${url}`
  // A count alone says nothing about the elements' values.
  if (counted && !expect.attr && !expect.differs_from && !VALUE_KEYS.some(key => expect[key] !== undefined)) return undefined
  const page = expect.visible_text ? { text: await textOf(body) } : undefined
  const failures = await Promise.all(
    elements.map(async element => {
      const value = expect.attr ? element.attrs[expect.attr] : element.text
      const failure = await assertValue(label, value, expect, url, page)
      if (failure || !expect.differs_from || !value?.trim()) return failure
      const field = await copied(value, expect.differs_from, body)
      return field && `${label} "${value.trim().slice(0, 60)}" is a copy of ${field}`
    }),
  )
  // Every element must hold, so a clean tag doesn't hide a junk one; `any` asks for one only (several JSON-LD blocks).
  if (expect.any) return failures.includes(undefined) ? undefined : failures[0]
  return failures.find(failure => failure !== undefined)
}

const list = (value: string | string[]) => (Array.isArray(value) ? value : [value])

/** A JSON-LD text as a visitor reads it: an FAQ answer's markup removed, entities decoded. */
const plain = (text: string) =>
  decode(text.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

/** A JSON-LD property's text values, each to be found on the page: an address by its street, town and postcode. */
function leaves(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (Array.isArray(value)) return value.flatMap(leaves)
  if (typeof value === 'object') {
    const node = value as Record<string, unknown>
    const parts = ['streetAddress', 'addressLocality', 'postalCode'].flatMap(key => leaves(node[key]))
    return parts.length ? parts : leaves(node.name ?? node.text)
  }
  const text = plain(String(value))
  return text ? [text] : []
}

async function jsonldOne({ jsonld: spec }: Extract<HttpExpect, { jsonld: unknown }>, body: string, url: string) {
  const { nodes, invalid } = await jsonLdNodes(body)
  if (invalid.length) return `JSON-LD block ${invalid.join(', ')} on ${url} doesn't parse`
  const types = list(spec.type)
  const all = nodesOfType(nodes, types)
  if (all.length === 0) return spec.optional ? undefined : `no ${types.join(' or ')} JSON-LD on ${url}`
  // A node that is only another's property (an Article's publisher) needn't be complete when a block of its own is.
  const own = all.filter(node => !(NESTED in node))
  const found = own.length ? own : all
  const text = spec.visible.length ? await textOf(body) : ''
  for (const node of found) {
    const type = list(node['@type'] ?? '').join('/')
    const missing = spec.required.filter(property => !propertyText(node[property]))
    if (missing.length) return `${type} JSON-LD on ${url} has no ${missing.join(', ')}`
    for (const property of spec.visible) {
      const hidden = leaves(node[property]).find(value => !shownOn(value, text))
      if (hidden) return `${type} ${property} "${hidden.slice(0, 60)}" on ${url} isn't written in the page's visible text`
    }
  }
}

/** The first way one page misses one expectation, or undefined. `response` needs only its status and headers. */
export async function expectOne(expect: HttpExpect, response: Pick<Response, 'status' | 'headers'>, body: string, url: string, home: string) {
  if ('status' in expect) {
    return response.status === expect.status ? undefined : `${url} answered ${response.status}, expected ${expect.status}`
  }
  // A preview's own noindex says nothing about the site.
  if ('header' in expect && expect.header.toLowerCase() === 'x-robots-tag' && isPreview(url)) return undefined
  if ('header' in expect) return assertValue(`header ${expect.header}`, response.headers.get(expect.header) ?? undefined, expect, url)
  if ('body' in expect) return assertValue(`body of ${url}`, body, expect, url, expect.visible_text ? { text: await textOf(body) } : undefined)
  if ('jsonld' in expect) return jsonldOne(expect, body, url)
  if ('same_for_ua' in expect) return sameForUa(expect.same_for_ua, url, home)
  return selectOne(expect, body, url)
}

export async function http(check: HttpCheck, { asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const failures: string[] = []

  for (const request of check.requests) {
    const url = resolve(request.path, asset.url)
    let response: Response
    try {
      response = await get(url, { headers: request.headers })
    } catch (error) {
      return { state: 'error', ...reasonOf(whyUnanswered(error)), evidence: `${url} did not respond (${(error as Error).message})` }
    }
    // nor is a refusal, unless the item asks for exactly that answer; a firewall's marked answer is never the site's
    const mitigated = mitigation(response.headers)
    const asked = request.expect.some(expect => 'status' in expect && expect.status === response.status)
    const marked = !!mitigated || challengeMarked(response.headers)
    // a server error serves nothing, nor does a home page that answers any other error that is no refusal
    const unserved =
      answerOf(response.status, response.headers) === 'unavailable' || (!asked && sameUrl(url, asset.url) && unreadReason(response).reason === 'unavailable')
    if (!marked && unserved) return { state: 'error', reason: 'unavailable', evidence: `${url} answered ${response.status}` }
    if (marked || (!asked && (await refusedAt(response, url, asset.url)))) {
      await response.body?.cancel()
      const after = wasRetried(response.headers) ? ' after retry' : ''
      const why = mitigated
        ? `the host's firewall challenged the checker${after} (${mitigated})`
        : `the host refused the checker${after}, so the page wasn't read`
      return { state: 'error', reason: 'refused', evidence: `${url} answered ${response.status}: ${why}` }
    }
    // a page's HTML is read as visitors see it: React's streamed content swapped into place
    const text = await response.text()
    const body = /html/.test(response.headers.get('content-type') ?? '') ? streamed(text) : text
    for (const expect of request.expect) {
      let failure: string | undefined
      try {
        failure = await expectOne(expect, response, body, url, asset.url)
      } catch (error) {
        if (error instanceof Unverifiable) return { state: 'error', ...reasonOf(error.reason), evidence: error.message }
        throw error
      }
      if (failure) failures.push(failure)
    }
  }
  if (failures.length > 0) return { state: 'fail', evidence: failures.join('; ') }
  return { state: 'pass', evidence: check.requests.map(request => resolve(request.path, asset.url as string)).join(', ') }
}
