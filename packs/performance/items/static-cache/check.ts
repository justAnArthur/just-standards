import { type Context, get, type Outcome } from 'just-standards/sdk'
import { refusal } from 'just-standards/sdk/firewall'

const YEAR_S = 31_536_000
const DAY_S = 86_400
/**
 * Hashed assets read: a couple of scripts, stylesheets and others. One build names them and one rule caches them, so a
 * sample of each kind stands for the rest; the evidence says when it is a sample. Unhashed scripts and stylesheets are
 * each set up on their own (a platform's `/checkouts/internal/preloads.js` beside the theme's files), so all are read.
 */
const SAMPLE = 6
/** Smaller text isn't worth compressing: Lighthouse's text-compression audit skips files under 1.4 KiB. */
const MIN_COMPRESSIBLE = 1434
const ENCODED = /\b(br|gzip|zstd|deflate)\b/i
const TEXT = /\.(m?js|css)$/

/** Build output folders whose files are named by their content's hash (Next, Astro, Nuxt, SvelteKit). */
const HASHED_DIR = /\/(_next\/static|_astro|_nuxt|_app\/immutable)\//
/**
 * A content hash in the file name, `index-BkX3a9Qz.js` or Vite's `index-CLh-Jx_K.js` (base64url, so `-` and `_` may be
 * in it): 8+ characters with a digit or both cases, so `-tailwind.css` isn't one. A name ending in a size,
 * `apple-touch-icon-180x180.png` or `og-1200x630.png`, isn't one either.
 */
const HASHED_NAME = /[.\-_]([A-Za-z0-9_-]{8,})\.(js|mjs|css|woff2?|ttf|otf|svg|png|jpe?g|webp|avif|gif)$/
const SIZE = /(^|[-_])\d+x\d+$/
const isHash = (part: string) => !SIZE.test(part) && (/\d/.test(part) || (/[a-z]/.test(part) && /[A-Z]/.test(part)))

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
  return { hashed: [...hashed], plain: [...plain] }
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

/**
 * A script, stylesheet or other asset fetched as a browser asks for it: what is wrong with it, by `judge` once it answered
 * 200, and whether a script or stylesheet came uncompressed (its body is read to know its size). A firewall's challenge
 * or rate limit is kept apart: it says nothing about the asset.
 */
async function readAsset(url: string, judge: (headers: Headers) => string | undefined) {
  const path = new URL(url).pathname
  let response: Response
  try {
    // its caching is the measure: always the answer to this request
    response = await get(url, { headers: { 'accept-encoding': 'br, gzip' }, cache: 'no-store' })
  } catch (error) {
    return { problem: `${path} did not respond (${(error as Error).message})` }
  }
  const turnedAway = refusal(response)
  if (turnedAway || !response.ok || !TEXT.test(path)) await response.body?.cancel()
  if (turnedAway) return { challenge: `${path}: ${turnedAway}` }
  if (!response.ok) return { problem: `${path} answered ${response.status}` }
  const problem = judge(response.headers)
  if (!TEXT.test(path)) return { problem: problem && `${path}: ${problem}` }
  const size = (await response.arrayBuffer()).byteLength
  const raw = size >= MIN_COMPRESSIBLE && !ENCODED.test(response.headers.get('content-encoding') ?? '') ? `${path} (${Math.round(size / 1024)} KB)` : undefined
  return { problem: problem && `${path}: ${problem}`, raw }
}

const present = (value: string | undefined): value is string => Boolean(value)

export default async function staticCache({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  let page: Response
  try {
    page = await get(asset.url, { headers: { 'accept-encoding': 'br, gzip' }, cache: 'no-store' })
  } catch (error) {
    return { state: 'error', evidence: `${asset.url} did not respond: ${(error as Error).message}` }
  }
  const html = await page.text()
  const turnedAway = refusal(page, true)
  if (turnedAway) return { state: 'error', reason: 'refused', evidence: `${page.url}: ${turnedAway}` }
  if (page.status >= 400) return { state: 'error', reason: 'unavailable', evidence: `${page.url} answered ${page.status}` }
  if (!page.ok) return { state: 'fail', evidence: `${page.url} answered ${page.status}` }

  const problems: string[] = []
  const encoding = page.headers.get('content-encoding')
  if (html.length >= MIN_COMPRESSIBLE && !ENCODED.test(encoding ?? ''))
    problems.push(`the HTML is sent uncompressed (${Math.round(html.length / 1024)} KB, no br or gzip)`)

  const assets = assetsOf(html, page.url)
  const urls = sample(assets.hashed)
  const read = urls.length < assets.hashed.length ? `${urls.length} sampled of the ${assets.hashed.length}` : `${urls.length}`
  const [hashedRead, plainRead] = await Promise.all([
    Promise.all(urls.map(url => readAsset(url, headers => cacheProblem(headers.get('cache-control'))))),
    Promise.all(assets.plain.map(url => readAsset(url, revalidationProblem))),
  ])
  const challenges = [...hashedRead, ...plainRead].map(read => read.challenge).filter(present)
  if (challenges.length > 0)
    return { state: 'error', reason: 'refused', evidence: `${page.url}: assets turned away, so not measured: ${challenges.slice(0, 3).join('; ')}` }
  const uncached = hashedRead.map(read => read.problem).filter(present)
  const plain = plainRead.map(read => read.problem).filter(present)
  const raw = [...hashedRead, ...plainRead].map(read => read.raw).filter(present)
  if (plain.length > 0)
    problems.push(
      `${plain.length} of ${assets.plain.length} unhashed scripts and stylesheets are downloaded again on every visit: ${plain.slice(0, 3).join('; ')}`,
    )
  if (raw.length > 0) problems.push(`scripts or stylesheets sent uncompressed (no br or gzip): ${raw.slice(0, 3).join(', ')}`)
  if (uncached.length > 0) problems.push(`${uncached.length} of ${read} hashed assets aren't cached for a year: ${uncached.slice(0, 3).join('; ')}`)

  if (problems.length > 0) return { state: 'fail', evidence: `${page.url}: ${problems.join('; ')}` }
  const hashed = urls.length > 0 ? `${read} hashed assets immutable or cached a year` : 'no hashed assets'
  const code = urls.concat(assets.plain).filter(url => TEXT.test(new URL(url).pathname)).length
  const compressed = code > 0 ? `; the ${code} script${code === 1 ? '' : 's'} and stylesheet${code === 1 ? '' : 's'} read compressed` : ''
  const kept = assets.plain.length > 0 ? `; ${assets.plain.length} unhashed scripts and stylesheets cached or revalidated` : ''
  return { state: 'pass', evidence: `${page.url}: HTML ${encoding ?? 'small, uncompressed'}; ${hashed}${kept}${compressed}` }
}
