import { connect } from 'node:tls'
import { type Context, type Outcome, select } from 'just-standards/sdk'
import { srcsetUrls } from 'just-standards/sdk/site'
import { isOutcome, paths, sample } from '../../headers.ts'

/** Days a certificate must have left; a short-lived one (Let's Encrypt's 6 days) needs a third of its lifetime instead. */
const MIN_DAYS = 21
const DAY = 86_400_000
const TIMEOUT = 15_000
const SHOWN = 3
/** What a client says when the server sends its certificate without the intermediate that links it to a root. */
const INCOMPLETE = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'])

export interface Peer {
  /** The certificate chains to a trusted root and names the host. */
  authorized: boolean
  error?: string
  validFrom: Date
  validTo: Date
  /** `TLSv1.3`, `TLSv1.2`… */
  protocol: string
}

/** The certificate and protocol a TLS server presents for `host`. `ca` replaces the trusted roots, for tests. */
export function peer(host: string, port = 443, ca?: string): Promise<Peer> {
  return new Promise((done, fail) => {
    const socket = connect({ host, port, servername: host, rejectUnauthorized: false, ca, timeout: TIMEOUT }, () => {
      const certificate = socket.getPeerCertificate()
      const error = socket.authorizationError
      done({
        authorized: socket.authorized,
        error: error ? String(error) : undefined,
        validFrom: new Date(certificate.valid_from),
        validTo: new Date(certificate.valid_to),
        protocol: socket.getProtocol() ?? 'unknown',
      })
      socket.end()
    })
    socket.on('error', fail)
    socket.on('timeout', () => {
      socket.destroy()
      fail(new Error(`no TLS handshake within ${TIMEOUT / 1000} s`))
    })
  })
}

// What a browser loads as part of the page; links people follow (`a[href]`, canonical, alternates) aren't mixed content.
const SUBRESOURCES: [string, string][] = [
  ['script[src]', 'src'],
  ['link[rel~="stylesheet"]', 'href'],
  ['link[rel~="icon"]', 'href'],
  ['link[rel="preload"]', 'href'],
  ['link[rel="modulepreload"]', 'href'],
  ['link[rel="manifest"]', 'href'],
  ['img[src]', 'src'],
  ['img[srcset]', 'srcset'],
  ['source[src]', 'src'],
  ['source[srcset]', 'srcset'],
  ['video[src]', 'src'],
  ['video[poster]', 'poster'],
  ['audio[src]', 'src'],
  ['iframe[src]', 'src'],
  ['embed[src]', 'src'],
  ['object[data]', 'data'],
  // not loaded, but a form posting to http:// sends what the visitor typed in the clear, and browsers warn on it
  ['form[action]', 'action'],
]

/** The `http://` subresources and form targets of a page: what a browser blocks or flags as mixed content on an HTTPS page. */
export async function mixedContent(html: string, page: string) {
  // an http:// <base> on an https page makes every relative subresource one; read as written, since on a preview
  // `documentBase` is the preview's. One inside a <template> is no base
  const written = (await select(html.replace(/<template\b[\s\S]*?<\/template\s*>/gi, ''), 'base[href]'))[0]?.attrs.href?.trim() ?? ''
  const insecure = /^http:\/\//i.test(written) && /^https:/.test(page)
  const found = new Set<string>()
  for (const [selector, attr] of SUBRESOURCES) {
    for (const element of await select(html, selector)) {
      const value = element.attrs[attr] ?? ''
      const urls = attr === 'srcset' ? srcsetUrls(value) : [value.trim()]
      for (const url of urls) {
        if (/^http:\/\//i.test(url)) found.add(url)
        else if (insecure && url && URL.parse(url, written)?.protocol === 'http:') found.add(new URL(url, written).href)
      }
    }
  }
  return [...found]
}

/**
 * What's wrong with a certificate, or undefined. It must have left 21 days or a third of its lifetime, whichever is
 * less: a 90-day certificate renewed at 30 days left passes, and so does a 6-day one renewed every few days.
 */
export function judgePeer(host: string, { authorized, error, validFrom, validTo, protocol }: Peer, now = new Date()) {
  const left = validTo.getTime() - now.getTime()
  const need = Math.min(MIN_DAYS * DAY, (validTo.getTime() - validFrom.getTime()) / 3)
  if (!authorized && INCOMPLETE.has(error ?? ''))
    return `the certificate chain ${host} sends doesn't reach a trusted root (${error}): its intermediate is missing (browsers that fetch or cache it connect; apps, crawlers, webhooks and many Android devices refuse) or its issuer isn't a public CA`
  if (!authorized) return `the certificate of ${host} is not trusted (${error ?? 'unknown reason'})`
  if (left < need)
    return `the certificate of ${host} expires in ${Math.floor(left / DAY)} days (${validTo.toISOString().slice(0, 10)}), under ${+(need / DAY).toFixed(1)}`
  if (!/^TLSv1\.[23]$/.test(protocol)) return `${host} negotiated ${protocol}, older than TLS 1.2`
}

/**
 * The pages of the crawl sample with `http://` subresources, as `[path, urls]`; or the outcome to return when the site
 * can't be read. A template that loads one only on inner pages (a fleet image, a map embed) is found too.
 */
export async function mixedOnSample(ctx: Pick<Context, 'asset'>): Promise<[string, string[]][] | Outcome> {
  const responses = await sample(ctx)
  if (isOutcome(responses)) return responses
  const found: [string, string[]][] = []
  for (const response of responses) {
    if (!response.html) continue
    const mixed = await mixedContent(response.html, response.url)
    if (mixed.length) found.push([response.path, mixed])
  }
  return found
}

/** What the mixed content found says, or undefined when there is none. */
export function mixedProblem(mixed: [string, string[]][]) {
  if (mixed.length === 0) return undefined
  const urls = [...new Set(mixed.flatMap(([, list]) => list))]
  const count = urls.length === 1 ? '1 http:// subresource' : `${urls.length} http:// subresources`
  return `${count} on ${paths(mixed.map(([path]) => path))}: ${urls.slice(0, SHOWN).join(', ')}${urls.length > SHOWN ? '…' : ''}`
}

/**
 * The certificate is trusted, names the host, has 21 days left and is spoken over TLS 1.2 or newer; and no page of the
 * crawl sample loads a script, style, image or frame, or posts a form, over http://.
 */
export default async function tls(ctx: Context): Promise<Outcome> {
  const { asset } = ctx
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const url = new URL(asset.url)
  if (url.protocol !== 'https:') return { state: 'fail', evidence: `${asset.url} is not served over HTTPS` }

  let certificate: Peer
  try {
    certificate = await peer(url.hostname, Number(url.port) || 443)
  } catch (error) {
    return { state: 'error', evidence: `no TLS connection to ${url.hostname} (${(error as Error).message})` }
  }
  const problems = [judgePeer(url.hostname, certificate)]
  const mixed = await mixedOnSample(ctx)
  if (isOutcome(mixed)) {
    // an untrusted certificate is also why the pages can't be fetched
    if (problems[0]) return { state: 'fail', evidence: problems[0] }
    return mixed
  }
  problems.push(mixedProblem(mixed))
  const found = problems.filter(Boolean)
  if (found.length > 0) return { state: 'fail', evidence: found.join('; ') }
  const days = Math.floor((certificate.validTo.getTime() - Date.now()) / DAY)
  return { state: 'pass', evidence: `${certificate.protocol}, certificate valid ${days} more days, no http:// subresources on the sampled pages` }
}
