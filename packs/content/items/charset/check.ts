import { type Context, type Outcome, pathOf } from 'just-standards/sdk'
import { homePage, some } from 'just-standards/sdk/site'
import { htmlPages } from '../../shared.ts'

/** HTML §13.2.3.2: a browser looks for `<meta charset>` in the first 1024 bytes only. */
const PRESCAN = 1024

const isUtf8 = (charset: string) => /^utf-?8$/i.test(charset.trim().replace(/^["']|["']$/g, ''))

/** The charset a `<meta charset>` or `<meta http-equiv="Content-Type">` declares, and where its tag starts. */
export function metaCharset(html: string) {
  const match =
    html.match(/<meta\b[^>]*\bcharset\s*=\s*["']?([\w-]+)/i) ??
    html.match(/<meta\b[^>]*http-equiv\s*=\s*["']?content-type["']?[^>]*content\s*=\s*["'][^"']*charset=([\w-]+)/i)
  return match ? { charset: match[1] as string, at: match.index as number } : undefined
}

/** What's wrong with how a page declares its encoding, or undefined when it says UTF-8 where a browser reads it. */
export function charsetProblem(contentType: string, bytes: Uint8Array): string | undefined {
  const header = contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 64 * 1024))
  // decoded as latin1, a character is a byte: the tag's index is its byte offset
  const meta = metaCharset(head)
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return `the bytes of the page are not valid UTF-8${header ? ` (declared ${header})` : ''}`
  }
  if (header && !isUtf8(header)) return `the Content-Type header declares charset=${header}`
  if (meta && !isUtf8(meta.charset)) return `<meta> declares charset ${meta.charset}${header ? `, against the header's ${header}` : ''}`
  if (header) return undefined
  if (!meta) return 'neither the Content-Type header nor a <meta charset> declares UTF-8'
  if (meta.at >= PRESCAN)
    return `<meta charset="${meta.charset}"> starts at byte ${meta.at}, after the first ${PRESCAN} where browsers look for it, and the header has no charset`
}

/**
 * Every crawled page declares UTF-8: in its Content-Type header, or a `<meta charset>` in its first 1024 bytes; and its
 * bytes are UTF-8. The home page is read as bytes; the crawl's other pages as the text it decoded, where a byte that
 * isn't UTF-8 shows as U+FFFD.
 */
export default async function charset(ctx: Context): Promise<Outcome> {
  const response = await homePage(ctx)
  if (!(response instanceof Response)) return response
  const type = response.headers.get('content-type') ?? ''
  const homeProblem = charsetProblem(type, new Uint8Array(await response.arrayBuffer()))
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const failures = homeProblem ? [`${pathOf(ctx.asset.url as string)}: ${homeProblem}`] : []
  for (const page of pages.slice(1)) {
    const problem = page.sent.includes('\uFFFD')
      ? 'the bytes of the page are not valid UTF-8 (a character decoded as U+FFFD)'
      : charsetProblem(page.headers.get('content-type') ?? '', new TextEncoder().encode(page.sent))
    if (problem) failures.push(`${pathOf(page.url)}: ${problem}`)
  }
  if (failures.length) return { state: 'fail', evidence: `${some(failures)} (${pages.length} pages checked)` }
  return { state: 'pass', evidence: `every page declares UTF-8 where a browser reads it, and its bytes are UTF-8 (${pages.length} pages)` }
}
