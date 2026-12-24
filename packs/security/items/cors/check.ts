import { type Context, get, type Outcome } from 'just-standards/sdk'
import { challenged, unreadReason } from 'just-standards/sdk/firewall'

/** An origin no site trusts: a page there asking for the site's responses with the visitor's cookies. */
export const PROBE_ORIGIN = 'https://cors-probe.standards.invalid'

/**
 * What's wrong with a response's CORS answer to a request from `origin`, or undefined. Only an answer that names the
 * foreign origin (or `null`) and allows credentials lets another site read a visitor's signed-in responses; `*` with
 * credentials is refused by browsers, and `*` alone sends no cookies.
 */
export function corsProblem(headers: Headers, origin = PROBE_ORIGIN) {
  const allowed = headers.get('access-control-allow-origin')?.trim()
  const credentials = headers.get('access-control-allow-credentials')?.trim().toLowerCase() === 'true'
  if (!allowed || !credentials) return undefined
  if (allowed === origin)
    return `it echoes any Origin (${origin}) in Access-Control-Allow-Origin with Access-Control-Allow-Credentials: true, so any site can read a signed-in visitor's responses`
  if (allowed === 'null') return 'Access-Control-Allow-Origin: null with credentials, which a sandboxed frame on any site can claim'
}

/** Paths that answer cross-origin requests on many sites: the home page, and the not-found path (the framework's catch-all). */
const PATHS = ['/', '/api/', `/standards-cors-${Date.now().toString(36)}`]

/**
 * A request from a foreign origin to the home page, `/api/` and a not-found path doesn't get its origin echoed back with
 * credentials allowed. A path answering 404 is judged too: a middleware that adds CORS headers adds them there as well.
 * A refusal (403, 429, 5xx), a challenge or no answer is skipped and listed as not read: it carries no visitor's data,
 * and a bot filter's headers aren't the site's.
 */
export default async function cors({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const problems: string[] = []
  const read: string[] = []
  const skipped: string[] = []
  for (const path of PATHS) {
    const url = new URL(path, asset.url).href
    let response: Response
    try {
      response = await get(url, { headers: { origin: PROBE_ORIGIN } })
    } catch (error) {
      if (path === '/') return { state: 'error', evidence: `${url} did not respond (${(error as Error).message})` }
      skipped.push(`${new URL(url).pathname} unanswered`)
      continue
    }
    await response.body?.cancel()
    const blocked = challenged(response)
    if (blocked) {
      if (path === '/') return { state: 'error', reason: 'refused', evidence: blocked }
      skipped.push(`${new URL(url).pathname} challenged`)
      continue
    }
    // a refusal (403 from a bot filter, 429, a 5xx) holds no visitor's data and says nothing about the real responses
    if (response.status >= 400 && (path === '/' || response.status !== 404)) {
      if (path === '/')
        return {
          state: 'error',
          ...unreadReason(response),
          evidence: `${url} answered ${response.status} to the checker, so its real headers couldn't be read`,
        }
      skipped.push(`${new URL(url).pathname} ${response.status}`)
      continue
    }
    read.push(`${new URL(url).pathname} ${response.status}`)
    const problem = corsProblem(response.headers)
    if (problem) problems.push(`${new URL(url).pathname}: ${problem}`)
  }
  if (problems.length > 0) return { state: 'fail', evidence: problems.join('; ') }
  const unread = skipped.length ? `; not read: ${skipped.join(', ')}` : ''
  return { state: 'pass', evidence: `no credentialed access for a foreign Origin (${read.join(', ')}${unread})` }
}
