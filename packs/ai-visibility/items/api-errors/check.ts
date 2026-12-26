import type { Context, Outcome } from 'just-standards/sdk'
import { pagesFound } from 'just-standards/sdk/links'
import { apiOf, type Description, operationsOf } from '../../api.ts'
import { answered, isRecord, json, read, sameSite } from '../../read.ts'

/** An identifier no API has: a well-formed path segment that names nothing. */
const MISSING = 'standards-check-missing-7f3a'

const required = (parameter: unknown) => !isRecord(parameter) || '$ref' in parameter || (parameter.required === true && parameter.in !== 'path')

/** Where the API answers, as its description says, or undefined when it can't be told (variables, no address). */
export function serverOf({ url, value }: Description) {
  if (typeof value.swagger === 'string') {
    const base = new URL(url)
    const host = typeof value.host === 'string' ? value.host : base.host
    const scheme = Array.isArray(value.schemes) && value.schemes.includes('https') ? 'https:' : base.protocol
    return `${scheme}//${host}${typeof value.basePath === 'string' ? value.basePath : ''}`.replace(/\/$/, '')
  }
  const server = Array.isArray(value.servers) && isRecord(value.servers[0]) ? value.servers[0].url : '/'
  return typeof server === 'string' && !server.includes('{') && URL.canParse(server, url) ? new URL(server, url).href.replace(/\/$/, '') : undefined
}

/**
 * A request that must fail and changes nothing: a GET of one thing by its id (`/scans/{id}`, `/scans/{id}/result`), asked
 * for one that doesn't exist, else a GET that needs a key, asked without. Undefined when the API describes neither: an
 * address outside its operations may be the website's, whose 404 is a page.
 */
export function failingRead(description: Record<string, unknown>) {
  const reads = operationsOf(description)
    .filter(({ method, parameters }) => method === 'get' && !parameters.some(required))
    .sort((a, b) => a.path.length - b.path.length)
  const byId = reads.find(({ path }) => /^[^{}]*\/\{[^{}/]+\}(?:\/[^{}]*)?$/.test(path))
  if (byId) return { path: byId.path.replace(/\{[^{}/]+\}/, MISSING), what: "a thing that doesn't exist" }
  // an empty requirement among them means the key is optional
  const needsKey = (security: unknown) => Array.isArray(security) && security.length > 0 && security.every(one => isRecord(one) && Object.keys(one).length > 0)
  const locked = reads.find(({ path, value }) => !path.includes('{') && needsKey(value.security ?? description.security))
  return locked && { path: locked.path, what: 'without the key it needs' }
}

/** An API tells a program that a request failed by its status, and why in a form it can read. */
export default async function apiErrors({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const api = await apiOf(asset.url)
  if ('error' in api) return api.error
  if (!('description' in api)) return { state: 'na', evidence: 'none' in api ? api.none : `the API has no description to ask it by: see ai-visibility/openapi` }
  const server = serverOf(api.description)
  if (!server || !sameSite(server, asset.url)) return { state: 'na', evidence: `${api.description.url} names no server of this site to ask` }
  const failing = failingRead(api.description.value)
  if (!failing)
    return {
      state: 'na',
      evidence: `${api.description.url} describes no read of one thing by its id and none that needs a key: the requests that fail without changing anything`,
    }
  const url = `${server}${failing.path}`
  const asked = `GET ${url}, ${failing.what},`
  const answer = await read(url, { headers: { accept: 'application/json' } })
  if (!answered(answer)) return { state: 'error', ...(answer.reason ? { reason: answer.reason } : {}), evidence: `${url} ${answer.problem}` }
  const { status, type, body } = answer
  if (status >= 500)
    return {
      state: 'fail',
      evidence: `${asked} answers ${status}: a server error, so a program tries again instead of correcting its request`,
      ...pagesFound([{ page: { url } }]),
    }
  if (status < 400) return { state: 'manual', evidence: `${asked} answers ${status}: look whether the API says so when a request is wrong` }
  const readable = /xml/.test(type) && !/html/.test(type) ? body.trim().startsWith('<') : isRecord(json(body)) || Array.isArray(json(body))
  if (!readable)
    return {
      state: 'fail',
      evidence: `${asked} answers ${status} with ${body.trim() ? type || 'no content type' : 'an empty body'}: a program can't read why it failed`,
      ...pagesFound([{ page: { url } }]),
    }
  return { state: 'pass', evidence: `${asked} answers ${status} with the reason as data (${type.split(';')[0]})` }
}
