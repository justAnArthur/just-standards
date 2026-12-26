// One file or answer of a site, read whole: shared by the checks of what a site offers to programs.
import { get, siteOf, whyUnanswered } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'

/** A file longer than this is not read: a description of an API is seldom over a few megabytes. */
const MAX_BYTES = 10 * 1024 * 1024

export interface Answer {
  url: string
  /** where redirects ended */
  final: string
  status: number
  type: string
  headers: Headers
  body: string
}

/** Why there is no answer to read; `refused` when the host turned the checker away. */
export interface Unanswered {
  url: string
  problem: string
  reason?: ReturnType<typeof whyUnanswered>
}

/** The parts of a response's body as they come; throws past `MAX_BYTES`, and lets go of the connection when its reader stops. */
export async function* partsOf(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder()
  let bytes = 0
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      bytes += part.value.byteLength
      if (bytes > MAX_BYTES) throw new Error(`its answer is over ${MAX_BYTES / 1024 / 1024} MB`)
      yield decoder.decode(part.value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function textOf(response: Response) {
  const parts: string[] = []
  for await (const part of partsOf(response)) parts.push(part)
  return parts.join('')
}

/** The answer of `url`, whatever its status (an API's 401 is an answer); a challenge or a rate limit is none. */
export async function read(url: string, init: RequestInit = {}): Promise<Answer | Unanswered> {
  try {
    const response = await get(url, init)
    const shut = challenged(response)
    if (shut) {
      await response.body?.cancel()
      return { url, problem: shut, reason: 'refused' }
    }
    const type = response.headers.get('content-type')?.toLowerCase() ?? ''
    return { url, final: response.url || url, status: response.status, type, headers: response.headers, body: await textOf(response) }
  } catch (error) {
    return { url, problem: `couldn't be read (${(error as Error).message})`, reason: whyUnanswered(error) }
  }
}

export const answered = (answer: Answer | Unanswered): answer is Answer => 'status' in answer

/** The value `body` holds as JSON, or undefined. */
export function json(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Whether two URLs belong to one site: the same registrable domain, `api.acme.com` and `www.acme.com`. */
export function sameSite(a: string, b: string) {
  if (!URL.canParse(a) || !URL.canParse(b)) return false
  return siteOf(new URL(a).hostname) === siteOf(new URL(b).hostname)
}
