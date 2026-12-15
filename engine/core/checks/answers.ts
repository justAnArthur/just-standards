// The answers one scan's checks share: an identical read of the site is sent once, and each check gets the answer as a
// response of its own. Used by `get`, inside a scan only.

/** The longest text (HTML, XML, JSON, robots.txt) kept, as read: a sitemap may be many megabytes. */
const MAX_TEXT = 5_000_000
/**
 * The longest other body (an image, a font) kept, by its declared length. It is read whole for the checks to come, where a
 * check may want its first bytes only: a longer one is left to each check to read as far as it needs.
 */
const MAX_OTHER = 1_000_000
/** All the bodies one scan keeps; over it, the oldest go and are asked for again. */
const MAX_TOTAL = 64_000_000

const TEXT = /^text\/(?!event-stream)|[/+](html|xml|json)\b/i
/** The statuses the Fetch standard allows no body. */
const BODILESS = new Set([204, 205, 304])

interface Answer {
  status: number
  statusText: string
  headers: Headers
  url: string
  redirected: boolean
  body: Uint8Array<ArrayBuffer>
}

/** The most of this answer's body worth keeping, or 0 when none of it is. */
function limitOf({ headers }: Response) {
  const declared = headers.get('content-length')
  const length = declared === null ? undefined : Number(declared)
  if (TEXT.test(headers.get('content-type') ?? '')) return length !== undefined && length > MAX_TEXT ? 0 : MAX_TEXT
  return length !== undefined && length <= MAX_OTHER ? MAX_OTHER : 0
}

/** A response that says where it came from, as fetch's own do. */
export const from = (response: Response, { url, redirected }: Pick<Answer, 'url' | 'redirected'>) =>
  Object.defineProperties(response, { url: { value: url }, redirected: { value: redirected } })

const copyOf = (answer: Answer) =>
  from(
    new Response(BODILESS.has(answer.status) ? null : answer.body.slice(), { status: answer.status, statusText: answer.statusText, headers: answer.headers }),
    answer,
  )

/** `response` as it would have been read by its asker alone: what was read of its body, then the rest of it, or its error. */
function resumed(response: Response, read: Uint8Array[], reader: Pick<ReadableStreamDefaultReader<Uint8Array>, 'read' | 'cancel'>) {
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = read.shift()
      if (next) return controller.enqueue(next)
      // a body that broke off rejects here again, and errors the stream
      const { done, value } = await reader.read()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: reason => reader.cancel(reason),
  })
  return from(new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers }), response)
}

/** The whole answer when it can be kept, else the response to hand to its asker. */
async function readWhole(response: Response): Promise<Answer | Response> {
  const limit = limitOf(response)
  if (!limit) return response
  const { status, statusText, headers, url, redirected } = response
  const chunks: Uint8Array[] = []
  const reader = response.body?.getReader()
  if (reader) {
    let length = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        length += value.length
        if (length > limit) return resumed(response, chunks, reader)
      }
    } catch {
      return resumed(response, chunks, reader)
    }
  }
  const body = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.length
  }
  return { status, statusText, headers, url, redirected, body }
}

interface Read {
  key: string
  /** another read this one's answer answers too, when `holds` says so */
  twin?: { key: string; holds: (answer: Pick<Response, 'status' | 'url'>) => boolean }
}

export class SharedAnswers {
  /** by key, oldest first; undefined for one that turned out not to be everybody's */
  #kept = new Map<string, Promise<Answer | undefined>>()
  #sizes: { keys: string[]; size: number }[] = []
  #bytes = 0

  /**
   * The answer to a read: the one an earlier check got, else `ask`'s. Only a whole answer that `lasts`
   * is shared. An error, an answer that doesn't last, and one too big or cut short are their asker's alone: a check that
   * waited for it asks for itself, with `ask`'s own retries.
   */
  async share({ key, twin }: Read, ask: () => Promise<Response>, lasts: (response: Response) => boolean): Promise<Response> {
    const earlier = this.#kept.get(key)
    if (earlier) {
      const answer = await earlier
      return answer ? copyOf(answer) : ask()
    }
    const { promise, resolve } = Promise.withResolvers<Answer | undefined>()
    this.#kept.set(key, promise)
    let answer: Answer | undefined
    try {
      const response = await ask()
      const read = lasts(response) ? await readWhole(response) : response
      if (read instanceof Response) return read
      answer = read
      return copyOf(answer)
    } finally {
      if (answer) {
        const keys = [key]
        if (twin?.holds(answer) && !this.#kept.has(twin.key)) {
          this.#kept.set(twin.key, promise)
          keys.push(twin.key)
        }
        this.#count(keys, answer.body.length)
      } else this.#kept.delete(key)
      resolve(answer)
    }
  }

  #count(keys: string[], size: number) {
    this.#sizes.push({ keys, size })
    this.#bytes += size
    while (this.#bytes > MAX_TOTAL) {
      const oldest = this.#sizes.shift()!
      for (const key of oldest.keys) this.#kept.delete(key)
      this.#bytes -= oldest.size
    }
  }
}
