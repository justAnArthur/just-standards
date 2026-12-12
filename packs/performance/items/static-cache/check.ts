import { type Context, get, type Outcome } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'

const YEAR_S = 31_536_000
const DAY_S = 86_400
const SAMPLE = 6
/** Unhashed scripts and stylesheets read. */
const PLAIN = 4
/** Smaller text isn't worth compressing: Lighthouse's text-compression audit skips files under 1.4 KiB. */
const MIN_COMPRESSIBLE = 1434
const ENCODED = /\b(br|gzip|zstd|deflate)\b/i
const TEXT = /\.(m?js|css)$/

/** Build output folders whose files are named by their content's hash (Next, Astro, Nuxt, SvelteKit). */
const HASHED_DIR = /\/(_next\/static|_astro|_nuxt|_app\/immutable)\//
/**
 * A content hash in the file name, `index-BkX3a9Qz.js`: the last part after a separator, 8+ letters and digits with a
 * digit or both cases, so `-tailwind.css` isn't one, and neither is a size (`apple-touch-icon-180x180.png`, `1200x630`).
 */
const HASHED_NAME = /[.\-_]([A-Za-z0-9]{8,})\.(js|mjs|css|woff2?|ttf|otf|svg|png|jpe?g|webp|avif|gif)$/
const isHash = (part: string) => !/^\d+x\d+$/.test(part) && (/\d/.test(part) || (/[a-z]/.test(part) && /[A-Z]/.test(part)))

const site = (host: string) => host.replace(/^www\./, '')

/** The site's own scripts and stylesheets the page loads, hashed or not. */
const CODE = /<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"'\s]+)["']/gi

function assetsOf(html: string, page: string) {
  const host = site(new URL(page).hostname)
  const hashed = new Set<string>()
  const plain = new Set<string>()
  for (const [, value] of html.matchAll(/\s(?:src|href)=["']([^"'\s]+)["']/g)) {
    let url: URL
    try {
      url = new URL((value as string).replaceAll('&amp;', '&'), page)
    } catch {
      continue
    }
    if (!url.protocol.startsWith('http') || !(site(url.hostname) === host || url.hostname.endsWith(`.${host}`))) continue
    const name = url.pathname.match(HASHED_NAME)
    if (HASHED_DIR.test(url.pathname) || (name && isHash(name[1] as string))) hashed.add(url.href)
  }
  for (const [, value] of html.matchAll(CODE)) {
    let url: URL
    try {
      url = new URL((value as string).replaceAll('&amp;', '&'), page)
    } catch {
      continue
    }
    if (!url.protocol.startsWith('http') || site(url.hostname) !== host || !/\.(m?js|css)$/.test(url.pathname) || hashed.has(url.href)) continue
    plain.add(url.href)
  }
  return { hashed: [...hashed], plain: [...plain].slice(0, PLAIN) }
}

/** Why an unhashed script or stylesheet is downloaded again by a returning visitor, or undefined when it isn't. */
function revalidationProblem(headers: Headers) {
  const cacheControl = headers.get('cache-control') ?? ''
  if (/\bno-store\b/i.test(cacheControl)) return `Cache-Control "${cacheControl}"`
  const maxAge = Number(cacheControl.match(/(?:^|[,\s])max-age=(\d+)/i)?.[1] ?? 0)
  if (maxAge >= DAY_S || headers.get('etag') || headers.get('last-modified')) return undefined
  return `neither cached (${cacheControl ? `Cache-Control "${cacheControl}"` : 'no Cache-Control'}) nor revalidated (no ETag or Last-Modified)`
}

/** Scripts, stylesheets and the rest, a couple of each, so one kind of file isn't the whole sample. */
function sample(urls: string[]) {
  const kinds = [/\.m?js$/, /\.css$/, /^(?!.*\.(m?js|css)$)/]
  const picked = new Set<string>()
  for (const kind of kinds) for (const url of urls.filter(url => kind.test(new URL(url).pathname)).slice(0, SAMPLE / kinds.length)) picked.add(url)
  return [...picked]
}

/**
 * Why a response's Cache-Control doesn't keep it a year, or undefined when it does. `immutable` alone isn't enough: it
 * holds only while the response is fresh (RFC 8246, section 2), so `max-age=60, immutable` is a minute.
 */
