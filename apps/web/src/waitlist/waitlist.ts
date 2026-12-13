// The waitlist for the paid watch: an email, the site it is about, whose site it is, a founding spot, and the version
// of the consent wording shown. Every guard fails closed: a deployment without SCAN_LIMIT_SECRET, a request that
// doesn't say who asks, a preview that shares production's database or a database that can't be written refuses
// the sign-up. Nothing here sends an email.
import { z } from 'zod'
import { type Db, schema } from '../db/index.ts'
import { type Env, mayMigrate } from '../env/index.ts'
import { clientKey, takeLimit, windowOf } from '../scans/index.ts'

/**
 * The version of the consent wording the waitlist page shows next to its button (CONSENT_TEXT). Change it with the
 * wording: a sign-up names the version it agreed to, and one naming another is refused.
 */
export const CONSENT_VERSION = '2026-12-13'
export const CONSENT_TEXT = 'We email you when the watch opens, about the launch only. We send nothing else, and no email is sent when you join.'

export const SITE_ANSWERS = ['mine', 'client', 'prospect', 'built-by-someone-else'] as const

/** A sign-up that may not be stored: the HTTP status, why in a sentence the page can show, and the field it is about. */
export class WaitlistRefused extends Error {
  constructor(
    readonly status: 400 | 429 | 503,
    message: string,
    readonly field?: 'email' | 'url' | 'site' | 'consent',
    readonly limit?: 'client',
    /** Seconds until the limit's window ends. */
    readonly retryAfter?: number,
  ) {
    super(message)
  }
}

const empty = (value: unknown) => (value === '' || value === null ? undefined : value)

/** What a sign-up carries, from JSON or a form: blank optional fields are left out. */
export const SignUp = z.object({
  email: z
    .string({ error: 'give your email address' })
    .trim()
    .toLowerCase()
    .min(1, 'give your email address')
    .max(254, 'that email address is too long')
    .pipe(z.email('that doesn’t look like an email address: check it for a typo')),
  url: z.preprocess(
    empty,
    z
      .string()
      .trim()
      .max(2048, 'that address is too long')
      .transform(url => (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`))
      .pipe(z.url({ protocol: /^https?$/, error: 'give the website as an address, like https://example.com' }))
      .transform(url => new URL(url).href)
      .optional(),
  ),
  site: z.preprocess(empty, z.enum(SITE_ANSWERS, { error: 'choose one of the answers' }).optional()),
  founding: z.preprocess(value => value === true || value === '1' || value === 'on', z.boolean()),
  consent_version: z.literal(CONSENT_VERSION, { error: 'the page is out of date: reload it and send the form again' }),
})
export type SignUp = z.infer<typeof SignUp>

const FIELDS = { email: 'email', url: 'url', site: 'site', consent_version: 'consent' } as const

/** The sign-up in `body`, or the first reason it is refused. */
export function parseSignUp(body: unknown): SignUp {
  const parsed = SignUp.safeParse(body)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]!
  const key = issue.path[0]
  const field = typeof key === 'string' && key in FIELDS ? FIELDS[key as keyof typeof FIELDS] : undefined
  throw new WaitlistRefused(400, issue.message, field)
}

/** A database that can't be read or written: logged by its code alone (its error can quote the email), refused with 503. */
function unreachable(error: unknown): WaitlistRefused {
  console.error(`waitlist sign-up refused: the database could not be written (${(error as { code?: string }).code ?? (error as Error).name})`)
  return new WaitlistRefused(503, "the waitlist can't be reached right now: nothing was saved, try again in a few minutes")
}

/**
 * Lets the client whose request carried `headers` post once more, or refuses: the deployment's guards (fail closed),
 * then one from its per-client limit. Taken before the body is read, so every post counts against the limit: invalid,
 * oversized and accepted alike. Returns the client's key (an HMAC of its address) for the row.
 */
export async function admitSignUp(db: Db, headers: Headers, e: Env, now = new Date()): Promise<string> {
  if (!e.SCAN_LIMIT_SECRET) throw new WaitlistRefused(503, 'the waitlist is not set up on this deployment (SCAN_LIMIT_SECRET)')
  if (!mayMigrate(e)) throw new WaitlistRefused(503, "this preview shares production's database: join the waitlist on the production site")
  const client = clientKey(headers, e)
  if (!client) throw new WaitlistRefused(503, "this request doesn't say who is asking (x-real-ip), so no limit can count it")
  const window = windowOf(now, e.WAITLIST_CLIENT_WINDOW_MIN)
  let allowed: boolean
  try {
    allowed = await db.transaction(tx => takeLimit(tx, 'waitlist', client, window.start, e.WAITLIST_PER_CLIENT))
  } catch (error) {
    throw unreachable(error)
  }
  if (!allowed) throw new WaitlistRefused(429, 'too many sign-ups from your network in a short while: try again later', undefined, 'client', window.secondsLeft)
  return client
}

/**
 * Stores an admitted client's sign-up. One row per email, written once: a second sign-up with the same email changes
 * nothing stored (not the answers, not the consent record), and is answered exactly like the first, so the page says
 * nothing about whether an address was already on the list.
 */
export async function storeSignUp(db: Db, body: unknown, client: string, now = new Date()): Promise<void> {
  const signUp = parseSignUp(body)
  try {
    await db
      .insert(schema.waitlistEntry)
      .values({
        email: signUp.email,
        url: signUp.url ?? null,
        site: signUp.site ?? null,
        founding: signUp.founding,
        consentVersion: signUp.consent_version,
        consentedAt: now,
        client,
        createdAt: now,
      })
      .onConflictDoNothing({ target: schema.waitlistEntry.email })
  } catch (error) {
    throw unreachable(error)
  }
}

/** A sign-up whose body is already read: admitted (guards and the limit first), then stored. */
export async function joinWaitlist(db: Db, body: unknown, headers: Headers, e: Env, now = new Date()): Promise<void> {
  await storeSignUp(db, body, await admitSignUp(db, headers, e, now), now)
}
