import type { ValueAssertion } from '../workspace/index.ts'
import { env } from '../env/index.ts'

const USER_AGENT = 'just-standards/0.1 (+https://github.com/justAnArthur/just-standards)'

const extraHeaders = new Map<string, Record<string, string>>()

/** Headers `get` sends with every request to `origin`, such as a preview deployment's protection bypass. */
export function authorize(origin: string, headers: Record<string, string>) {
  extraHeaders.set(new URL(origin).origin, headers)
}

/** The headers `authorize` set for the origin of `url`, for a client of its own (the browser). */
export function headersFor(url: string) {
  try {
    return extraHeaders.get(new URL(url).origin)
  } catch {
    return undefined
  }
}

/** While a preview is checked: production origins (with and without `www.`) → the preview's origin. */
const aliases = new Map<string, string>()
const previews = new Set<string>()

const twin = (origin: string) => {
  const url = new URL(origin)
  url.hostname = url.hostname.startsWith('www.') ? url.hostname.slice(4) : `www.${url.hostname}`
  return url.origin
}

/**
 * Serves `production` from `preview` until `unalias`: `get` fetches a production URL (from a sitemap, a canonical, an
 * og:image) from the preview instead, and `sameUrl` takes the two for one. Returns the undo.
 */
export function alias(production: string, preview: string) {
  const from = new URL(production).origin
  const to = new URL(preview).origin
  for (const origin of [from, twin(from)]) aliases.set(origin, to)
  previews.add(to)
  return () => {
    for (const origin of [from, twin(from)]) aliases.delete(origin)
    previews.delete(to)
  }
}

/** Whether any request is redirected to a preview or carries extra headers: the browser then routes every request through `local` and `headersFor`. */
export const rewriting = () => aliases.size > 0 || extraHeaders.size > 0

/** Whether `url` is on a preview being checked: previews send `x-robots-tag: noindex` of their own. */
export const isPreview = (url: string) => {
  try {
    return previews.has(new URL(url).origin)
  } catch {
    return false
  }
}

/** A production URL as the preview being checked serves it; any other URL as it is. */
export function local(url: string) {
  try {
    const parsed = new URL(url)
    const to = aliases.get(parsed.origin)
    return to ? `${to}${parsed.pathname}${parsed.search}${parsed.hash}` : url
  } catch {
    return url
  }
}

/** At most this many requests to one origin at a time: a burst reads as an attack to a site's firewall. */
const PER_ORIGIN = env().STANDARDS_PER_ORIGIN
const queues = new Map<string, { active: number; waiting: (() => void)[] }>()

async function slot(origin: string) {
  const queue = queues.get(origin) ?? { active: 0, waiting: [] }
  queues.set(origin, queue)
  if (queue.active >= PER_ORIGIN) await new Promise<void>(resolve => queue.waiting.push(resolve))
  queue.active++
  return () => {
    queue.active--
    queue.waiting.shift()?.()
  }
}

export async function get(url: string, init: RequestInit = {}) {
  const target = local(url)
  const release = await slot(new URL(target).origin)
  try {
    return await send(target, init)
  } finally {
    release()
  }
}

function send(target: string, init: RequestInit) {
  return fetch(target, {
    redirect: 'follow',
    ...init,
    headers: { 'user-agent': USER_AGENT, ...extraHeaders.get(new URL(target).origin), ...init.headers },
    signal: AbortSignal.timeout(20_000),
  })
}

const isEmpty = (value: string | string[] | undefined) => value === undefined || value.length === 0

async function follow(url: string, expect: NonNullable<ValueAssertion['follow']>) {
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return `${url} did not respond (${(error as Error).message})`
  }
  await response.body?.cancel()
  if (response.status !== expect.status) return `${url} answered ${response.status}, expected ${expect.status}`
  const type = response.headers.get('content-type') ?? ''
  if (expect.content_type && !type.startsWith(expect.content_type)) {
    return `${url} is ${type || 'untyped'}, expected ${expect.content_type}`
  }
  const bytes = Number(response.headers.get('content-length'))
  if (expect.max_bytes && bytes > expect.max_bytes) return `${url} is ${bytes} bytes, over ${expect.max_bytes}`
}

/** A URL without its fragment or a trailing slash, for comparing two spellings of one page. */
export const sameUrl = (a: string, b: string) => {
  const plain = (url: string) => {
    const parsed = new URL(local(url))
    parsed.hash = ''
    return parsed.href.replace(/\/$/, '')
  }
  return plain(a) === plain(b)
}

/** The first way `value` misses the assertion, or undefined when it holds. `base` resolves relative URLs: it is the page's URL. */
export async function assertValue(label: string, value: string | string[] | undefined, a: ValueAssertion, base?: string) {
  if (isEmpty(value)) return a.optional ? undefined : `${label} is missing`
  const text = Array.isArray(value) ? value.join(', ') : (value as string)
  const shown = text.length > 80 ? `${text.slice(0, 77)}…` : text

  if (a.equals !== undefined && text !== a.equals) return `${label} is "${shown}", expected "${a.equals}"`
  if (a.matches && !new RegExp(a.matches, 'i').test(text)) return `${label} does not match /${a.matches}/`
  if (a.not_matches && new RegExp(a.not_matches, 'i').test(text)) return `${label} matches /${a.not_matches}/`
  const length = (value as string | string[]).length
  if (a.min_length !== undefined && length < a.min_length) return `${label} has length ${length}, under ${a.min_length}`
  if (a.max_length !== undefined && length > a.max_length) return `${label} has length ${length}, over ${a.max_length}`
  if (a.absolute_url && !/^https?:\/\//.test(text)) return `${label} is not an absolute URL: "${shown}"`
  if (a.json) {
    try {
      JSON.parse(text)
    } catch {
      return `${label} is not valid JSON`
    }
  }
  if (a.self && base) {
    let resolved: string
    try {
      resolved = new URL(text, base).href
    } catch {
      return `${label} "${shown}" is not a URL`
    }
    if (!sameUrl(resolved, base)) return `${label} is ${resolved}, not the page itself (${base})`
  }
  if (a.follow) return follow(new URL(text, base).href, a.follow)
}
