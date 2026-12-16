// A site's bypass secret: what a firewall rule of theirs lets the checker through for, on an anonymous scan of their
// site. It goes to the scanned site's own origin (with and without `www.`, as everywhere a site is compared) over HTTPS,
// request by request: never on to where a redirect leads, never to another host or to plain HTTP. And it never comes
// back: what the site answers is read with the secret blanked, so a page that shows its visitors their request headers
// puts it in no evidence, no judge's prompt and no picture.
//
// It lasts as long as the code `withBypass` runs, unlike a workspace's `check_bypass`, which is the process's: two scans in
// one process never carry each other's.
import { AsyncLocalStorage } from 'node:async_hooks'
import { from } from './answers.ts'

/** The secret can't be one: said without quoting it. */
export class BypassError extends Error {}

/** An origin's twin: `www.` added, or taken off. */
export const twin = (origin: string) => {
  const url = new URL(origin)
  url.hostname = url.hostname.startsWith('www.') ? url.hostname.slice(4) : `www.${url.hostname}`
  return url.origin
}

interface Bypass {
  secret?: string
  origins: Set<string>
  /** the addresses asked for whose request carried a secret, on whatever hop */
  carried: Set<string>
}

const bypasses = new AsyncLocalStorage<Bypass>()

/** Characters a header, a URL and HTML all carry as they are, so a blanked secret has no other spelling there; long enough to be no word of a page. */
const SECRET = /^[\w.~-]{16,256}$/

/** Runs `fn` with the bypass of the site at `url`: its requests there carry `secret`. Without one, none carries any, not even a `check_bypass` the process knows. */
export function withBypass<T>(url: string, secret: string | undefined, fn: () => T): T {
  if (secret !== undefined && !SECRET.test(secret))
    throw new BypassError("the site's check-bypass secret must be 16 to 256 letters, digits, dots, dashes, tildes or underscores (it isn't shown here)")
  const site = new URL(url)
  site.protocol = 'https:'
  return bypasses.run({ secret, origins: new Set([site.origin, twin(site.origin)]), carried: new Set() }, fn)
}

/** Whether this code runs in `withBypass`, with a secret or without. */
export const inBypass = () => bypasses.getStore() !== undefined

/** The bypass secret for a request to `origin`; undefined for any origin but the site's own. */
export function bypassFor(origin: string) {
  const bypass = bypasses.getStore()
  return bypass?.origins.has(origin) ? bypass.secret : undefined
}

/** As `Bypass.carried`, for requests outside a scan, whose sites have a workspace's secrets. */
const carried = new Set<string>()

/** One spelling of an address: a browser check asks for `/shop/` where the site was given as `/shop`. */
const addressOf = (url: string) => {
  const address = new URL(url)
  address.hash = ''
  address.pathname = address.pathname.replace(/\/+$/, '')
  return address.href
}

/**
 * What notes that a request for `url` carried a site's secret, on its first hop or one it was redirected to; also where it is
 * called outside this code, from an event of the browser's. A firewall may then have let it in for that.
 */
export function carrier(url: string) {
  const addresses = bypasses.getStore()?.carried ?? carried
  return () => void addresses.add(addressOf(url))
}

/** Whether a request for `url` carried a secret, so far. */
export const hasCarried = (url: string) => (bypasses.getStore()?.carried ?? carried).has(addressOf(url))

/** The bypass secret and the origins it goes to; undefined without one. */
export function bypassNow() {
  const bypass = bypasses.getStore()
  return bypass?.secret ? { secret: bypass.secret, origins: [...bypass.origins] } : undefined
}

/** This many characters of the secret in a row count as it: a page may show its headers cut short, or split over two lines. */
const PART = 12

/** Every stretch of PART characters of the secret: together they cover any longer piece of it. */
const partsOf = (secret: string) => Array.from({ length: secret.length - PART + 1 }, (_, i) => secret.slice(i, i + PART))

/** Where `text` shows a part of the secret. */
function placesOf(text: { indexOf(part: string, from?: number): number }, secret: string) {
  const places: number[] = []
  for (const part of partsOf(secret)) for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) places.push(at)
  return places.sort((a, b) => a - b)
}

