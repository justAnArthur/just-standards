// What every scan endpoint answers with: never cached or indexed (a result is private to its link), and a refusal as
// `{ error, limit? }` with its status.
import type { ScanRefused } from '../../../src/scans/index.ts'

export const PRIVATE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' }

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...PRIVATE, ...headers } })

export const refused = (error: ScanRefused) =>
  json(
    { error: error.message, ...(error.limit ? { limit: error.limit } : {}) },
    error.status,
    error.retryAfter ? { 'retry-after': String(error.retryAfter) } : {},
  )

/**
 * A scan link's token, from `Authorization: Bearer <token>`: never from the path or the query, which request logs
 * keep beyond the 30 days.
 */
export const tokenOf = (request: Request) => /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.get('authorization') ?? '')?.[1]

export const notFound = () => json({ error: 'no scan at this link: it may have expired (results are kept 30 days)' }, 404)

/**
 * A JSON body read up to `max` bytes: undefined when it is larger, however it is sent (a chunked body has no
 * content-length to trust), and `{}` when it isn't JSON.
 */
export async function cappedJson(request: Request, max: number): Promise<Record<string, unknown> | undefined> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return undefined
  const chunks: Uint8Array[] = []
  let size = 0
  if (request.body) {
    const reader = request.body.getReader()
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      size += read.value.byteLength
      if (size > max) {
        await reader.cancel()
        return undefined
      }
      chunks.push(read.value)
    }
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
