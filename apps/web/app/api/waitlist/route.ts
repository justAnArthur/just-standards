import { db } from '../../../src/db/index.ts'
import { env } from '../../../src/env/index.ts'
import { joinWaitlist, WaitlistRefused } from '../../../src/waitlist/index.ts'
import { cappedText, json, PRIVATE, refused } from '../http.ts'

export const dynamic = 'force-dynamic'

const MAX = 8 * 1024

/** Where a form post (the page without scripts) goes next: the page, saying what happened. */
const back = (request: Request, query: string) =>
  new Response(null, { status: 303, headers: { ...PRIVATE, location: new URL(`/waitlist?${query}`, request.url).toString() } })
const FORM_ERROR: Record<number, string> = { 400: 'invalid', 413: 'too-large', 429: 'limit', 503: 'unavailable' }

/** A JSON body, or `{}` when it isn't JSON (validation then says what is missing). */
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

/** Stores a sign-up for the waitlist, from JSON or a form post (src/waitlist/README.md). Sends no email. */
export async function POST(request: Request) {
  const form = (request.headers.get('content-type') ?? '').startsWith('application/x-www-form-urlencoded')
  const text = await cappedText(request, MAX)
  if (text === undefined) return form ? back(request, `error=${FORM_ERROR[413]}`) : json({ error: 'the request is too large' }, 413)
  const body = form ? Object.fromEntries(new URLSearchParams(text)) : parseJson(text)
  try {
    const database = await db().catch(error => {
      console.error(`waitlist sign-up refused: the database could not be opened: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`)
      throw new WaitlistRefused(503, "the waitlist can't be reached right now: nothing was saved, try again in a few minutes")
    })
    await joinWaitlist(database, body, request.headers, env())
    return form ? back(request, 'sent=1#wl-done') : json({ ok: true }, 201)
  } catch (error) {
    if (!(error instanceof WaitlistRefused)) throw error
    return form ? back(request, `error=${FORM_ERROR[error.status]}`) : refused(error)
  }
}
