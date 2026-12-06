import type { Follow, ValueAssertion } from '../workspace/index.ts'
import { imageSize, KIND_OF, sniff, videoInfo } from './web/media.ts'
import { shownOn } from './web/text.ts'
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

/** A value as an assertion reads it: trimmed, and blank counts as missing (`content=" "` is no description). */
const trimmed = (value: string | string[] | undefined) => {
  if (value === undefined) return undefined
  if (Array.isArray(value)) {
    const kept = value.map(entry => entry.trim()).filter(Boolean)
    return kept.length ? kept : undefined
  }
  return value.trim() || undefined
}

/** Bodies are read whole, up to this, when no `max_bytes` says otherwise: an og:video is a few megabytes. */
const READ_LIMIT = 20_000_000

/** The response's bytes, up to `limit`; `over` when the body is longer (chunked responses included). */
async function readUpTo(response: Response, limit: number): Promise<{ bytes: Uint8Array; over: boolean; error?: string }> {
  const reader = response.body?.getReader()
  if (!reader) return { bytes: new Uint8Array(), over: false }
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    let next: Awaited<ReturnType<typeof reader.read>>
    try {
      next = await reader.read()
    } catch (error) {
      await reader.cancel().catch(() => {})
      return { bytes: concat(chunks, length), over: false, error: (error as Error).message }
    }
    const { done, value } = next
    if (done) break
    chunks.push(value)
    length += value.length
    if (length > limit) {
      await reader.cancel()
      return { bytes: concat(chunks, length), over: true }
    }
  }
  return { bytes: concat(chunks, length), over: false }
}

function concat(chunks: Uint8Array[], length: number) {
  const out = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/** Whether a follow needs the body: anything past the status and Content-Type. */
const readsBody = (expect: Follow) => expect.max_bytes !== undefined || expect.min_bytes !== undefined || !!expect.sniff || !!expect.image || !!expect.video

async function follow(url: string, expect: Follow) {
  let response: Response
  try {
    response = await get(url)
  } catch (error) {
    return `${url} did not respond (${(error as Error).message})`
  }
  if (response.status !== expect.status) {
    await response.body?.cancel()
    return `${url} answered ${response.status}, expected ${expect.status}`
  }
  const type = response.headers.get('content-type') ?? ''
  if (expect.content_type && !type.startsWith(expect.content_type)) {
    await response.body?.cancel()
    return `${url} is ${type || 'untyped'}, expected ${expect.content_type}`
  }
  if (!readsBody(expect)) {
    await response.body?.cancel()
    return undefined
  }
  const limit = expect.max_bytes ?? READ_LIMIT
  const { bytes, over, error } = await readUpTo(response, limit)
  if (error) return `${url} stopped after ${bytes.length} bytes (${error})`
  if (over) return expect.max_bytes ? `${url} is over ${expect.max_bytes} bytes` : `${url} is over ${READ_LIMIT} bytes: too big to inspect`
  if (expect.min_bytes !== undefined && bytes.length < expect.min_bytes) return `${url} is ${bytes.length} bytes, under ${expect.min_bytes}`
  const format = sniff(bytes)
  const kind = KIND_OF[format]
  const wanted = expect.sniff ?? (expect.image ? 'image' : expect.video ? 'video' : undefined)
  if (wanted && kind !== wanted)
    return `${url} is ${format === 'unknown' ? 'not a known format' : format} by its bytes, not ${wanted === 'image' ? 'an image' : `a ${wanted}`}${type ? ` (served as ${type})` : ''}`
  if (expect.image) {
    const size = imageSize(bytes)
    if (!size) return `${url} is ${format}: its pixel size can't be read (PNG, JPEG, GIF or WebP)`
    const { width, height, min_width, min_height } = expect.image
    const shown = `${size.width}×${size.height}`
    if ((width && size.width !== width) || (height && size.height !== height)) return `${url} is ${shown}, expected ${width ?? '*'}×${height ?? '*'}`
    if ((min_width && size.width < min_width) || (min_height && size.height < min_height)) {
      return `${url} is ${shown}, under ${min_width ?? 0}×${min_height ?? 0}`
    }
  }
  if (expect.video) {
    const info = await videoInfo(bytes)
    if (!info) return `${url} is ${format}: its duration can't be read${format === 'webm' ? ' without ffprobe' : ''}`
    const { min_s, max_s, codecs, min_width } = expect.video
    if ((min_s !== undefined || max_s !== undefined) && info.duration_s === undefined) return `${url}: no duration in the file`
    const seconds = info.duration_s ?? 0
    if (min_s !== undefined && seconds < min_s) return `${url} is ${seconds.toFixed(1)} s, under ${min_s} s`
    if (max_s !== undefined && seconds > max_s) return `${url} is ${seconds.toFixed(1)} s, over ${max_s} s`
    if (codecs && !info.codecs.some(codec => codecs.includes(codec)))
      return `${url} is ${info.codecs.join(', ') || 'of no known codec'}, expected ${codecs.join(' or ')}`
    if (min_width && (info.width ?? 0) < min_width) return `${url} is ${info.width ?? 0} px wide, under ${min_width}`
  }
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
export async function assertValue(label: string, raw: string | string[] | undefined, a: ValueAssertion, base?: string, page?: { text: string }) {
  const value = trimmed(raw)
  if (value === undefined) return a.optional ? undefined : `${label} is missing`
  const text = Array.isArray(value) ? value.join(', ') : value
  const shown = text.length > 80 ? `${text.slice(0, 77)}…` : text

  if (a.equals !== undefined && text !== a.equals) return `${label} is "${shown}", expected "${a.equals}"`
  if (a.matches && !new RegExp(a.matches, 'i').test(text)) return `${label} does not match /${a.matches}/`
  if (a.not_matches && new RegExp(a.not_matches, 'i').test(text)) return `${label} matches /${a.not_matches}/`
  const length = value.length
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
  if (a.visible_text && page && !shownOn(text, page.text)) return `${label} "${shown}" isn't written in the page's visible text`
  if (a.follow) {
    let target: string
    try {
      target = new URL(text, base).href
    } catch {
      return `${label} "${shown}" is not a URL`
    }
    return follow(target, a.follow)
  }
}