function cacheProblem(cacheControl: string | null) {
  if (!cacheControl) return 'no Cache-Control'
  const maxAge = Number(cacheControl.match(/(?:^|[,\s])max-age=(\d+)/i)?.[1] ?? 0)
  return maxAge >= YEAR_S && !/\bno-(cache|store)\b/i.test(cacheControl) ? undefined : `Cache-Control "${cacheControl}"`
}

/** A script or stylesheet's request asks for compression as a browser does, and its body is read to know its size. */
async function fetchAsset(url: string) {
  const response = await get(url, { headers: { 'accept-encoding': 'br, gzip' } })
  if (!TEXT.test(new URL(url).pathname)) {
    await response.body?.cancel()
    return { response, size: 0 }
  }
  return { response, size: (await response.arrayBuffer()).byteLength }
}

/** A script or stylesheet sent uncompressed, by name and size. */
const uncompressed = (url: string, response: Response, size: number) =>
  size >= MIN_COMPRESSIBLE && !ENCODED.test(response.headers.get('content-encoding') ?? '')
    ? `${new URL(url).pathname} (${Math.round(size / 1024)} KB)`
    : undefined

export default async function staticCache({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  let page: Response
  try {
    page = await get(asset.url, { headers: { 'accept-encoding': 'br, gzip' } })
  } catch (error) {
    return { state: 'error', evidence: `${asset.url} did not respond: ${(error as Error).message}` }
  }
  const html = await page.text()
  const turnedAway = challenged(page)
  if (turnedAway) return { state: 'error', evidence: `${page.url}: ${turnedAway}` }
  if (!page.ok) return { state: 'fail', evidence: `${page.url} answered ${page.status}` }

  const problems: string[] = []
  const encoding = page.headers.get('content-encoding')
  if (html.length >= MIN_COMPRESSIBLE && !ENCODED.test(encoding ?? ''))
    problems.push(`the HTML is sent uncompressed (${Math.round(html.length / 1024)} KB, no br or gzip)`)

  const assets = assetsOf(html, page.url)
  const urls = sample(assets.hashed)
  const raw: string[] = []
  const checked = await Promise.all(
    urls.map(async url => {
      try {
        const { response, size } = await fetchAsset(url)
        const plainText = uncompressed(url, response, size)
        if (plainText) raw.push(plainText)
        if (!response.ok) return `${new URL(url).pathname} answered ${response.status}`
        const problem = cacheProblem(response.headers.get('cache-control'))
        return problem && `${new URL(url).pathname}: ${problem}`
      } catch (error) {
        return `${new URL(url).pathname} did not respond (${(error as Error).message})`
      }
    }),
  )
  const uncached = checked.filter((problem): problem is string => Boolean(problem))
  const plain = (
    await Promise.all(
      assets.plain.map(async url => {
        try {
          const { response, size } = await fetchAsset(url)
          const plainText = uncompressed(url, response, size)
          if (plainText) raw.push(plainText)
          if (!response.ok) return `${new URL(url).pathname} answered ${response.status}`
          const problem = revalidationProblem(response.headers)
          return problem && `${new URL(url).pathname}: ${problem}`
        } catch (error) {
          return `${new URL(url).pathname} did not respond (${(error as Error).message})`
        }
      }),
    )
  ).filter((problem): problem is string => Boolean(problem))
  if (plain.length > 0)
    problems.push(
      `${plain.length} of ${assets.plain.length} unhashed scripts and stylesheets are downloaded again on every visit: ${plain.slice(0, 3).join('; ')}`,
    )
  if (raw.length > 0) problems.push(`scripts or stylesheets sent uncompressed (no br or gzip): ${raw.slice(0, 3).join(', ')}`)
  if (uncached.length > 0) problems.push(`${uncached.length} of ${urls.length} hashed assets aren't cached for a year: ${uncached.slice(0, 3).join('; ')}`)

  if (problems.length > 0) return { state: 'fail', evidence: `${page.url}: ${problems.join('; ')}` }
  const hashed = urls.length > 0 ? `${urls.length} hashed assets immutable or cached a year` : 'no hashed assets'
  const compressed = urls.concat(assets.plain).some(url => TEXT.test(new URL(url).pathname)) ? '; scripts and stylesheets compressed' : ''
  const kept = assets.plain.length > 0 ? `; ${assets.plain.length} unhashed scripts and stylesheets cached or revalidated` : ''
  return { state: 'pass', evidence: `${page.url}: HTML ${encoding ?? 'small, uncompressed'}; ${hashed}${kept}${compressed}` }
}
