// What the public endpoints (the scan, the waitlist) answer with: never cached or indexed, and a refusal as
// `{ error, limit?, field? }` with its status; and a request body read up to a cap, however it is sent.

export const PRIVATE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' }

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...PRIVATE, ...headers } })

/** A refusal: its status, a sentence the page can show, and the limit, field and seconds to wait when it has them. */
export interface Refusal {
  status: number
  message: string
  limit?: string
  field?: string
  retryAfter?: number
}

export const refused = (error: Refusal) =>
  json(
    { error: error.message, ...(error.limit ? { limit: error.limit } : {}), ...(error.field ? { field: error.field } : {}) },
    error.status,
    error.retryAfter ? { 'retry-after': String(error.retryAfter) } : {},
  )

/**
 * A body read as text up to `max` bytes: undefined when it is larger, however it is sent (a chunked body has no
 * content-length to trust).
 */
export async function cappedText(request: Request, max: number): Promise<string | undefined> {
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
  return Buffer.concat(chunks).toString('utf8')
}

/** A JSON body read up to `max` bytes: undefined when it is larger, and `{}` when it isn't a JSON object. */
export async function cappedJson(request: Request, max: number): Promise<Record<string, unknown> | undefined> {
  const text = await cappedText(request, max)
  if (text === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
