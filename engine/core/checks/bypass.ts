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
  return bypasses.run({ secret, origins: new Set([site.origin, twin(site.origin)]) }, fn)
}

/** Whether this code runs in `withBypass`, with a secret or without. */
export const inBypass = () => bypasses.getStore() !== undefined

/** The bypass secret for a request to `origin`; undefined for any origin but the site's own. */
export function bypassFor(origin: string) {
  const bypass = bypasses.getStore()
  return bypass?.origins.has(origin) ? bypass.secret : undefined
}

/** The origins the bypass secret goes to; none without a secret. */
export function bypassOrigins() {
  const bypass = bypasses.getStore()
  return bypass?.secret ? [...bypass.origins] : []
}

/** The same length, so a blanked body keeps its size. */
const blank = (secret: string) => '*'.repeat(secret.length)

/** Blanks the bypass secret this code runs in, also where it is called outside it: from an event of the browser's. */
export function blanker() {
  const secret = bypasses.getStore()?.secret
  return (text: string) => (secret ? text.replaceAll(secret, blank(secret)) : text)
}

/** `text` with the bypass secret blanked. */
export const blanked = (text: string) => blanker()(text)

/** Whether `text` shows the bypass secret. */
export function shows(text: string) {
  const secret = bypasses.getStore()?.secret
  return !!secret && text.includes(secret)
}

/** A result with the secret blanked in every string it holds. */
export const blankedAll = <T>(value: T): T => {
  const secret = bypasses.getStore()?.secret
  return secret ? (JSON.parse(blanked(JSON.stringify(value))) as T) : value
}

/** Blanks `secret` in a body as it streams by, also where two chunks share it: the last bytes wait for the next chunk. */
function blanking(secret: string) {
  const size = secret.length
  let held = Buffer.alloc(0)
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const bytes = Buffer.concat([held, chunk])
      for (let at = bytes.indexOf(secret); at >= 0; at = bytes.indexOf(secret, at + size)) bytes.fill('*', at, at + size)
      const ready = Math.max(0, bytes.length - size + 1)
      held = Buffer.from(bytes.subarray(ready))
      if (ready) controller.enqueue(new Uint8Array(bytes.subarray(0, ready)))
    },
    flush(controller) {
      if (held.length) controller.enqueue(new Uint8Array(held))
    },
  })
}

/** `response` as the checks read it: with the bypass secret blanked in its headers and its body. */
export function blankedResponse(response: Response): Response {
  const secret = bypasses.getStore()?.secret
  if (!secret) return response
  const headers = new Headers()
  for (const [name, value] of response.headers) headers.append(name, blanked(value))
  const { status, statusText, url, redirected } = response
  const body = response.body?.pipeThrough(blanking(secret)) ?? null
  return from(new Response(body, { status, statusText: blanked(statusText), headers }), { url: blanked(url), redirected })
}