/** `text` with what it shows of the secret as stars, so a blanked body keeps its size. */
function starred(text: string, secret: string) {
  let out = ''
  let done = 0
  for (const at of placesOf(text, secret)) {
    if (at > done) out += text.slice(done, at)
    const end = at + PART
    out += '*'.repeat(end - Math.max(at, done))
    done = end
  }
  return out + text.slice(done)
}

/** Blanks the bypass secret this code runs in, also where it is called outside it: from an event of the browser's. */
export function blanker() {
  const secret = bypasses.getStore()?.secret
  return (text: string) => (secret ? starred(text, secret) : text)
}

/** `text` with the bypass secret blanked. */
export const blanked = (text: string) => blanker()(text)

/** Says whether a text shows the bypass secret this code runs in, or a part of it; also where it is called outside it, as `blanker`'s is. */
export function detector() {
  const secret = bypasses.getStore()?.secret
  const parts = secret ? partsOf(secret) : []
  return (text: string) => parts.some(part => text.includes(part))
}

/** `text` with nothing left but the characters a secret can have: one split by markup, spaces or lines reads as one again. */
export const unsplit = (text: string) => text.replace(/[^\w.~-]/g, '')

/** Whether a text shows the secret in one piece or split by markup, spaces or lines, also by lines written as `\\n` (JSON in a page). */
export function splitDetector() {
  const shows = detector()
  return (text: string) => shows(text) || shows(unsplit(text)) || shows(unsplit(text.replace(/\\[nrt]/g, '')))
}

/** A result with the secret blanked in every string it holds. */
export function blankedAll<T>(value: T): T {
  if (!bypasses.getStore()?.secret) return value
  const shows = splitDetector()
  const clean = (_: string, held: unknown) => {
    if (typeof held !== 'string') return held
    const text = blanked(held)
    // split by the markup it was read from: there is no one place to blank
    return shows(text) ? 'left out: it shows the secret the checker was let in with' : text
  }
  return JSON.parse(JSON.stringify(value), clean) as T
}

/** `body` as it streams by with `secret` blanked, also where two chunks share it: the last bytes wait for the next chunk. */
function blankedBody(body: ReadableStream<Uint8Array>, secret: string) {
  const reader = body.getReader()
  let held = Buffer.alloc(0)
  /** how many of the held bytes belong to a part found already */
  let found = 0
  const take = (bytes: Buffer, ready: number) => {
    const out = new Uint8Array(bytes.subarray(0, ready))
    let until = found
    out.fill(0x2a, 0, until)
    for (const at of placesOf(bytes, secret)) {
      if (at >= ready) break
      out.fill(0x2a, at, at + PART)
      until = at + PART
    }
    held = Buffer.from(bytes.subarray(ready))
    found = Math.max(0, until - ready)
    return out
  }
  return new ReadableStream<Uint8Array>({
    // not a TransformStream: Bun reads a Response over one as empty when its first chunk is all held back
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read()
        const bytes = value ? Buffer.concat([held, value]) : held
        const ready = done ? bytes.length : Math.max(0, bytes.length - PART + 1)
        if (ready) controller.enqueue(take(bytes, ready))
        else held = bytes
        if (done) return controller.close()
        if (ready) return
      }
    },
    cancel: reason => reader.cancel(reason),
  })
}

/** `response` as the checks read it: with the bypass secret blanked in its headers and its body. */
export function blankedResponse(response: Response): Response {
  const secret = bypasses.getStore()?.secret
  if (!secret) return response
  const headers = new Headers()
  for (const [name, value] of response.headers) headers.append(name, blanked(value))
  const { status, statusText, url, redirected } = response
  const body = response.body ? blankedBody(response.body, secret) : null
  // some hosts answer a bot 999, which `fetch` hands on and no Response can be made with
  const valid = status >= 200 && status <= 599
  const read = new Response(body, { status: valid ? status : 200, statusText: blanked(statusText), headers })
  if (!valid) Object.defineProperties(read, { status: { value: status }, ok: { value: false } })
  return from(read, { url: blanked(url), redirected })
}
